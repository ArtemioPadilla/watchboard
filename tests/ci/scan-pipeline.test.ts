/**
 * P-05 / ADR-0004: two scan workflows, one writer per state file, and the
 * light scan dispatching the heavy scan on demand.
 *
 * Pins:
 *   - every scan state file has exactly one writing workflow: since ADR-0005
 *     the one that pushes its state/* branch with state-branch.ts (found by
 *     parsing every workflow's run steps, not by a hand-kept list), and no
 *     workflow commits those files to main (`git add` / `git rm` pathspecs);
 *   - every reader pulls the branches it reads before it reads them;
 *   - the scripts that write those files run in that workflow only;
 *   - the dispatch rule (something waiting, nothing in flight, 24 h cap,
 *     60/180 min interval, 10 a day) and the heavy scan's guard;
 *   - the fallback schedules and the concurrency groups still exist.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import {
  decideDispatch,
  guardHeavyRun,
  runDispatch,
  runGuard,
  HEAVY_WORKFLOW,
  HIGH_MIN_INTERVAL_MIN,
  PENDING_MIN_INTERVAL_MIN,
  GUARD_MIN_INTERVAL_MIN,
  FALLBACK_MIN_INTERVAL_MIN,
  MAX_DISPATCHES_PER_24H,
  MAX_DISPATCHES_PER_WINDOW,
  WINDOW_HOURS,
  BOT_LOGIN,
  countsAgainstCap,
  EXPRESS_REASON,
  EXPRESS_TITLE,
  type CliDeps,
  type RunSummary,
} from '../../scripts/ci/heavy-dispatch.js';
import { HIGH_THRESHOLD } from '../../src/lib/keyword-match.js';
import { STATE_BRANCHES, ownerOf, type StateName } from '../../scripts/ci/state-branch.js';
import { DISPATCH_RULES } from '../../worker/handlers/dispatch.js';

const ROOT = join(__dirname, '..', '..');
const WF_DIR = join(ROOT, '.github/workflows');
const wfText = (name: string) => readFileSync(join(WF_DIR, name), 'utf8');
const wfYaml = (name: string) => parse(wfText(name)) as Workflow;

interface Step { name?: string; id?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; ['timeout-minutes']?: number }
interface Job { needs?: string | string[]; if?: string; permissions?: Record<string, string>; outputs?: Record<string, string>; steps?: Step[]; ['timeout-minutes']?: number }
interface Workflow { on: Record<string, unknown>; concurrency?: { group: string; ['cancel-in-progress']: boolean }; permissions?: Record<string, string>; jobs: Record<string, Job> }

const NOW = new Date('2026-12-08T12:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const run = (over: Partial<RunSummary> = {}): RunSummary => ({ status: 'completed', conclusion: 'success', created_at: ago(300), event: 'schedule', ...over });
const HIGH = { score: HIGH_THRESHOLD };
const MODERATE = { score: 0.4 };

// ── The one-writer property ─────────────────────────────────────────────
//
// ADR-0005 moved the scan state off main: each writer force-pushes its files
// to its own state/* branch with scripts/ci/state-branch.ts. One writer per
// file (ADR-0004) is now one writer per branch, plus: no workflow commits any
// of those files to main, and no workflow pushes a state/* ref by other means.

/** Every `public/_hourly/...` pathspec a run script stages (git add / git rm), comments excluded. */
function stagedHourlySpecs(script: string): string[] {
  const lines = script
    .replace(/\\\n\s*/g, ' ') // join continuation lines
    .split('\n')
    .filter((l) => !/^\s*#/.test(l));
  const text = lines.join('\n');
  const specs: string[] = [];
  const tokens = (s: string) => s.match(/public\/_hourly(?:\/[^\s"';)|&]*)?/g) ?? [];
  for (const l of lines) {
    if (/\bgit\s+(add|rm)\b/.test(l)) specs.push(...tokens(l));
  }
  // `for f in a b c; do [ -f "$f" ] && git add "$f"; done`
  for (const m of text.matchAll(/for\s+(\w+)\s+in\s+([^;]*?);\s*do\b([\s\S]*?)\bdone\b/g)) {
    if (new RegExp(`git\\s+(add|rm)\\b[^\\n]*"?\\$\\{?${m[1]}\\}?"?`).test(m[3])) specs.push(...tokens(m[2]));
  }
  return specs;
}

function specMatches(spec: string, file: string): boolean {
  const s = spec.replace(/\/+$/, '');
  if (s === 'public/_hourly') return file.startsWith('public/_hourly/');
  const re = new RegExp('^' + s.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$');
  return re.test(file);
}

/** Every `state-branch.ts <mode> <name>...` call in a run script, comments excluded. */
function stateBranchCalls(script: string): Array<{ mode: string; names: string[] }> {
  return script
    .replace(/\\\n\s*/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .flatMap((l) => [...l.matchAll(/scripts\/ci\/state-branch\.ts\s+(\w+)((?:\s+[\w-]+)*)/g)])
    .map((m) => ({ mode: m[1], names: m[2].trim().split(/\s+/).filter((n) => n && !n.startsWith('--')) }));
}

const SCAN_STATE_FILES = [
  'state.json', 'pending-candidates.json', 'heavy-state.json', 'heavy-triage.json', 'triage-log.json',
  'triage-log-2026-W50.json', 'alerts.json', 'gdacs.json', 'freezer-log.json', 'telegram-sent.json',
  'telegram-sent-es.json', 'source-health.json', 'heavy-source-health.json',
].map((f) => `public/_hourly/${f}`);

const allSteps = () =>
  readdirSync(WF_DIR)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((wf) => Object.values(wfYaml(wf).jobs ?? {}).flatMap((job) => (job.steps ?? []).map((step) => ({ wf, step }))));

/** Branch name → workflows that push it. */
function branchWriters(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { wf, step } of allSteps()) {
    for (const call of stateBranchCalls(step.run ?? '')) {
      if (call.mode !== 'push') continue;
      for (const n of call.names) {
        if (!out.has(n)) out.set(n, new Set());
        out.get(n)!.add(wf);
      }
    }
  }
  return out;
}

describe('stagedHourlySpecs / stateBranchCalls (the extractors the one-writer test relies on)', () => {
  it('finds plain adds, guarded adds, for-loop lists, directory adds and ls-files | git rm, and skips comments', () => {
    const script = [
      '# git add public/_hourly/state.json  (a comment, not a writer)',
      'git add public/_hourly/heavy-state.json',
      '[ -f public/_hourly/heavy-triage.json ] && git add public/_hourly/heavy-triage.json',
      'for f in public/_hourly/a.json \\',
      '         public/_hourly/b-[0-9]*.json; do',
      '  [ -f "$f" ] && git add "$f"',
      'done',
      "git ls-files -z --deleted -- 'public/_hourly/c-[0-9]*.json' \\",
      '  | xargs -0 -r git rm -q --cached --',
      'git add "trackers/$T/" public/_hourly/ public/_social/ || true',
    ].join('\n');
    expect(stagedHourlySpecs(script)).toEqual([
      'public/_hourly/heavy-state.json',
      'public/_hourly/heavy-triage.json',
      'public/_hourly/heavy-triage.json',
      'public/_hourly/c-[0-9]*.json',
      'public/_hourly/',
      'public/_hourly/a.json',
      'public/_hourly/b-[0-9]*.json',
    ]);
    expect(specMatches('public/_hourly/', 'public/_hourly/state.json')).toBe(true);
    expect(specMatches('public/_hourly/triage-log-[0-9]*.json', 'public/_hourly/triage-log-2026-W50.json')).toBe(true);
    expect(specMatches('public/_hourly/triage-log-[0-9]*.json', 'public/_hourly/triage-log.json')).toBe(false);
  });

  it('reads state-branch.ts calls with their names, flags dropped, comments skipped', () => {
    const script = [
      '# npx tsx scripts/ci/state-branch.ts push telegram  (a comment)',
      'npx tsx scripts/ci/state-branch.ts pull light-scan hourly-scan --optional',
      'PUSH_STATE_DETAIL=x \\',
      '  npx tsx scripts/ci/state-branch.ts push light-scan "${checks[@]}"',
    ].join('\n');
    expect(stateBranchCalls(script)).toEqual([
      { mode: 'pull', names: ['light-scan', 'hourly-scan'] },
      { mode: 'push', names: ['light-scan'] },
    ]);
  });
});

describe('one workflow writes each scan state file (ADR-0004), on its own state branch (ADR-0005)', () => {
  it('every state branch has exactly one pushing workflow: the one STATE_BRANCHES names', () => {
    const writers = branchWriters();
    expect([...writers.keys()].sort()).toEqual(Object.keys(STATE_BRANCHES).sort());
    for (const [name, wfs] of writers) {
      expect([...wfs], name).toEqual([STATE_BRANCHES[name as StateName].workflow]);
    }
  });

  it('each file belongs to the workflow ADR-0004 assigns it to', () => {
    const writers = branchWriters();
    const owner = (f: string) => [...(writers.get(ownerOf(f) ?? '') ?? [])];
    for (const f of ['state.json', 'pending-candidates.json', 'triage-log.json', 'triage-log-2026-W50.json', 'alerts.json', 'gdacs.json', 'freezer-log.json', 'source-health.json']) {
      expect(owner(f), f).toEqual(['light-scan.yml']);
    }
    for (const f of ['heavy-state.json', 'heavy-triage.json', 'heavy-source-health.json']) expect(owner(f), f).toEqual(['hourly-scan.yml']);
    expect(owner('telegram-sent.json')).toEqual(['telegram-notify.yml']);
    expect(owner('telegram-sent-es.json')).toEqual(['telegram-notify.yml']);
  });

  it('no workflow commits a scan state file to main (git add / git rm), nor the whole public/_hourly/ directory', () => {
    const onMain: string[] = [];
    for (const { wf, step } of allSteps()) {
      for (const spec of stagedHourlySpecs(step.run ?? '')) {
        if (/^public\/_hourly\/?$/.test(spec) || SCAN_STATE_FILES.some((f) => specMatches(spec, f))) onMain.push(`${wf}: ${step.name} (${spec})`);
      }
    }
    expect(onMain).toEqual([]);
  });

  it('the scan state files are gitignored and none is tracked on main', () => {
    const tracked = execFileSync('git', ['ls-files', 'public/_hourly'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((f) => /^public\/_hourly\/[^/]+$/.test(f));
    expect(tracked.filter((f) => ownerOf(f.split('/').pop()!))).toEqual([]);
    for (const f of SCAN_STATE_FILES) {
      const r = spawnSync('git', ['check-ignore', '-q', '--no-index', f], { cwd: ROOT });
      expect(r.status, `${f} must be gitignored`).toBe(0);
    }
  });

  it('no workflow pushes a state/* branch except through state-branch.ts', () => {
    const raw = readdirSync(WF_DIR).filter((wf) => /refs\/heads\/state\/|origin\s+[^\s]*:?state\/|git push[^\n]*state\//.test(wfText(wf)));
    expect(raw).toEqual([]);
  });

  it('every writer pulls its branch earlier in the same job, so the push has a lease', () => {
    for (const wfName of readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))) {
      for (const [jobName, job] of Object.entries(wfYaml(wfName).jobs ?? {})) {
        const steps = job.steps ?? [];
        steps.forEach((step, i) => {
          for (const call of stateBranchCalls(step.run ?? '').filter((c) => c.mode === 'push')) {
            const pulled = steps.slice(0, i).flatMap((s) => stateBranchCalls(s.run ?? '').filter((c) => c.mode === 'pull' && !/--optional/.test(s.run ?? '')).flatMap((c) => c.names));
            for (const n of call.names) expect(pulled, `${wfName} ${jobName}: push ${n}`).toContain(n);
          }
        });
      }
    }
  });

  it('the scripts that write the scan state run only in the owning workflow', () => {
    const scripts = (dir: string): string[] =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? scripts(join(dir, d.name)) : /\.ts$/.test(d.name) && !/\.test\.ts$/.test(d.name) ? [join(dir, d.name)] : [],
      );
    const all = [...scripts('scripts'), ...scripts('src/lib')];
    const callers = (re: RegExp) => all.filter((f) => re.test(readFileSync(join(ROOT, f), 'utf8'))).sort();
    // state.json and the queue: the light scan. heavy-state.json: the heavy scan.
    expect(callers(/\bsaveState\(|\bsavePending\(/)).toEqual(['scripts/hourly-light-scan.ts', 'scripts/hourly-types.ts']);
    expect(callers(/\bsaveHeavyState\(/)).toEqual(['scripts/hourly-scan.ts', 'scripts/hourly-types.ts']);
    expect(callers(/heavy-triage\.json/).filter((f) => !/hourly-types|triage-log\.ts/.test(f))).toContain('scripts/record-heavy-triage.ts');

    // Which workflows run them.
    const runners = (script: string) =>
      readdirSync(WF_DIR).filter((wf) => new RegExp(`npx tsx ${script.replace(/\./g, '\\.')}(\\s|$)`, 'm').test(wfText(wf))).sort();
    expect(runners('scripts/hourly-light-scan.ts')).toEqual(['light-scan.yml']);
    expect(runners('scripts/hourly-scan.ts')).toEqual(['hourly-scan.yml']);
    expect(runners('scripts/record-heavy-triage.ts')).toEqual(['hourly-scan.yml']);
    // hourly-triage.ts writes triage-log.json directly; no workflow may run it.
    expect(runners('scripts/hourly-triage.ts')).toEqual([]);
  });
});

describe('every reader pulls the state it reads (ADR-0005)', () => {
  /** Names pulled by the steps of `job` before the step whose name starts with `before`. */
  const pulledBefore = (wfName: string, jobName: string, before: string) => {
    const steps = wfYaml(wfName).jobs[jobName].steps ?? [];
    const i = steps.findIndex((s) => s.name?.startsWith(before));
    expect(i, `${wfName} ${jobName}: step "${before}"`).toBeGreaterThan(0);
    return steps.slice(0, i).flatMap((s) => stateBranchCalls(s.run ?? '').filter((c) => c.mode === 'pull').flatMap((c) => c.names));
  };

  it.each([
    ['light-scan.yml', 'scan', 'Run light scan', ['light-scan', 'hourly-scan']],
    // The freezer reads triage-log.json and freezer-log.json (#613).
    ['light-scan.yml', 'scan', 'Thaw frozen trackers with new coverage', ['light-scan']],
    ['hourly-scan.yml', 'guard', 'Skip a run inside the minimum interval', ['hourly-scan']],
    ['hourly-scan.yml', 'scan', 'Poll news sources', ['light-scan', 'hourly-scan']],
    ['hourly-scan.yml', 'act', 'Lint new events', ['light-scan']],
    ['telegram-notify.yml', 'notify', 'Post hourly tracker updates', ['telegram', 'light-scan']],
    ['deploy.yml', 'build', 'Build Astro site', ['light-scan', 'hourly-scan', 'telegram']],
    ['docker-publish.yml', 'build', 'Build amd64 image', ['light-scan', 'hourly-scan', 'telegram']],
    ['metrics-daily.yml', 'collect', 'Latency ledger', ['light-scan']],
    // Light-scan alerts from the triage log, tracker updates from telegram-sent.json.
    ['metrics-daily.yml', 'collect', 'Social engagement by kind of post', ['light-scan', 'telegram']],
    ['decider-shadow.yml', 'shadow', 'Shadow run', ['light-scan']],
    // new_tracker decisions from triage-log.json and heavy-triage.json.
    ['tracker-lifecycle.yml', 'queue', 'Run the queue', ['light-scan', 'hourly-scan']],
    ['credential-canary.yml', 'delivery', 'Check delivery', ['light-scan', 'telegram']],
    ['update-data.yml', 'finalize', 'Lint new events', ['light-scan']],
  ] as const)('%s %s pulls before "%s"', (wfName, jobName, before, names) => {
    expect(pulledBefore(wfName, jobName, before)).toEqual(expect.arrayContaining([...names]));
  });

  it('the scans themselves fail on a pull of their own branch they cannot make (no --optional): a scan without its memory re-posts', () => {
    for (const [wfName, jobName, own] of [['light-scan.yml', 'scan', 'light-scan'], ['hourly-scan.yml', 'scan', 'hourly-scan'], ['telegram-notify.yml', 'notify', 'telegram']] as const) {
      const pulls = (wfYaml(wfName).jobs[jobName].steps ?? []).filter((s) => stateBranchCalls(s.run ?? '').some((c) => c.mode === 'pull' && c.names.includes(own)));
      expect(pulls, `${wfName} ${jobName}`).toHaveLength(1);
      expect(pulls[0].run, `${wfName} ${jobName}`).not.toMatch(/--optional/);
      expect(pulls[0].if, `${wfName} ${jobName}`).toBeUndefined();
      expect((pulls[0] as Step & { ['continue-on-error']?: boolean })['continue-on-error'], `${wfName} ${jobName}`).toBeUndefined();
    }
  });

  it('every file a script reads from public/_hourly/ belongs to a state branch or stays on main on purpose', () => {
    // A file a script reads there that no branch owns would be read from a
    // checkout that never has it (gitignored) or from a stale copy on main.
    const scripts = (dir: string): string[] =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? scripts(join(dir, d.name)) : /\.(ts|mjs|sh)$/.test(d.name) && !/\.test\.ts$/.test(d.name) ? [join(dir, d.name)] : [],
      );
    const named = new Set<string>();
    for (const f of [...scripts('scripts'), ...scripts('src/lib')]) {
      const text = readFileSync(join(ROOT, f), 'utf8');
      for (const m of text.matchAll(/_hourly['"]?\s*,\s*['"]([\w.-]+\.json)['"]/g)) named.add(m[1]);
      for (const m of text.matchAll(/_hourly\/([\w.-]+\.json)/g)) named.add(m[1]);
    }
    // On main on purpose (ADR-0005): not high-churn state. realtime-state.json
    // is declared in hourly-types.ts and written by nothing.
    const onMain = new Set(['today-updates.json', 'realtime-state.json']);
    const orphan = [...named].filter((f) => !ownerOf(f) && !onMain.has(f) && !/YYYY|\*/.test(f)).sort();
    expect(orphan).toEqual([]);
    for (const f of ['freezer-log.json', 'telegram-sent-es.json', 'heavy-triage.json', 'gdacs.json']) expect(named.has(f), f).toBe(true);
  });
});

// ── The dispatch rule ───────────────────────────────────────────────────

describe('decideDispatch', () => {
  it('does nothing when no candidate waits', () => {
    expect(decideDispatch({ waiting: [], runs: [], now: NOW })).toMatchObject({ dispatch: false, reason: 'empty' });
  });

  it('dispatches with reason high when a >= 0.85 candidate waits and 60 min have passed', () => {
    const d = decideDispatch({ waiting: [MODERATE, HIGH], lastHeavyScan: ago(HIGH_MIN_INTERVAL_MIN), runs: [run()], now: NOW });
    expect(d).toMatchObject({ dispatch: true, reason: 'high' });
  });

  it('waits out the 60 min interval for a high candidate', () => {
    const d = decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(HIGH_MIN_INTERVAL_MIN - 1), runs: [run()], now: NOW });
    expect(d).toMatchObject({ dispatch: false, reason: 'min-interval' });
  });

  it('needs PENDING_MIN_INTERVAL_MIN when only moderate candidates wait', () => {
    expect(decideDispatch({ waiting: [MODERATE], lastHeavyScan: ago(PENDING_MIN_INTERVAL_MIN - 1), runs: [], now: NOW }))
      .toMatchObject({ dispatch: false, reason: 'min-interval' });
    expect(decideDispatch({ waiting: [MODERATE], lastHeavyScan: ago(PENDING_MIN_INTERVAL_MIN), runs: [], now: NOW }))
      .toMatchObject({ dispatch: true, reason: 'pending' });
    expect(HIGH_MIN_INTERVAL_MIN).toBeLessThan(PENDING_MIN_INTERVAL_MIN);
  });

  it('dispatches when no heavy scan was ever recorded', () => {
    expect(decideDispatch({ waiting: [MODERATE], runs: [], now: NOW })).toMatchObject({ dispatch: true, reason: 'pending' });
  });

  it('never dispatches while a heavy run is queued or in progress', () => {
    for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) {
      const d = decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(600), runs: [run({ status, conclusion: null, created_at: ago(2) })], now: NOW });
      expect(d, status).toMatchObject({ dispatch: false, reason: 'in-flight' });
    }
  });

  it('counts a failed run as an attempt, so a broken heavy scan is not re-dispatched every 15 min', () => {
    const d = decideDispatch({
      waiting: [HIGH],
      lastHeavyScan: ago(600),
      runs: [run({ conclusion: 'failure', created_at: ago(20), event: 'workflow_dispatch' })],
      now: NOW,
    });
    expect(d).toMatchObject({ dispatch: false, reason: 'min-interval' });
  });

  it('does not let a guard-skipped (successful, no-op) run reset the interval', () => {
    const d = decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(90), runs: [run({ created_at: ago(10) })], now: NOW });
    expect(d).toMatchObject({ dispatch: true, reason: 'high' });
  });

  it('stops at MAX_DISPATCHES_PER_24H dispatched runs in a rolling day', () => {
    // Fewer than MAX_DISPATCHES_PER_WINDOW in the last 6 h, the rest earlier in the day,
    // so the window cap is not what stops them.
    const recent = Array.from({ length: MAX_DISPATCHES_PER_WINDOW - 1 }, (_, i) => HIGH_MIN_INTERVAL_MIN + 10 + i * 120);
    const older = Array.from({ length: MAX_DISPATCHES_PER_24H - recent.length }, (_, i) => WINDOW_HOURS * 60 + 10 + i * 90);
    const runs = [...recent, ...older].map((m) => run({ event: 'workflow_dispatch', created_at: ago(m) }));
    expect(runs).toHaveLength(MAX_DISPATCHES_PER_24H);
    expect(Math.max(...older)).toBeLessThan(24 * 60);
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(HIGH_MIN_INTERVAL_MIN + 10), runs, now: NOW })).toMatchObject({ dispatch: false, reason: 'daily-cap' });
    // One of them a day old: back under the cap.
    runs[runs.length - 1] = run({ event: 'workflow_dispatch', created_at: ago(24 * 60 + 1) });
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(HIGH_MIN_INTERVAL_MIN + 10), runs, now: NOW })).toMatchObject({ dispatch: true });
  });

  it('spreads the day\'s budget: at most MAX_DISPATCHES_PER_WINDOW in any WINDOW_HOURS (N2, round-2 audit)', () => {
    expect([MAX_DISPATCHES_PER_WINDOW, WINDOW_HOURS]).toEqual([4, 6]);
    // A night like 2026-12-18's: four dispatches in the last five hours.
    const night = [70, 140, 210, 290].map((m) => run({ event: 'workflow_dispatch', created_at: ago(m) }));
    const d = decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(70), runs: night, now: NOW });
    expect(d).toMatchObject({ dispatch: false, reason: 'window-cap' });
    expect(d.detail).toBe('4 dispatched runs in the last 6 h (cap 4, 14 a day)');
    // The oldest leaves the window: room again.
    night[3] = run({ event: 'workflow_dispatch', created_at: ago(WINDOW_HOURS * 60 + 1) });
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(70), runs: night, now: NOW })).toMatchObject({ dispatch: true, reason: 'high' });
    // Schedule and manual runs do not count.
    const mixed = [70, 140, 210, 290].map((m, i) => run({ event: i ? 'schedule' : 'workflow_dispatch', created_at: ago(m) }));
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(70), runs: mixed, now: NOW })).toMatchObject({ dispatch: true });
  });

  it('counts only the runs the automation dispatched: a person\'s manual runs do not eat the caps (N3, round-3 audit)', () => {
    const bot = { actor: { login: BOT_LOGIN }, triggering_actor: { login: BOT_LOGIN } };
    const human = { actor: { login: 'ArtemioPadilla' }, triggering_actor: { login: 'ArtemioPadilla' } };
    expect(countsAgainstCap(run({ event: 'workflow_dispatch', ...bot }))).toBe(true);
    expect(countsAgainstCap(run({ event: 'workflow_dispatch', ...human }))).toBe(false);
    expect(countsAgainstCap(run({ event: 'schedule', ...bot }))).toBe(false);
    // Who created the run decides, not who re-ran it: the watchdog re-running
    // a manual run does not make it automatic, nor the reverse.
    expect(countsAgainstCap(run({ event: 'workflow_dispatch', actor: human.actor, triggering_actor: bot.actor }))).toBe(false);
    expect(countsAgainstCap(run({ event: 'workflow_dispatch', actor: bot.actor, triggering_actor: human.actor }))).toBe(true);
    // An actor the API did not report counts, as before.
    expect(countsAgainstCap(run({ event: 'workflow_dispatch' }))).toBe(true);
    expect(countsAgainstCap(run({ event: 'workflow_dispatch', actor: null }))).toBe(true);

    // 2026-12-19: eight automatic runs through the day, then three manual
    // ones at 22:10, 22:43 and 23:07. The light scan of 00:30 must dispatch.
    // (eleven automatic runs since 2026-12-20, when the day's cap became 14)
    const auto = [130, 230, 320, 410, 500, 590, 680, 860, 1040, 1220, 1400].map((m) => run({ event: 'workflow_dispatch', created_at: ago(m), ...bot }));
    const manual = [83, 107, 140].map((m) => run({ event: 'workflow_dispatch', created_at: ago(m), ...human }));
    const d = decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(83), runs: [...manual, ...auto], now: NOW });
    expect(d).toMatchObject({ dispatch: true, reason: 'high' });
    // The same fourteen runs, all automatic: the day's cap holds.
    const allBot = [...manual, ...auto].map((r) => ({ ...r, ...bot }));
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(83), runs: allBot, now: NOW })).toMatchObject({ dispatch: false, reason: 'daily-cap' });
    // Manual runs in six hours do not close the window either; as many automatic ones do.
    const manyManual = [...manual, run({ event: 'workflow_dispatch', created_at: ago(200), ...human })];
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(83), runs: manyManual, now: NOW })).toMatchObject({ dispatch: true });
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(83), runs: manyManual.map((r) => ({ ...r, ...bot })), now: NOW })).toMatchObject({ dispatch: false, reason: 'window-cap' });
    // A manual run still counts for the interval through lastHeavyScan, and while it is in flight.
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(20), runs: manual, now: NOW })).toMatchObject({ dispatch: false, reason: 'min-interval' });
    expect(decideDispatch({ waiting: [HIGH], runs: [run({ status: 'in_progress', conclusion: null, event: 'workflow_dispatch', created_at: ago(2), ...human })], now: NOW })).toMatchObject({ dispatch: false, reason: 'in-flight' });
  });

  it('treats a lastHeavyScan in the future as unknown instead of blocking forever', () => {
    const future = new Date(NOW.getTime() + 3600_000).toISOString();
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: future, runs: [], now: NOW })).toMatchObject({ dispatch: true });
  });

  it('bounds the heavy scan to at most one run per hour', () => {
    // The guard and the light scan use the same floor.
    expect(GUARD_MIN_INTERVAL_MIN).toBe(HIGH_MIN_INTERVAL_MIN);
    expect(HIGH_MIN_INTERVAL_MIN).toBeGreaterThanOrEqual(60);
    expect(MAX_DISPATCHES_PER_24H).toBeLessThanOrEqual(24);
  });

  it('uses the limits the owner chose: 60 / 180 min (decision HD, 2026-12-09), 14 a day and 4 per 6 h (2026-12-20)', () => {
    expect(HIGH_MIN_INTERVAL_MIN).toBe(60);
    expect(PENDING_MIN_INTERVAL_MIN).toBe(180);
    expect(MAX_DISPATCHES_PER_24H).toBe(14);
    expect(MAX_DISPATCHES_PER_WINDOW).toBe(4);
    // A moderate-only queue is triaged at 3 h, no longer held for 5.
    expect(decideDispatch({ waiting: [MODERATE], lastHeavyScan: ago(180), runs: [], now: NOW })).toMatchObject({ dispatch: true, reason: 'pending' });
    // Thirteen dispatches in a day leave room for a fourteenth.
    const thirteen = Array.from({ length: 13 }, (_, i) => run({ event: 'workflow_dispatch', created_at: ago(70 + i * 100) }));
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(70), runs: thirteen, now: NOW })).toMatchObject({ dispatch: true, reason: 'high' });
  });
});

