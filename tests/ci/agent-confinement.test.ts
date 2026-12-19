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
 *
 * Security audit round 2 (N1, N2): the list used to be opt-in, so a new agent
 * that nobody added here passed in green (four families did). Now EVERY
 * claude-code-action step must be CONFINED, a PROBE, or EXEMPT with a reason.
 * And every one of them:
 *   - passes `github_token: ${{ github.token }}`, so the session gets the
 *     job's token, scoped by the job's `permissions:`, instead of the Claude
 *     app's installation token; and `allowed_bots`, so the action puts that
 *     token behind a credential helper rather than in .git/config;
 *   - the check runs a copy of the checker kept outside the workspace
 *     (`node "$RUNNER_TEMP/<state>.mjs"`, its sha256 verified first), since
 *     the agent could rewrite scripts/ci/confine-agent-writes.ts or tsx;
 *   - an agent whose `if:` runs after a failure (`!cancelled()`, `always()`)
 *     also requires its snapshot to have succeeded, or it would run unconfined;
 *   - the job sets up Node 22+ before the snapshot (the copy is made with
 *     node's own type stripper);
 *   - an agent that can write under /tmp (`--add-dir /tmp`) runs in a job
 *     with TSX_DISABLE_CACHE=1: tsx keeps compiled scripts there.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';

interface Step { id?: string; name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Job { steps?: Step[]; env?: Record<string, string> }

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
  // Round 2 (N1): reads raw headlines, writes its plan under /tmp only.
  'hourly-scan.yml#scan#triage-agent': [],
  'translate-data.yml#translate#translate1': ['.translate/'],
  'translate-data.yml#translate#translate2': ['.translate/'],
  'translate-data.yml#translate#translate3': ['.translate/'],
  'video-formats.yml#video#script': ['video/output/formats/script.json'],
  // Its edits are the product; the check still fails on .git/ and
  // node_modules/, and the publisher runs from a clean checkout.
  'self-heal.yml#repair#session': ['.'],
};

/** Agent steps that are neither confined nor probes, each with the reason. Keep it empty if you can. */
const EXEMPT: Record<string, string> = {};

/**
 * The one-word quota probes: they read no web content and write nothing, so
 * they are not confined. Since the round-2 audit (N7) they no longer get
 * --dangerously-skip-permissions either: they call no tool, and in print mode
 * a tool nobody allowed is refused, not prompted for.
 */
const PROBES = new Set([
  'credential-canary.yml#canary#claude',
  'kpi-refresh.yml#resolve#quota_probe',
  'self-heal.yml#repair#quota_probe',
  'translate-data.yml#translate#quota_probe',
  'update-data.yml#resolve#quota_probe',
]);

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
    expect([...PROBES].filter((k) => !live.has(k))).toEqual([]);
    expect(Object.keys(EXEMPT).filter((k) => !live.has(k))).toEqual([]);
  });

  it('every agent step is confined, a probe, or exempt with a reason (a new one fails here)', () => {
    const unlisted = all.map((a) => key(a.f, a.job, a.s)).filter((k) => !(k in CONFINED) && !PROBES.has(k) && !(k in EXEMPT));
    expect(unlisted).toEqual([]);
    for (const [k, why] of Object.entries(EXEMPT)) expect(why.trim().length, k).toBeGreaterThan(20);
  });

  it("every agent step gets the job's own token and the bot allowance (N2)", () => {
    for (const a of all) {
      const k = key(a.f, a.job, a.s);
      expect(String(a.s.with?.github_token ?? '').replace(/\s+/g, ''), k).toBe('${{github.token}}');
      expect(String(a.s.with?.allowed_bots ?? ''), k).toBe('github-actions[bot]');
    }
  });

  it('an agent that can write under /tmp runs with the tsx cache off', () => {
    for (const a of all) {
      if (!/--add-dir\s+\/tmp\b/.test(String(a.s.with?.claude_args ?? ''))) continue;
      const jobs = load(a.f);
      expect(jobs[a.job].env?.TSX_DISABLE_CACHE, key(a.f, a.job, a.s)).toBe('1');
    }
  });

  it('no agent step skips permissions, the quota probes included', () => {
    const bad = all
      .filter((a) => String(a.s.with?.claude_args ?? '').includes('--dangerously-skip-permissions'))
      .map((a) => key(a.f, a.job, a.s));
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
        const state = (before.run ?? '').match(/scripts\/ci\/confine-agent-writes\.ts snapshot --state "\$RUNNER_TEMP\/([\w-]+\.json)"/)?.[1];
        expect(state, 'snapshot step').toBeTruthy();
        // The check runs the copy the snapshot made, after verifying it.
        const run = after.run ?? '';
        const verify = run.indexOf(`echo "$CONFINE_CHECKER  $RUNNER_TEMP/${state}.mjs" | sha256sum --check --status`);
        const exec = run.indexOf(`node "$RUNNER_TEMP/${state}.mjs" check --state "$RUNNER_TEMP/${state}" --sha "$CONFINE_SHA"`);
        expect(verify, 'sha256sum of the checker copy').toBeGreaterThan(-1);
        expect(exec, 'node runs the checker copy').toBeGreaterThan(verify);
        expect(run).not.toMatch(/npx|tsx|scripts\/ci\/confine-agent-writes/);
        expect(after.if ?? '').toMatch(new RegExp(`!cancelled\\(\\) && steps\\.${before.id}\\.outcome == 'success'`));
        expect(after.env?.CONFINE_SHA).toBe(`\${{ steps.${before.id}.outputs.sha }}`);
        expect(after.env?.CONFINE_CHECKER).toBe(`\${{ steps.${before.id}.outputs.checker }}`);
        // The batch job builds its list in a loop over the new slugs.
        expect(allows(before.run ?? '').sort()).toEqual([...allow].sort());
        expect(allows(after.run ?? '').sort()).toEqual([...allow].sort());
      });

      it('never runs unconfined: an agent that runs after a failure needs its snapshot', () => {
        const before = a.steps[a.i - 1];
        const cond = String(a.s.if ?? '');
        if (/!cancelled\(\)|always\(\)/.test(cond)) {
          expect(cond).toContain(`steps.${before.id}.outcome == 'success'`);
        }
        // Same gate otherwise: the snapshot runs whenever the agent would.
        if (cond && !/!cancelled\(\)|always\(\)/.test(cond)) expect(String(before.if ?? '')).toBe(cond);
      });

      it('sets up Node 22 or later before the snapshot (the checker copy is type-stripped by node)', () => {
        const setup = a.steps.findIndex((s) => String(s.uses ?? '').startsWith('actions/setup-node@'));
        expect(setup).toBeGreaterThan(-1);
        expect(setup).toBeLessThan(a.i - 1);
        expect(Number(String(a.steps[setup].with?.['node-version'] ?? '0').replace(/\D.*$/, ''))).toBeGreaterThanOrEqual(22);
      });
    });
  }
});
