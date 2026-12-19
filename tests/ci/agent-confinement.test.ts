/**
 * Agent security (plan step 5, security audit 2026-12-19): the Claude agents
 * that read the web, or text a model copied from it, run
 *
 *   - with an explicit `--allowedTools` list first in `claude_args`, without
 *     `Bash` and without `--dangerously-skip-permissions` (no agent step keeps
 *     that flag; the quota probes call no tool);
 *   - in a job whose checkout keeps no token in .git/config
 *     (`persist-credentials: false`; pushes set the remote themselves,
 *     tests/ci/push-after-claude-action.test.ts);
 *   - between a `confine-agent-writes.ts snapshot` step right before and a
 *     `check` step right after (`if: !cancelled()`), both with the same
 *     `--allow` list, so anything written outside it is put back before a
 *     later step runs repo code.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';

interface Step { id?: string; name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown> }
interface Job { steps?: Step[] }

const load = (f: string) => (parse(readFileSync(join(WF, f), 'utf8')) as { jobs: Record<string, Job> }).jobs;
const isClaude = (s: Step) => String(s.uses ?? '').startsWith('anthropics/claude-code-action');
const key = (f: string, job: string, s: Step) => `${f}#${job}#${s.id ?? s.name}`;

/** Agents whose input reaches them from the web, and the paths each may write. */
const CONFINED: Record<string, string[]> = {
  'update-data.yml#update#update': ['trackers/$SLUG/data/'],
  'update-data.yml#finalize#fix_agent': ['trackers/'],
  'update-data.yml#finalize#social': ['public/_social/'],
  'hourly-scan.yml#act#update': ['trackers/$TRACKER/data/'],
  'hourly-scan.yml#act#Create new tracker': ['trackers/$TRACKER/'],
  'kpi-refresh.yml#refresh#refresh': ['trackers/$SLUG/data/kpis.json'],
  'seed-tracker.yml#seed#Seed tracker with Claude Code': ['trackers/$TRACKER_SLUG/'],
  'init-tracker.yml#init#Initialize tracker with Claude Code': ['trackers/$TRACKER_SLUG/'],
  'init-tracker.yml#seed#Seed tracker with Claude Code': ['trackers/$TRACKER_SLUG/'],
  'batch-init-trackers.yml#init-all#Initialize trackers sequentially': ['README.md', 'trackers/$slug/'],
  'tracker-lifecycle.yml#scout#scout': [],
  'self-review.yml#review#analyse': [],
};

/**
 * Agent steps allowed --dangerously-skip-permissions: none. The one-word quota
 * probes kept it until the round-2 audit (N7); they call no tool, and in
 * print mode a tool nobody allowed is refused, not prompted for, so the
 * probe still makes its one request and reads the rate_limit_event.
 */
const PROBES = new Set<string>([]);

const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).sort();
const all = files.flatMap((f) =>
  Object.entries(load(f)).flatMap(([job, j]) =>
    (j.steps ?? []).map((s, i) => ({ f, job, steps: j.steps!, i, s })).filter((x) => isClaude(x.s)),
  ),
);

/** `--allow` values of a confine step, in order (quotes dropped). */
function allows(run: string): string[] {
  return [...run.matchAll(/--allow\s+("[^"]*"|[^\s)]+)/g)].map((m) => m[1].replace(/^"|"$/g, ''));
}

describe('web-reading agents are confined', () => {
  it('finds every listed agent (a renamed step must be renamed here)', () => {
    const live = new Set(all.map((a) => key(a.f, a.job, a.s)));
    expect(Object.keys(CONFINED).filter((k) => !live.has(k))).toEqual([]);
  });

  it('no agent step skips permissions, the quota probes included', () => {
    const bad = all
      .filter((a) => String(a.s.with?.claude_args ?? '').includes('--dangerously-skip-permissions'))
      .map((a) => key(a.f, a.job, a.s))
      .filter((k) => !PROBES.has(k));
    expect(bad).toEqual([]);
  });

  for (const [k, allow] of Object.entries(CONFINED)) {
    describe(k, () => {
      const a = all.find((x) => key(x.f, x.job, x.s) === k)!;

      it('lists its tools first, with no shell', () => {
        const args = String(a.s.with?.claude_args ?? '').trim();
        expect(args).toMatch(/^--allowedTools "[A-Za-z,]+"/);
        const tools = args.match(/^--allowedTools "([^"]+)"/)![1].split(',');
        for (const banned of ['Bash', 'Task', 'Agent']) expect(tools).not.toContain(banned);
      });

      it('runs in a job whose checkout keeps no token', () => {
        const checkouts = a.steps.filter((s) => String(s.uses ?? '').startsWith('actions/checkout@'));
        expect(checkouts.length).toBeGreaterThan(0);
        for (const c of checkouts) expect(c.with?.['persist-credentials'], `${k} checkout`).toBe(false);
      });

      it('is wrapped by a snapshot right before and a check right after, with the same allowlist', () => {
        const before = a.steps[a.i - 1];
        const after = a.steps[a.i + 1];
        expect(before.run ?? '').toMatch(/scripts\/ci\/confine-agent-writes\.ts snapshot --state "\$RUNNER_TEMP\/[\w-]+\.json"/);
        expect(after.run ?? '').toMatch(/scripts\/ci\/confine-agent-writes\.ts check --state "\$RUNNER_TEMP\/[\w-]+\.json" --sha "\$CONFINE_SHA"/);
        expect(after.if ?? '').toMatch(new RegExp(`!cancelled\\(\\) && steps\\.${before.id}\\.outcome == 'success'`));
        expect(JSON.stringify((after as { env?: unknown }).env)).toContain(`steps.${before.id}.outputs.sha`);
        // The batch job builds its list in a loop over the new slugs.
        expect(allows(before.run ?? '').sort()).toEqual([...allow].sort());
        expect(allows(after.run ?? '').sort()).toEqual([...allow].sort());
      });
    });
  }
});