describe('guardHeavyRun', () => {
  it('always runs a manual dispatch, however recent the last scan', () => {
    for (const reason of [undefined, '', 'manual']) {
      expect(guardHeavyRun({ event: 'workflow_dispatch', reason, lastHeavyScan: ago(1), now: NOW }).skip).toBe(false);
    }
  });

  it('skips a light-scan dispatch that raced a heavy commit (inside GUARD_MIN_INTERVAL_MIN)', () => {
    for (const reason of ['high', 'pending']) {
      expect(guardHeavyRun({ event: 'workflow_dispatch', reason, lastHeavyScan: ago(GUARD_MIN_INTERVAL_MIN - 1), now: NOW }).skip, reason).toBe(true);
      expect(guardHeavyRun({ event: 'workflow_dispatch', reason, lastHeavyScan: ago(GUARD_MIN_INTERVAL_MIN), now: NOW }).skip, reason).toBe(false);
    }
  });

  it('lets the fallback schedule work only when the on-demand path has been idle for FALLBACK_MIN_INTERVAL_MIN', () => {
    expect(FALLBACK_MIN_INTERVAL_MIN).toBe(PENDING_MIN_INTERVAL_MIN);
    expect(guardHeavyRun({ event: 'schedule', reason: '', lastHeavyScan: ago(FALLBACK_MIN_INTERVAL_MIN - 1), now: NOW }).skip).toBe(true);
    expect(guardHeavyRun({ event: 'schedule', reason: '', lastHeavyScan: ago(FALLBACK_MIN_INTERVAL_MIN), now: NOW }).skip).toBe(false);
    // A 6 h schedule must be able to run at all: the fallback interval is shorter.
    expect(FALLBACK_MIN_INTERVAL_MIN).toBeLessThan(6 * 60);
  });

  it('runs when lastHeavyScan is missing, garbage or in the future', () => {
    expect(guardHeavyRun({ event: 'schedule', now: NOW }).skip).toBe(false);
    expect(guardHeavyRun({ event: 'schedule', lastHeavyScan: 'nope', now: NOW }).skip).toBe(false);
    expect(guardHeavyRun({ event: 'schedule', lastHeavyScan: new Date(NOW.getTime() + 7200_000).toISOString(), now: NOW }).skip).toBe(false);
  });
});

