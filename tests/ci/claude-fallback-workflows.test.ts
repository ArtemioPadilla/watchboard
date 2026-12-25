/**
 * The API key that covers for a spent Claude plan (CLAUDE_FALLBACK_API_KEY) is
 * billed per use, so where it may be used is a closed list: the second session
 * of three jobs, after scripts/ci/claude-fallback.ts said yes.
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
  'update-data.yml#update': { first: 'update', decide: 'fallback', second: 'update_key' },
  'hourly-scan.yml#scan': { first: 'triage-agent', decide: 'triage_fallback', second: 'triage-retry' },
  'hourly-scan.yml#act': { first: 'update', decide: 'fallback', second: 'update_key' },
};

describe('the API key that covers for a spent plan', () => {
  it('reaches no other job, and is never the only credential of a session', () => {
    const readers = steps.filter(({ s }) => s.with?.anthropic_api_key !== undefined || JSON.stringify(s.with ?? {}).includes('CLAUDE_FALLBACK_API_KEY'));
    expect(readers.map((r) => `${r.f}#${r.job}#${r.s.id}`).sort()).toEqual(
      Object.entries(PAIRS).flatMap(([k, p]) => [`${k}#${p.first}`, `${k}#${p.second}`]).sort());
    // Elsewhere only "is it set?" is read, never the value.
    for (const { f, s } of steps) {
      for (const [k, v] of Object.entries(s.env ?? {})) {
        if (String(v).includes('CLAUDE_FALLBACK_API_KEY')) expect(`${k}: ${v}`, `${f} ${s.name}`).toBe("HAS_FALLBACK_KEY: ${{ secrets.CLAUDE_FALLBACK_API_KEY != '' }}");
      }
      expect(s.run ?? '', `${f} ${s.name}`).not.toContain('secrets.CLAUDE_FALLBACK_API_KEY');
    }
  });

  for (const [k, p] of Object.entries(PAIRS)) {
    it(`${k}: subscription first, then the key, with a spending limit`, () => {
      const job = steps.filter((x) => `${x.f}#${x.job}` === k);
      const at = (id: string) => job.find((x) => x.s.id === id)!;
      const [first, decide, second] = [at(p.first), at(p.decide), at(p.second)];
      expect(first.i).toBeLessThan(decide.i);
      expect(decide.i).toBeLessThan(second.i);
      expect(decide.s.run).toContain('scripts/ci/claude-fallback.ts decide');
      expect(second.s.if).toContain(`steps.${p.decide}.outputs.fallback == 'true'`);
      expect(second.s.with).toEqual(first.s.with);
      const w = second.s.with!;
      // Exactly one credential per session: the decision is empty in the first.
      expect(w.claude_code_oauth_token).toBe(`\${{ steps.${p.decide}.outputs.fallback != 'true' && secrets.CLAUDE_CODE_OAUTH_TOKEN || '' }}`);
      expect(w.anthropic_api_key).toBe(`\${{ steps.${p.decide}.outputs.fallback == 'true' && secrets.CLAUDE_FALLBACK_API_KEY || '' }}`);
      expect(w.claude_args).toMatch(new RegExp(`\\$\\{\\{ steps\\.${p.decide}\\.outputs\\.fallback == 'true' && '--max-budget-usd \\d+' \\|\\| '' \\}\\}`));
    });
  }

  it("the nightly keeps the plan's own reading, which the second session overwrites", () => {
    const decide = steps.find((x) => x.f === 'update-data.yml' && x.s.id === 'fallback')!;
    expect(decide.s.run).toContain('--out "/tmp/quota/${SLUG}.plan.json"');
    const upload = steps.find((x) => x.f === 'update-data.yml' && x.s.with?.name === 'quota-${{ matrix.slug }}')!;
    expect(upload.s.with!.path).toBe('/tmp/quota/');
  });
});
