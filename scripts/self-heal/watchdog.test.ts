import { describe, it, expect } from 'vitest';
import {
  MAX_ACTIONS_PER_DAY,
  MAX_REPAIRS_PER_DAY,
  WATCHED,
  composeAlert,
  decide,
  emptyState,
  evaluateDeployLag,
  evaluateOutputs,
  evaluateWorkflow,
  parseState,
  stateFingerprint,
  summaryTable,
  type CommitInfo,
  type FailureInfo,
  type RunInfo,
  type SelfHealState,
  type TriageItem,
  type WatchInputs,
  type WatchedWorkflow,
} from './watchdog';

const NOW = '2026-12-15T20:02:00Z';
const H = 3_600_000;
const ago = (h: number, from = NOW) => new Date(Date.parse(from) - h * H).toISOString();

let nextId = 1000;
function run(workflow: string, hoursAgo: number, conclusion: string | null, extra: Partial<RunInfo> = {}, from = NOW): RunInfo {
  const created = ago(hoursAgo + 0.2, from);
  return { id: nextId++, workflow, event: 'schedule', status: conclusion ? 'completed' : 'in_progress', conclusion, createdAt: created, updatedAt: ago(hoursAgo, from), runAttempt: 1, ...extra };
}

const OUTAGE_ERR = "state-branch: failed to push state/hourly-scan after 5 attempts: git push rejected (network or auth): fatal: could not read Password for 'https://x-access-token@github.com': No such device or address";
function failure(r: RunInfo, over: Partial<FailureInfo> = {}): FailureInfo {
  return { runId: r.id, at: r.updatedAt, job: 'scan', step: 'Commit state', error: OUTAGE_ERR, signature: `${r.workflow}|scan|Commit state|outage`, transient: false, doNotRerun: false, ...over };
}

/** Every watched workflow green and on schedule, plus fresh outputs. */
function healthy(now = NOW): WatchInputs {
  const runs: Record<string, RunInfo[]> = {};
  for (const w of WATCHED) runs[w.file] = [run(w.file, Math.min(0.5, w.cadenceH / 2), 'success', {}, now), run(w.file, w.cadenceH, 'success', {}, now)];
  const commits: CommitInfo[] = [
    { at: ago(1, now), subject: 'chore(hourly): update gaza-war 2026-12-15T19:00:00Z' },
    { at: ago(10, now), subject: 'chore(video): brief 2026-12-15 post record + daily log' },
  ];
  // The nightly committed after each of its two green runs.
  const nightly = runs['update-data.yml'];
  for (const r of nightly) commits.push({ at: new Date(Date.parse(r.updatedAt) - 60_000).toISOString(), subject: 'chore(data): nightly AI update' });
  const triage: TriageItem[] = [
    { at: ago(8, now), url: 'https://x/1', scan: 'light', decision: 'update', confidence: 0.9 },
    { at: ago(7, now), url: 'https://x/1', scan: 'heavy', decision: 'update', confidence: 0 },
  ];
  const lastDeploy = runs['deploy.yml'][0];
  // The metrics job measured the homepage photos this morning: 1 broken of 136.
  const images: WatchInputs['images'] = {
    version: 1,
    updatedAt: ago(6, now),
    site: 'https://watchboard.dev/',
    latest: { date: ago(6, now).slice(0, 10), total: 136, ok: 135, small: 0, logo: 0, broken: 1, unknown: 0, failingShare: 0.007, failing: [], smallPhotos: [] },
    series: [],
  };
  return { now, runs, failures: {}, commits, lastDataCommitAt: ago(0.1, lastDeploy.createdAt), triage, images, visits: { updatedAt: ago(6, now), days: [{ date: ago(24, now).slice(0, 10), visits: 40 }] } };
}

describe('a healthy day', () => {
  it('does nothing and says nothing', () => {
    const p = decide(healthy(), emptyState());
    expect(p.health.filter((h) => h.state !== 'ok').map((h) => `${h.file} ${h.state} ${h.detail}`)).toEqual([]);
    expect(p.outputs.filter((o) => o.status !== 'ok').map((o) => `${o.id} ${o.status} ${o.detail}`)).toEqual([]);
    expect(p.actions).toEqual([]);
    expect(composeAlert(p)).toBeNull();
    expect(p.digest).toBeNull();
  });

  it('writes no state when nothing changed (no hourly commit of a timestamp)', () => {
    const first = decide(healthy(), emptyState());
    const second = decide({ ...healthy(), now: ago(-1) }, first.state);
    expect(stateFingerprint(second.state)).toBe(stateFingerprint({ ...first.state, lastDigestDate: second.state.lastDigestDate }));
  });
});