// ── The CLI against files and a fake GitHub ─────────────────────────────

function fixture(opts: { pending: Array<{ url: string; score: number }>; heavy?: { lastHeavyScan?: string; seen?: Array<{ url: string; ts: string }> }; decided?: string[] }) {
  const dir = mkdtempSync(join(tmpdir(), 'heavy-dispatch-'));
  const pendingPath = join(dir, 'pending-candidates.json');
  const heavyStatePath = join(dir, 'heavy-state.json');
  const decisionsPath = join(dir, 'heavy-triage.json');
  writeFileSync(decisionsPath, JSON.stringify({ entries: (opts.decided ?? []).map((url) => ({ timestamp: ago(90), candidate: { url }, decision: 'discard', scanType: 'heavy' })) }));
  writeFileSync(pendingPath, JSON.stringify({
    version: 1,
    entries: opts.pending.map((p) => ({
      candidate: { title: p.url, url: p.url, source: 's', timestamp: ago(10), matchedTracker: 't', feedOrigin: 'rss' },
      score: p.score,
      recordedAt: ago(10),
    })),
  }));
  if (opts.heavy) writeFileSync(heavyStatePath, JSON.stringify({ seen: [], ...opts.heavy }));
  const outputs: Record<string, string> = {};
  const logs: string[] = [];
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  return {
    dir,
    outputs,
    logs,
    calls,
    deps(fetchImpl: (url: string, init: RequestInit) => Response, env: Record<string, string> = {}): CliDeps {
      return {
        fetch: (async (url: string, init: RequestInit) => {
          calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined });
          return fetchImpl(url, init);
        }) as unknown as typeof fetch,
        // The full limits; savings mode has its own tests (savings-mode.test.ts).
        env: { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: 'OUT', SAVINGS_MODE: 'off', ...env },
        now: () => NOW,
        log: (l) => logs.push(l),
        append: (file, text) => { outputs[file] = (outputs[file] ?? '') + text; },
        pendingPath,
        heavyStatePath,
        decisionsPath,
        legacyStatePath: join(dir, 'state.json'),
      };
    },
  };
}

