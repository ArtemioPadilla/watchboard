/**
 * The other Max account that covers for a spent Claude plan
 * (CLAUDE_FALLBACK_OAUTH_TOKEN) has its own weekly window, so where it may be
 * used is a closed list: the second session of three jobs, after
 * scripts/ci/claude-fallback.ts said yes.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
interface Step { id?: string; name?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> }
const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).sort();
const steps = files.flatMap((f) =>
  Object.entries((parse(readFileSync(join(WF, f), 'utf8')) as { jobs?: Record<string, { steps?: Step[] }> }).jobs ?? {}).flatMap(([job, j]) =>
    (j.steps ?? []).map((s, i) => ({ f, job, i, s, all: j.steps! }))));

/** First session → the step that decides → second session. */
const PAIRS: Record<string, { first: string; decide: string; second: string }> = {
  'update-data.yml#update': { first: 'update', decide: 'fallback', second: 'update_fallback' },
  'hourly-scan.yml#scan': { first: 'triage-agent', decide: 'triage_fallback', second: 'triage-retry' },
  'hourly-scan.yml#act': { first: 'update', decide: 'fallback', second: 'update_fallback' },
};

const TOKEN = "${{ env.CLAUDE_ON_FALLBACK_TOKEN == 'true' && secrets.CLAUDE_FALLBACK_OAUTH_TOKEN || secrets.CLAUDE_CODE_OAUTH_TOKEN }}";

describe('the other Max account that covers for a spent plan', () => {
  it('reaches no other job, and no session takes an API key', () => {
    const readers = steps.filter(({ s }) => JSON.stringify(s.with ?? {}).includes('CLAUDE_FALLBACK_OAUTH_TOKEN'));
    expect(readers.map((r) => `${r.f}#${r.job}#${r.s.id}`).sort()).toEqual(
      Object.entries(PAIRS).flatMap(([k, p]) => [`${k}#${p.first}`, `${k}#${p.second}`]).sort());
    for (const { f, s } of steps) {
      expect(s.with?.anthropic_api_key, `${f} ${s.name}`).toBeUndefined();
      expect(JSON.stringify(s), `${f} ${s.name}`).not.toContain('CLAUDE_FALLBACK_API_KEY');
      for (const [k, v] of Object.entries(s.env ?? {})) {
        if (String(v).includes('CLAUDE_FALLBACK_OAUTH_TOKEN')) expect(`${k}: ${v}`, `${f} ${s.name}`).toBe("HAS_FALLBACK_TOKEN: ${{ secrets.CLAUDE_FALLBACK_OAUTH_TOKEN != '' }}");
      }
      expect(s.run ?? '', `${f} ${s.name}`).not.toContain('secrets.CLAUDE_FALLBACK_OAUTH_TOKEN');
    }
  });

  for (const [k, p] of Object.entries(PAIRS)) {
    it(`${k}: primary subscription first, then the other account's token`, () => {
      const job = steps.filter((x) => `${x.f}#${x.job}` === k);
      const at = (id: string) => job.find((x) => x.s.id === id)!;
      const [first, decide, second] = [at(p.first), at(p.decide), at(p.second)];
      expect(first.i).toBeLessThan(decide.i);
      expect(decide.i).toBeLessThan(second.i);
      expect(decide.s.run).toContain('scripts/ci/claude-fallback.ts decide');
      expect(second.s.if).toContain(`steps.${p.decide}.outputs.fallback == 'true'`);
      expect(second.s.with).toEqual(first.s.with);
      const w = second.s.with!;
      // Exactly one credential per session; only the decision step sets the variable.
      expect(w.claude_code_oauth_token).toBe(TOKEN);
      expect(w.anthropic_api_key).toBeUndefined();
      expect(w.claude_args).not.toMatch(/max-budget-usd/);
    });
  }

  it("the nightly keeps the primary plan's own reading, which the second session would otherwise replace", () => {
    const decide = steps.find((x) => x.f === 'update-data.yml' && x.s.id === 'fallback')!;
    expect(decide.s.run).toContain('--out "/tmp/quota/${SLUG}.plan.json"');
    const upload = steps.find((x) => x.f === 'update-data.yml' && x.s.with?.name === 'quota-${{ matrix.slug }}')!;
    expect(upload.s.with!.path).toBe('/tmp/quota/');
  });
});