/** The heavy-scan outage of 2026-12-15: failures at 18:00, 18:44 and 20:00 UTC. */
function outage(failedHoursAgo: number[], now = NOW): WatchInputs {
  const i = healthy(now);
  const failed = failedHoursAgo.map((h) => run('hourly-scan.yml', h, 'failure', { event: 'workflow_dispatch' }, now));
  i.runs['hourly-scan.yml'] = [...failed, run('hourly-scan.yml', 5.5, 'success', {}, now)];
  i.failures = Object.fromEntries(failed.map((r) => [String(r.id), failure(r)]));
  return i;
}

describe('the heavy-scan outage (2026-12-15 → 12-18)', () => {
  it('two identical failures: announced once as a new problem, no repair yet', () => {
    const p = decide(outage([1.3, 2]), emptyState());
    const h = p.health.find((x) => x.file === 'hourly-scan.yml')!;
    expect(h.state).toBe('failing');
    expect(h.consecutiveFailures).toBe(2);
    expect(p.actions).toEqual([]);
    expect(composeAlert(p)).toMatch(/❌ heavy scan \(hourly-scan\.yml\) failing: 2 failed runs in a row at "Commit state": state-branch: failed to push/);
    // The next tick with the same picture says nothing new.
    expect(composeAlert(decide(outage([1.3, 2]), p.state))).toBeNull();
  });

  it('the third identical failure, two hours after the first, starts ONE repair session', () => {
    const p = decide(outage([0.03, 1.3, 2]), emptyState());
    const repair = p.actions.filter((a) => a.kind === 'repair');
    expect(repair).toHaveLength(1);
    expect(repair[0]).toMatchObject({ workflow: 'hourly-scan.yml', signature: 'hourly-scan.yml|scan|Commit state|outage' });
    expect(repair[0].runIds).toHaveLength(3);
    expect(composeAlert(p)).toMatch(/🛠 repair session for hourly-scan\.yml: 3 failed runs in a row/);
    // A fourth failure of the same signature gets no second session (cooldown).
    const again = decide(outage([0.01, 0.5, 1.3, 2]), p.state);
    expect(again.actions.filter((a) => a.kind === 'repair')).toEqual([]);
  });

  it('three failures inside half an hour are a blip, not a repair (light scan 2026-12-15 05:36-05:58)', () => {
    const p = decide(outage([0.05, 0.2, 0.4]), emptyState());
    expect(p.actions.filter((a) => a.kind === 'repair')).toEqual([]);
  });

  it('never re-runs an auth failure, and never dispatches the heavy scan', () => {
    const p = decide(outage([0.03, 1.3, 2]), emptyState());
    expect(p.actions.filter((a) => a.kind !== 'repair')).toEqual([]);
  });

  it('a different error in between breaks the streak', () => {
    const i = outage([0.03, 1.3, 2]);
    const middle = i.runs['hourly-scan.yml'][1];
    i.failures[String(middle.id)] = failure(middle, { signature: 'hourly-scan.yml|scan|AI triage|turns' });
    expect(decide(i, emptyState()).actions.filter((a) => a.kind === 'repair')).toEqual([]);
  });

  it('holds the repair sessions to the daily cap', () => {
    let state = emptyState();
    for (let k = 0; k < MAX_REPAIRS_PER_DAY; k++) {
      const i = outage([0.03, 1.3, 2]);
      for (const f of Object.values(i.failures)) f.signature = `sig-${k}`;
      state = decide(i, state).state;
    }
    const i = outage([0.03, 1.3, 2]);
    for (const f of Object.values(i.failures)) f.signature = 'sig-new';
    const p = decide(i, state);
    expect(p.actions.filter((a) => a.kind === 'repair')).toEqual([]);
    expect(p.gaveUp.join('\n')).toMatch(/repair cap of 2 sessions a day reached/);
    // Reported once, not every hour.
    expect(decide(i, p.state).gaveUp).toEqual([]);
  });
});