const runsResponse = (runs: RunSummary[]) => new Response(JSON.stringify({ workflow_runs: runs }), { status: 200 });

describe('runDispatch', () => {
  it('dispatches hourly-scan.yml on main with the reason, and nothing else', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }], heavy: { lastHeavyScan: ago(120) } });
    const code = await runDispatch(f.deps((url) => (url.endsWith('/dispatches') ? new Response(null, { status: 204 }) : runsResponse([run()]))));
    expect(code).toBe(0);
    expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET https://api.github.com/repos/o/r/actions/workflows/${HEAVY_WORKFLOW}/runs?per_page=50`,
      `POST https://api.github.com/repos/o/r/actions/workflows/${HEAVY_WORKFLOW}/dispatches`,
    ]);
    expect(f.calls[1].body).toEqual({ ref: 'main', inputs: { reason: 'high' } });
  });

  it('in savings mode waits longer before the next one', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }], heavy: { lastHeavyScan: ago(120) } });
    expect(await runDispatch(f.deps(() => runsResponse([]), { SAVINGS_MODE: 'on' }))).toBe(0);
    expect(f.calls.map((c) => c.method)).toEqual(['GET']);
    expect(f.logs.join('\n')).toContain('min-interval');
  });

  it('ignores queue entries a heavy triage already decided', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }], heavy: { lastHeavyScan: ago(120), seen: [{ url: 'https://a', ts: ago(100) }] }, decided: ['https://a'] });
    expect(await runDispatch(f.deps(() => runsResponse([])))).toBe(0);
    expect(f.calls).toEqual([]);
  });

  it('still dispatches for an entry the heavy scan marked seen but never decided (round-3 N4)', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }], heavy: { lastHeavyScan: ago(120), seen: [{ url: 'https://a', ts: ago(100) }] } });
    expect(await runDispatch(f.deps(() => runsResponse([])))).toBe(0);
    expect(f.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
  });

  it('does not call the API at all when nothing waits', async () => {
    const f = fixture({ pending: [] });
    expect(await runDispatch(f.deps(() => runsResponse([])))).toBe(0);
    expect(f.calls).toEqual([]);
  });

  it('does not dispatch blind when the run list cannot be read', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }] });
    expect(await runDispatch(f.deps(() => new Response('nope', { status: 502 })))).toBe(0);
    expect(f.calls.map((c) => c.method)).toEqual(['GET']);
    expect(f.logs.join('\n')).toMatch(/::warning::Could not list hourly-scan\.yml runs/);
  });

  it('turns the step red when the dispatch is refused', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.3 }] });
    const code = await runDispatch(f.deps((url) => (url.endsWith('/dispatches') ? new Response('forbidden', { status: 403 }) : runsResponse([]))));
    expect(code).toBe(1);
    expect(f.logs.join('\n')).toMatch(/::error::workflow_dispatch of hourly-scan\.yml failed \(HTTP 403/);
  });

  it('leaves a no-op with a warning when there is no token', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }] });
    expect(await runDispatch(f.deps(() => runsResponse([]), { GH_TOKEN: '', GITHUB_TOKEN: '' }))).toBe(0);
    expect(f.calls).toEqual([]);
    expect(f.logs.join('\n')).toMatch(/::warning::GITHUB_REPOSITORY or GH_TOKEN is not set/);
  });
});

