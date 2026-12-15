/**
 * P-05 / ADR-0004: two scan workflows, one writer per state file, and the
 * light scan dispatching the heavy scan on demand.
 *
 * Pins:
 *   - every public/_hourly/*.json that a workflow commits is committed by
 *     exactly one workflow (found by parsing every workflow's `git add` /
 *     `git rm` pathspecs, not by a hand-kept list);
 *   - the scripts that write those files run in that workflow only;
 *   - the dispatch rule (something waiting, nothing in flight, 24 h cap,
 *     60/180 min interval, 10 a day) and the heavy scan's guard;
 *   - the fallback schedules and the concurrency groups still exist.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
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
  type CliDeps,
  type RunSummary,
} from '../../scripts/ci/heavy-dispatch.js';
import { HIGH_THRESHOLD } from '../../src/lib/keyword-match.js';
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

/** The state files a workflow could commit: what is on main plus what the scans write. */
function hourlyFiles(): string[] {
  const tracked = execFileSync('git', ['ls-files', 'public/_hourly'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /^public\/_hourly\/[^/]+\.json$/.test(f));
  const written = [
    'state.json', 'pending-candidates.json', 'heavy-state.json', 'heavy-triage.json', 'triage-log.json',
    'triage-log-2026-W50.json', 'alerts.json', 'gdacs.json', 'realtime-state.json', 'telegram-sent.json',
    'telegram-sent-es.json',
    'freezer-log.json',
  ].map((f) => `public/_hourly/${f}`);
  return [...new Set([...tracked, ...written])].sort();
}

function writersByFile(): Map<string, Set<string>> {
  const files = hourlyFiles();
  const out = new Map<string, Set<string>>();
  for (const wf of readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))) {
    const doc = wfYaml(wf);
    for (const job of Object.values(doc.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        if (!step.run) continue;
        for (const spec of stagedHourlySpecs(step.run)) {
          for (const f of files.filter((file) => specMatches(spec, file))) {
            if (!out.has(f)) out.set(f, new Set());
            out.get(f)!.add(wf);
          }
        }
      }
    }
  }
  return out;
}

describe('stagedHourlySpecs (the extractor the one-writer test relies on)', () => {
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
});