describe('re-runs', () => {
  function transientDeploy(over: Partial<FailureInfo> = {}, wf = 'deploy.yml') {
    const i = healthy();
    const r = run(wf, 0.2, 'failure');
    i.runs[wf] = [r, ...i.runs[wf]];
    i.failures[String(r.id)] = failure(r, { job: 'build', step: 'Upload artifact', error: 'Failed to FinalizeArtifact', signature: `${wf}|build|Upload artifact|x`, transient: true, ...over });
    return { i, r };
  }

  it('re-runs the failed jobs of a transient failure once', () => {
    const { i, r } = transientDeploy();
    const p = decide(i, emptyState());
    expect(p.actions).toMatchObject([{ kind: 'rerun', workflow: 'deploy.yml', runId: r.id }]);
    expect(decide(i, p.state).actions).toEqual([]);
  });

  it('reports once that the re-run did not help, and does not try again', () => {
    const { i, r } = transientDeploy();
    const first = decide(i, emptyState());
    r.runAttempt = 2;
    const second = decide(i, first.state);
    expect(second.actions).toEqual([]);
    expect(second.gaveUp.join()).toMatch(/did not help/);
    expect(decide(i, second.state).gaveUp).toEqual([]);
  });

  it('never re-runs a step that says DO NOT RE-RUN, a workflow that posts in public, or a superseded run', () => {
    expect(decide(transientDeploy({ doNotRerun: true }).i, emptyState()).actions).toEqual([]);
    expect(decide(transientDeploy({}, 'video-formats.yml').i, emptyState()).actions).toEqual([]);
    const { i } = transientDeploy();
    i.runs['deploy.yml'].unshift(run('deploy.yml', 0.1, null));
    expect(decide(i, emptyState()).actions).toEqual([]);
  });

  it('does not re-run a failure older than six hours', () => {
    const { i, r } = transientDeploy();
    r.updatedAt = ago(7);
    expect(decide(i, emptyState()).actions).toEqual([]);
  });
});

describe('stopped schedules', () => {
  it('dispatches an allow-listed workflow once per outage, and only alerts for the rest', () => {
    const i = healthy();
    i.runs['metrics-daily.yml'] = [run('metrics-daily.yml', 50, 'success')];
    i.runs['daily-video.yml'] = [run('daily-video.yml', 50, 'success')];
    i.runs['hourly-scan.yml'] = [run('hourly-scan.yml', 13, 'success')];
    const p = decide(i, emptyState());
    expect(p.actions.map((a) => `${a.kind} ${a.workflow}`)).toEqual(['dispatch metrics-daily.yml']);
    const alert = composeAlert(p)!;
    expect(alert).toMatch(/daily video \(daily-video\.yml\) stopped: no run for 2\.\d d/);
    expect(alert).toMatch(/heavy scan \(hourly-scan\.yml\) stopped/);
    expect(decide({ ...i, now: ago(-1) }, p.state).actions).toEqual([]);
  });

  it('does not call a workflow with no run at all stopped (a new workflow)', () => {
    const i = healthy();
    i.runs['kpi-refresh.yml'] = [];
    expect(decide(i, emptyState()).health.find((h) => h.file === 'kpi-refresh.yml')!.state).toBe('unknown');
  });

  it(`stops at ${MAX_ACTIONS_PER_DAY} automatic actions a day and says so once`, () => {
    const many: WatchedWorkflow[] = Array.from({ length: 8 }, (_, k) => ({ file: `w${k}.yml`, label: `w${k}`, cadenceH: 1, failingAfter: 1, dispatch: true, rerun: true }));
    const i = healthy();
    for (const w of many) i.runs[w.file] = [run(w.file, 5, 'success')];
    const p = decide(i, emptyState(), many);
    expect(p.actions).toHaveLength(MAX_ACTIONS_PER_DAY);
    expect(p.gaveUp.filter((g) => /daily cap/.test(g))).toHaveLength(2);
    expect(decide({ ...i, now: ago(-0.5) }, p.state, many).gaveUp).toEqual([]);
  });
});