describe('runGuard', () => {
  it('writes skip=true for a schedule run right after a heavy scan, skip=false for a manual one', () => {
    const f = fixture({ pending: [], heavy: { lastHeavyScan: ago(10) } });
    runGuard(f.deps(() => runsResponse([]), { EVENT_NAME: 'schedule', DISPATCH_REASON: '' }));
    runGuard(f.deps(() => runsResponse([]), { EVENT_NAME: 'workflow_dispatch', DISPATCH_REASON: 'manual' }));
    expect(f.outputs.OUT).toBe('skip=true\nskip=false\n');
  });
});

// ── The workflows ───────────────────────────────────────────────────────

describe('light-scan.yml dispatches the heavy scan', () => {
  const doc = wfYaml('light-scan.yml');
  const scan = doc.jobs.scan;
  const steps = scan.steps ?? [];
  const idx = (p: string) => steps.findIndex((s) => s.name?.startsWith(p));

  it('after the state commit and the alerts publish, only when both the scan and the commit succeeded', () => {
    const i = idx('Dispatch the heavy scan');
    expect(i).toBeGreaterThan(idx('Commit pending-candidates'));
    expect(i).toBeGreaterThan(idx('Publish alerts.json'));
    const step = steps[i];
    expect(steps[idx('Commit pending-candidates')].id).toBe('commit');
    expect(step.if).toBe("always() && steps.scan.outcome == 'success' && steps.commit.outcome == 'success'");
    expect(step.run).toBe('npx tsx scripts/ci/heavy-dispatch.ts dispatch');
    expect(step.env?.GH_TOKEN).toBe('${{ github.token }}');
    expect(step['timeout-minutes']).toBe(1);
  });

  it('only the scan job may dispatch (actions: write); the other jobs keep read', () => {
    expect(scan.permissions).toEqual({ contents: 'write', actions: 'write' });
    expect(doc.permissions?.actions).toBe('read');
    expect(doc.jobs.guard.permissions).toBeUndefined();
  });

  it('keeps an hourly fallback schedule, workflow_dispatch and its non-cancelling concurrency group', () => {
    // Hourly since the Worker dispatches every 15 min (27 empty fallback runs a day before).
    expect((doc.on.schedule as Array<{ cron: string }>).map((s) => s.cron)).toEqual(['7 * * * *']);
    expect(doc.on).toHaveProperty('workflow_dispatch');
    expect(doc.concurrency).toEqual({ group: 'hourly-light-scan', 'cancel-in-progress': false });
  });
});