describe('one workflow writes each public/_hourly state file (ADR-0004)', () => {
  const writers = writersByFile();

  it('every committed state file has exactly one writing workflow', () => {
    const shared = [...writers].filter(([, wfs]) => wfs.size > 1).map(([f, wfs]) => `${f}: ${[...wfs].join(', ')}`);
    expect(shared).toEqual([]);
  });

  it('each file belongs to the workflow ADR-0004 assigns it to', () => {
    const owner = (f: string) => [...(writers.get(`public/_hourly/${f}`) ?? [])];
    for (const f of ['state.json', 'pending-candidates.json', 'triage-log.json', 'triage-log-2026-W50.json', 'alerts.json', 'gdacs.json', 'freezer-log.json']) {
      expect(owner(f), f).toEqual(['light-scan.yml']);
    }
    for (const f of ['heavy-state.json', 'heavy-triage.json']) expect(owner(f), f).toEqual(['hourly-scan.yml']);
    expect(owner('telegram-sent.json')).toEqual(['telegram-notify.yml']);
    expect(owner('telegram-sent-es.json')).toEqual(['telegram-notify.yml']);
  });

  it('no workflow stages the whole public/_hourly/ directory', () => {
    const broad: string[] = [];
    for (const wf of readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f))) {
      for (const job of Object.values(wfYaml(wf).jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (step.run && stagedHourlySpecs(step.run).some((s) => /^public\/_hourly\/?$/.test(s))) broad.push(`${wf}: ${step.name}`);
        }
      }
    }
    expect(broad).toEqual([]);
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
    const runs = Array.from({ length: MAX_DISPATCHES_PER_24H }, (_, i) => run({ event: 'workflow_dispatch', created_at: ago(HIGH_MIN_INTERVAL_MIN + 10 + i * 100) }));
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(HIGH_MIN_INTERVAL_MIN + 10), runs, now: NOW })).toMatchObject({ dispatch: false, reason: 'daily-cap' });
    // One of them a day old: back under the cap.
    runs[runs.length - 1] = run({ event: 'workflow_dispatch', created_at: ago(24 * 60 + 1) });
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(HIGH_MIN_INTERVAL_MIN + 10), runs, now: NOW })).toMatchObject({ dispatch: true });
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

  it('uses the limits the owner chose (decision HD, 2026-12-09): 60 / 180 min and 10 a day', () => {
    expect(HIGH_MIN_INTERVAL_MIN).toBe(60);
    expect(PENDING_MIN_INTERVAL_MIN).toBe(180);
    expect(MAX_DISPATCHES_PER_24H).toBe(10);
    // A moderate-only queue is triaged at 3 h, no longer held for 5.
    expect(decideDispatch({ waiting: [MODERATE], lastHeavyScan: ago(180), runs: [], now: NOW })).toMatchObject({ dispatch: true, reason: 'pending' });
    // Nine dispatches in a day leave room for a tenth.
    const nine = Array.from({ length: 9 }, (_, i) => run({ event: 'workflow_dispatch', created_at: ago(70 + i * 120) }));
    expect(decideDispatch({ waiting: [HIGH], lastHeavyScan: ago(70), runs: nine, now: NOW })).toMatchObject({ dispatch: true, reason: 'high' });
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

function fixture(opts: { pending: Array<{ url: string; score: number }>; heavy?: { lastHeavyScan?: string; seen?: Array<{ url: string; ts: string }> } }) {
  const dir = mkdtempSync(join(tmpdir(), 'heavy-dispatch-'));
  const pendingPath = join(dir, 'pending-candidates.json');
  const heavyStatePath = join(dir, 'heavy-state.json');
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
        env: { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: 'OUT', ...env },
        now: () => NOW,
        log: (l) => logs.push(l),
        append: (file, text) => { outputs[file] = (outputs[file] ?? '') + text; },
        pendingPath,
        heavyStatePath,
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

  it('ignores queue entries the heavy scan already triaged', async () => {
    const f = fixture({ pending: [{ url: 'https://a', score: 0.9 }], heavy: { lastHeavyScan: ago(120), seen: [{ url: 'https://a', ts: ago(100) }] } });
    expect(await runDispatch(f.deps(() => runsResponse([])))).toBe(0);
    expect(f.calls).toEqual([]);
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

  it('keeps its 15-min fallback schedule, workflow_dispatch and its non-cancelling concurrency group', () => {
    expect((doc.on.schedule as Array<{ cron: string }>).map((s) => s.cron)).toEqual(['7,22,37,52 * * * *']);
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
    expect(input.options).toEqual(['manual', 'high', 'pending']);
    expect(input.default).toBe('manual');
  });

  it('serialises runs and never cancels one', () => {
    expect(doc.concurrency).toEqual({ group: 'hourly-scan', 'cancel-in-progress': false });
  });

  it('runs the guard first, against main, and the scan only when the guard does not skip', () => {
    const guard = doc.jobs.guard;
    expect(guard.permissions).toEqual({ contents: 'read' });
    expect(guard.outputs?.skip).toBe('${{ steps.check.outputs.skip }}');
    expect(guard.steps?.[0]).toMatchObject({ uses: 'actions/checkout@v5', with: { ref: 'main' } });
    const check = guard.steps?.find((s) => s.id === 'check');
    expect(check?.run).toBe('npx tsx scripts/ci/heavy-dispatch.ts guard');
    expect(check?.env).toEqual({ EVENT_NAME: '${{ github.event_name }}', DISPATCH_REASON: '${{ inputs.reason }}' });

    expect(doc.jobs.scan.needs).toBe('guard');
    expect(doc.jobs.scan.if).toBe("needs.guard.outputs.skip != 'true'");
    // A run that queued behind another must read that run's state.
    expect(doc.jobs.scan.steps?.[0]).toMatchObject({ uses: 'actions/checkout@v5', with: { ref: 'main' } });
    expect(doc.jobs['notify-failure'].needs).toContain('guard');
  });

  it('the light scan is the only automatic dispatcher of the heavy scan', () => {
    // Not the Worker (its allowlist), and no other workflow or script.
    expect(DISPATCH_RULES.map((r) => r.workflow)).not.toContain(HEAVY_WORKFLOW);
    const dispatchers = readdirSync(WF_DIR).filter((wf) => /gh workflow run hourly-scan|heavy-dispatch\.ts dispatch/.test(wfText(wf)));
    expect(dispatchers).toEqual(['light-scan.yml']);
  });
});