describe('output checks', () => {
  it('deploy-lag is the delivery canary rule, and dispatches deploy once', () => {
    expect(evaluateDeployLag(ago(4), ago(20), NOW).status).toBe('fail');
    expect(evaluateDeployLag(ago(1), ago(20), NOW).status).toBe('ok');
    expect(evaluateDeployLag(ago(4), ago(3), NOW).status).toBe('ok');
    expect(evaluateDeployLag(null, ago(3), NOW).status).toBe('unknown');
    const i = healthy();
    i.lastDataCommitAt = ago(0.1);
    i.runs['deploy.yml'] = [run('deploy.yml', 20, 'success')];
    // 0.1 h old: inside the grace.
    expect(decide(i, emptyState()).actions).toEqual([]);
    i.lastDataCommitAt = ago(4);
    const p = decide(i, emptyState());
    expect(p.actions).toMatchObject([{ kind: 'dispatch', workflow: 'deploy.yml', key: 'out:deploy-lag' }]);
    expect(decide({ ...i, now: ago(-1) }, p.state).actions).toEqual([]);
    // Not while a deploy is already running.
    i.runs['deploy.yml'].unshift(run('deploy.yml', 0.1, null));
    expect(decide(i, emptyState()).actions).toEqual([]);
  });

  it('heavy-queue: a ≥ 0.85 candidate untriaged for over 6 h', () => {
    const i = healthy();
    i.triage = [{ at: ago(7), url: 'https://x/2', scan: 'light', decision: 'defer', confidence: 0.9 }];
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')).toMatchObject({ status: 'fail', remedy: 'alert' });
    i.triage.push({ at: ago(6.5), url: 'https://x/2', scan: 'heavy', decision: 'discard', confidence: 0 });
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')!.status).toBe('ok');
    // The queue keeps a strong candidate until decided, so a 30 h wait still alerts; 80 h is history.
    i.triage = [{ at: ago(30), url: 'https://x/3', scan: 'light', decision: 'defer', confidence: 0.9 }];
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')!.status).toBe('fail');
    i.triage = [{ at: ago(80), url: 'https://x/3', scan: 'light', decision: 'defer', confidence: 0.9 }];
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')!.status).toBe('ok');
    i.triage = null;
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')!.status).toBe('unknown');
  });

  it('heavy-queue: a decision taken before the light scan queued the URL counts, as it does for the queue', () => {
    // 2026-12-21: the heavy scan polled the Polish warehouse arrests itself and
    // decided at 20:09; the light scan queued the same URL at 20:16.
    const i = healthy();
    const url = 'https://news.google.com/rss/articles/CBMitgFBVV95cUxQ?oc=5';
    i.triage = [
      { at: ago(23.9), url, scan: 'heavy', decision: 'discard', confidence: 0 },
      { at: ago(23.8), url, scan: 'light', decision: 'update', confidence: 0.95 },
    ];
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')!.status).toBe('ok');
    // One nobody decided still alerts, whatever else was decided.
    i.triage.push({ at: ago(23.8), url: 'https://x/undecided', scan: 'light', decision: 'update', confidence: 0.95 });
    expect(evaluateOutputs(i).find((o) => o.id === 'heavy-queue')).toMatchObject({ status: 'fail', detail: expect.stringContaining('1 candidate ') });
  });

  it('visits: alerts when the history stops growing, and never dispatches', () => {
    const i = healthy();
    expect(evaluateOutputs(i).find((o) => o.id === 'visits')).toMatchObject({ status: 'ok', remedy: 'alert' });
    i.visits = { updatedAt: ago(6), days: [{ date: ago(96).slice(0, 10), visits: 40 }] };
    const p = decide(i, emptyState());
    expect(p.newProblems.map((x) => x.key)).toContain('out:visits');
    expect(p.actions.filter((a) => a.key === 'out:visits')).toEqual([]);
  });

  it('images: alerts when more than 10 % of the homepage photos are broken or logos', () => {
    const i = healthy();
    const file = (broken: number, logo: number, total: number) => ({
      version: 1 as const,
      updatedAt: ago(5),
      site: 'https://watchboard.dev/',
      latest: { date: ago(5).slice(0, 10), total, ok: total - broken - logo, small: 0, logo, broken, unknown: 0, failingShare: (broken + logo) / total, failing: [], smallPhotos: [] },
      series: [],
    });
    i.images = null;
    expect(evaluateOutputs(i).find((o) => o.id === 'images')!.status).toBe('unknown');
    i.images = file(1, 2, 136);
    expect(evaluateOutputs(i).find((o) => o.id === 'images')).toMatchObject({ status: 'ok', producer: 'metrics-daily.yml', remedy: 'alert' });
    i.images = file(5, 20, 136);
    expect(evaluateOutputs(i).find((o) => o.id === 'images')).toMatchObject({ status: 'fail', remedy: 'alert' });
    const p = decide(i, emptyState());
    expect(p.newProblems.map((x) => x.key)).toContain('out:images');
    // An alert, never a dispatch of the metrics job.
    expect(p.actions.filter((a) => a.key === 'out:images')).toEqual([]);
  });

  it('hourly-commits: no chore(hourly) commit in 24 h while candidates were queued', () => {
    const i = healthy();
    i.commits = i.commits!.filter((c) => !/hourly/.test(c.subject));
    expect(evaluateOutputs(i).find((o) => o.id === 'hourly-commits')!.status).toBe('fail');
    i.triage = [];
    expect(evaluateOutputs(i).find((o) => o.id === 'hourly-commits')!.status).toBe('ok');
  });

  it('nightly-output: two green nightly runs in a row without a data commit', () => {
    const i = healthy();
    i.commits = i.commits!.filter((c) => !/nightly/.test(c.subject));
    expect(evaluateOutputs(i).find((o) => o.id === 'nightly-output')).toMatchObject({ status: 'fail', remedy: 'dispatch' });
  });

  it('videos: no video post record for two days', () => {
    const i = healthy();
    i.commits = i.commits!.map((c) => (/video/.test(c.subject) ? { ...c, at: ago(49) } : c));
    expect(evaluateOutputs(i).find((o) => o.id === 'videos')).toMatchObject({ status: 'fail', remedy: 'alert' });
  });
});