describe('hourly-scan.yml: on demand, guarded, with a fallback schedule', () => {
  const doc = wfYaml('hourly-scan.yml');

  it('keeps a fallback schedule, off the top of the hour, no more often than every 6 h', () => {
    const crons = (doc.on.schedule as Array<{ cron: string }>).map((s) => s.cron);
    expect(crons).toHaveLength(1);
    const [min, hour] = crons[0].split(' ');
    expect(min).toMatch(/^\d+$/);
    expect(Number(min)).not.toBe(0);
    expect(hour).toBe('*/6');
  });

  it('accepts the reasons the light scan sends, defaulting to manual', () => {
    const input = (doc.on.workflow_dispatch as { inputs: { reason: { type: string; options: string[]; default: string } } }).inputs.reason;
    expect(input.type).toBe('choice');
    expect(input.options).toEqual(['manual', 'high', 'pending', EXPRESS_REASON]);
    // How the dispatch tells an express run from one that counts against the caps.
    expect((doc as { 'run-name'?: string })['run-name']).toContain(EXPRESS_TITLE);
    expect(input.default).toBe('manual');
  });

  it('serialises runs and never cancels one', () => {
    expect(doc.concurrency).toEqual({ group: 'hourly-scan', 'cancel-in-progress': false });
  });

  it('runs the guard first, against main, and the scan only when the guard does not skip', () => {
    const guard = doc.jobs.guard;
    expect(guard.permissions).toEqual({ contents: 'read' });
    expect(guard.outputs?.skip).toBe('${{ steps.check.outputs.skip }}');
    expect(guard.steps?.[0]).toMatchObject({ uses: expect.stringMatching(/^actions\/checkout@/), with: { ref: 'main' } });
    const check = guard.steps?.find((s) => s.id === 'check');
    expect(check?.run).toBe('npx tsx scripts/ci/heavy-dispatch.ts guard');
    expect(check?.env).toEqual({ EVENT_NAME: '${{ github.event_name }}', DISPATCH_REASON: '${{ inputs.reason }}', SAVINGS_MODE: '${{ vars.SAVINGS_MODE }}' });

    expect(doc.jobs.scan.needs).toBe('guard');
    expect(doc.jobs.scan.if).toBe("needs.guard.outputs.skip != 'true'");
    // A run that queued behind another must read that run's state.
    expect(doc.jobs.scan.steps?.[0]).toMatchObject({ uses: expect.stringMatching(/^actions\/checkout@/), with: { ref: 'main' } });
    expect(doc.jobs['notify-failure'].needs).toContain('guard');
  });

  it('the light scan is the only automatic dispatcher of the heavy scan', () => {
    // Not the Worker (its allowlist), and no other workflow or script.
    expect(DISPATCH_RULES.map((r) => r.workflow)).not.toContain(HEAVY_WORKFLOW);
    const dispatchers = readdirSync(WF_DIR).filter((wf) => /gh workflow run hourly-scan|heavy-dispatch\.ts dispatch/.test(wfText(wf)));
    expect(dispatchers).toEqual(['light-scan.yml']);
  });
});