describe('digest', () => {
  it('goes out once a day after 07:00 UTC, only when something was wrong or done', () => {
    const morning = '2026-12-16T07:47:00Z';
    expect(decide(healthy(morning), emptyState()).digest).toBeNull();
    const first = decide(outage([1.3, 2]), emptyState());
    expect(first.digest).toMatch(/^📋 Watchboard self-heal — last 24 h\nStill wrong \(1\):\n• heavy scan/);
    expect(decide(outage([1.3, 2], '2026-12-15T21:47:00Z'), first.state).digest).toBeNull();
  });

  it('lists what is still wrong, what recovered and what was done', () => {
    const p = decide(outage([1.3, 2], '2026-12-16T03:00:00Z'), emptyState());
    expect(p.digest).toBeNull(); // before 07:00
    const later = decide(healthy('2026-12-16T07:47:00Z'), p.state);
    expect(later.digest).toMatch(/Recovered \(1\):\n• heavy scan \(hourly-scan\.yml\) failing — after/);
    expect(decide(healthy('2026-12-16T08:47:00Z'), later.state).digest).toBeNull();
  });
});

describe('state and summary', () => {
  it('reads a missing or partial state file as empty', () => {
    expect(parseState(undefined)).toEqual(emptyState());
    expect(parseState({ actions: [{ at: NOW, kind: 'rerun', workflow: 'x', key: 'k', reason: 'r' }] }).actions).toHaveLength(1);
  });

  it('prunes actions after 14 days and cached failures after 8', () => {
    const old: SelfHealState = { ...emptyState(), actions: [{ at: ago(15 * 24), kind: 'dispatch', workflow: 'x', key: 'k', reason: 'r' }], failures: { 1: failure(run('x', 9 * 24, 'failure')) } };
    const p = decide(healthy(), old);
    expect(p.state.actions).toEqual([]);
    expect(p.state.failures).toEqual({});
  });

  it('summarises every watched workflow and output in the step summary', () => {
    const md = summaryTable(decide(outage([0.03, 1.3, 2]), emptyState()));
    for (const w of WATCHED) expect(md).toContain(`| ${w.file} |`);
    expect(md).toMatch(/\| hourly-scan\.yml \| ❌ failing \|.*\| 3 \| repair \|/);
    expect(md).toContain('| deploy-lag |');
  });
});

describe('evaluateWorkflow', () => {
  const w: WatchedWorkflow = { file: 'x.yml', label: 'x', cadenceH: 24, failingAfter: 1, dispatch: false, rerun: false };
  it('ignores cancelled and skipped runs when counting failures, but counts them as runs for the schedule', () => {
    const runs = [run('x.yml', 1, 'skipped'), run('x.yml', 2, 'cancelled'), run('x.yml', 3, 'success')];
    expect(evaluateWorkflow(w, runs, {}, NOW)).toMatchObject({ state: 'ok', consecutiveFailures: 0 });
  });
  it('is unknown when the runs could not be read', () => {
    expect(evaluateWorkflow(w, undefined, {}, NOW).state).toBe('unknown');
  });
});
