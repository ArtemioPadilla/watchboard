#!/usr/bin/env tsx
/**
 * watchdog.ts — notice a broken pipeline within hours, repair what is safe to
 * repair, and propose a fix for the rest (self-heal.yml).
 *
 * Why: from 2026-12-15 18:00 to 2026-12-18 02:45 every heavy scan failed at
 * "Commit state" with the same error (claude-code-action had revoked the git
 * token, #646). notify-failure alerted the ops chat on every one of the 32
 * runs; nothing read them as one outage, and no breaking update reached any
 * tracker for 2.5 days. The same week the video post record was lost (#643)
 * and a nightly session was failed for overrunning --max-turns (#642). Every
 * signal existed; nothing joined them up or acted.
 *
 * Three layers, all decided here as pure functions of what the GitHub API and
 * the repo say (scripts/self-heal/github.ts gathers it):
 *
 *   1. Health per critical workflow (WATCHED): last run, last success,
 *      consecutive failures, and whether its schedule stopped (no run at all
 *      for twice its cadence). Plus output checks (OUTPUT_CHECKS) for the
 *      "green but produced nothing" shape that job alarms miss.
 *   2. Bounded remedies: one `rerun-failed-jobs` per run on a transient
 *      failure (never a workflow that posts in public, never a step that says
 *      DO NOT RE-RUN), one dispatch of an allow-listed idempotent workflow
 *      whose schedule stopped or whose output stalled. At most
 *      MAX_ACTIONS_PER_DAY in a rolling 24 h.
 *   3. A repair session when the same workflow failed the same way
 *      REPAIR_AFTER times in a row: one Claude session that writes a minimal
 *      fix to a branch and a PR (never merged automatically), or an issue
 *      with its diagnosis. At most MAX_REPAIRS_PER_DAY, once per signature per
 *      REPAIR_COOLDOWN_DAYS.
 *
 * Everything it does or gives up on goes to the private ops chat; problems
 * are announced once when they appear and then only in the daily digest.
 * State: public/_metrics/self-heal.json (one writer: self-heal.yml).
 *
 * CLI:
 *   watchdog.ts run [--dry-run] [--state <file>]   live tick (self-heal.yml)
 *   watchdog.ts replay --from <iso> --to <iso> [--cache <dir>] [--minute 47]
 *       replays the real history tick by tick, acting on nothing, and prints
 *       what it would have done and when.
 */
import { evaluateImages, type ImagesFile } from '../metrics/images-health';
import { evaluateVisits, type VisitsHealthInput } from '../metrics/traffic-history-health';
import { urlKey } from '../hourly-types';
import { createHash } from 'node:crypto';

// ── What is watched ─────────────────────────────────────────────────────

export interface WatchedWorkflow {
  file: string;
  label: string;
  /** Longest normal gap between two runs, in hours (what GitHub really does, not the cron). */
  cadenceH: number;
  /** Consecutive failed runs that make it "failing". 1 for daily workflows. */
  failingAfter: number;
  /** May be dispatched when its schedule stops or its output stalls: idempotent, safe under a bot actor. */
  dispatch: boolean;
  /** May get one rerun-failed-jobs on a transient failure. */
  rerun: boolean;
  /** Why not, when dispatch or rerun is false (shown in the summary). */
  note?: string;
}

/**
 * The critical workflows. Dispatch and rerun are opt-in, per workflow:
 *   - never for a workflow that posts in public (daily-video, video-formats,
 *     telegram-notify, post-social-queue): a second run can post twice;
 *   - never dispatch the heavy scan: the light scan is its only automatic
 *     dispatcher (ADR-0004, #547; tests/ci/scan-pipeline.test.ts);
 *   - never dispatch a workflow whose claude-code-action steps lack
 *     `allowed_bots`: under a bot actor the action refuses. Every agent step
 *     has it since security audit round 2 (N2); translate-data and
 *     credential-canary stay undispatched for their own reasons (a second
 *     translation run spends quota on the same strings; the canary's
 *     schedule is its point).
 */
export const WATCHED: readonly WatchedWorkflow[] = [
  { file: 'light-scan.yml', label: 'light scan', cadenceH: 1, failingAfter: 3, dispatch: true, rerun: true },
  { file: 'hourly-scan.yml', label: 'heavy scan', cadenceH: 6, failingAfter: 2, dispatch: false, rerun: true, note: 'dispatched only by the light scan (ADR-0004)' },
  { file: 'update-data.yml', label: 'nightly update', cadenceH: 24, failingAfter: 1, dispatch: true, rerun: true },
  { file: 'deploy.yml', label: 'deploy', cadenceH: 24, failingAfter: 1, dispatch: true, rerun: true },
  { file: 'kpi-refresh.yml', label: 'KPI refresh', cadenceH: 24, failingAfter: 1, dispatch: true, rerun: true },
  { file: 'translate-data.yml', label: 'translations', cadenceH: 72, failingAfter: 1, dispatch: false, rerun: true, note: 'a second run spends Claude quota on the same strings' },
  { file: 'video-formats.yml', label: 'video formats', cadenceH: 24, failingAfter: 1, dispatch: false, rerun: false, note: 'posts in public' },
  { file: 'daily-video.yml', label: 'daily video', cadenceH: 24, failingAfter: 1, dispatch: false, rerun: false, note: 'posts in public' },
  { file: 'telegram-notify.yml', label: 'Telegram updates', cadenceH: 12, failingAfter: 1, dispatch: false, rerun: false, note: 'posts in public' },
  // Hourly 07-23 UTC: the night gap is 8 h by design.
  { file: 'post-social-queue.yml', label: 'social posting', cadenceH: 8, failingAfter: 1, dispatch: false, rerun: false, note: 'posts in public' },
  // Dispatching it again is safe: a day that already has its edition is skipped.
  { file: 'edition.yml', label: 'daily edition', cadenceH: 24, failingAfter: 1, dispatch: true, rerun: true },
  { file: 'metrics-daily.yml', label: 'daily metrics', cadenceH: 24, failingAfter: 1, dispatch: true, rerun: true },
  { file: 'credential-canary.yml', label: 'credential canary', cadenceH: 3, failingAfter: 1, dispatch: false, rerun: false, note: 'its schedule is the check' },
];

export const MAX_ACTIONS_PER_DAY = 6;
export const MAX_REPAIRS_PER_DAY = 2;
export const REPAIR_AFTER = 3;
export const REPAIR_COOLDOWN_DAYS = 7;
/**
 * The identical failures must also span this long (oldest one's end → now):
 * three light-scan failures in 21 minutes on 2026-12-15 were a blip that
 * fixed itself, not something to spend a Claude session on.
 */
export const REPAIR_MIN_SPAN_H = 1.5;
/** A failed run older than this is history, not something to re-run. */
export const RERUN_MAX_AGE_H = 6;
/** Deploy lag allowed before the output check fails (as delivery-canary's deploy check). */
export const DEPLOY_GRACE_MIN = 180;
/** A ≥ 0.85 candidate the heavy scan has not triaged after this many hours. */
export const HEAVY_QUEUE_MAX_AGE_H = 6;
/**
 * …and younger than this. The light scan keeps a ≥ 0.85 candidate queued
 * until a heavy triage decides it (hourly-types.ts splitPending), so one can
 * wait longer than a day; the triage log the check reads keeps two weeks.
 */
export const HEAVY_QUEUE_LOOKBACK_H = 72;
/** How much of the triage log the check reads: that window, plus the days before it for decisions taken earlier. */
export const TRIAGE_READ_H = HEAVY_QUEUE_LOOKBACK_H + 72;
export const HIGH_SCORE = 0.85;
/** The daily digest goes out at the first tick of the UTC day at or after this hour. */
export const DIGEST_HOUR_UTC = 7;

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const IGNORED = new Set(['cancelled', 'skipped', 'neutral', 'stale', 'action_required']);

// ── Inputs ──────────────────────────────────────────────────────────────

export interface RunInfo {
  id: number;
  workflow: string;
  event: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  runAttempt: number;
}

export interface FailureInfo {
  runId: number;
  /** When the run ended (for pruning the cache). */
  at: string;
  job: string;
  step: string;
  /** The first error line, as printed. */
  error: string;
  /** workflow|job|step|normalised error. */
  signature: string;
  transient: boolean;
  doNotRerun: boolean;
}

export interface CommitInfo { at: string; subject: string }

export interface TriageItem {
  at: string;
  url: string;
  scan: 'light' | 'heavy';
  decision: string;
  confidence: number;
}

export interface WatchInputs {
  now: string;
  /** Runs on main per workflow file, newest first. A missing key = the API could not be read. */
  runs: Record<string, RunInfo[]>;
  /** Failure analysis by run id. */
  failures: Record<string, FailureInfo>;
  /** Commits on main of the last 72 h, any order. null = unreadable. */
  commits: CommitInfo[] | null;
  /** Newest commit on main that touched trackers/. */
  lastDataCommitAt: string | null;
  /** The light scan's triage log (light and heavy decisions), null = unreadable. */
  triage: TriageItem[] | null;
  /** public/_metrics/images.json (homepage photo health, metrics-daily.yml); null/absent = unreadable. */
  images?: ImagesFile | null;
  /** public/_metrics/traffic-history.json (visits per day, metrics-daily.yml); null/absent = unreadable. */
  visits?: VisitsHealthInput | null;
}

// ── State ───────────────────────────────────────────────────────────────

export type ActionKind = 'rerun' | 'dispatch' | 'repair';

export interface ActionRecord {
  at: string;
  kind: ActionKind;
  workflow: string;
  /** What it answers: `run:<id>`, `stopped:<file>`, `out:<check>` or `sig:<hash>`. */
  key: string;
  reason: string;
  runId?: number;
  signature?: string;
  /** 'ok', or the error the API returned. */
  outcome?: string;
  /** Set once a re-run that did not help has been reported. */
  reportedFailedAgain?: boolean;
}

export interface Problem { since: string; detail: string }

export interface SelfHealState {
  version: 1;
  updatedAt?: string;
  actions: ActionRecord[];
  problems: Record<string, Problem>;
  resolved: { key: string; since: string; at: string; detail: string }[];
  /** Failure analyses by run id, so a log is downloaded once. */
  failures: Record<string, FailureInfo>;
  /** Give-up messages already sent (key → when), so a cap is reported once a day, not every hour. */
  gaveUp: Record<string, string>;
  lastDigestDate?: string;
}

export const emptyState = (): SelfHealState => ({ version: 1, actions: [], problems: {}, resolved: [], failures: {}, gaveUp: {} });

export function parseState(raw: unknown): SelfHealState {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<SelfHealState>;
  return {
    version: 1,
    updatedAt: s.updatedAt,
    actions: Array.isArray(s.actions) ? s.actions : [],
    problems: s.problems && typeof s.problems === 'object' ? s.problems : {},
    resolved: Array.isArray(s.resolved) ? s.resolved : [],
    failures: s.failures && typeof s.failures === 'object' ? s.failures : {},
    gaveUp: s.gaveUp && typeof s.gaveUp === 'object' ? s.gaveUp : {},
    lastDigestDate: s.lastDigestDate,
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────

const HOUR = 3_600_000;
const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
const hoursBetween = (from: string, to: string) => (t(to) - t(from)) / HOUR;
export const fmtH = (h: number) => (h < 2 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`);

export const signatureId = (signature: string) => createHash('sha1').update(signature).digest('hex').slice(0, 10);

const isActive = (r: RunInfo) => r.status !== 'completed';
const completedOutcomes = (runs: RunInfo[]) => runs.filter((r) => r.status === 'completed' && r.conclusion && !IGNORED.has(r.conclusion));

// ── 1. Health ───────────────────────────────────────────────────────────

export type HealthState = 'ok' | 'warn' | 'failing' | 'stopped' | 'unknown';

export interface WorkflowHealth {
  file: string;
  label: string;
  state: HealthState;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  /** How many of the newest consecutive failures share the newest one's signature. */
  sameSignature: number;
  latestFailure?: FailureInfo;
  /** The failed runs of the streak, newest first (for the repair session). */
  failedRunIds: number[];
  /** When the oldest run of the same-signature streak ended. */
  sameSignatureSince?: string;
  active: boolean;
  detail: string;
}

export function evaluateWorkflow(w: WatchedWorkflow, runs: RunInfo[] | undefined, failures: Record<string, FailureInfo>, now: string): WorkflowHealth {
  const base = { file: w.file, label: w.label };
  if (!runs) {
    return { ...base, state: 'unknown', lastRunAt: null, lastSuccessAt: null, consecutiveFailures: 0, sameSignature: 0, failedRunIds: [], active: false, detail: 'runs could not be read' };
  }
  if (runs.length === 0) {
    // Never ran on main (a new workflow) or not within the runs read: nothing to judge, nothing to dispatch.
    return { ...base, state: 'unknown', lastRunAt: null, lastSuccessAt: null, consecutiveFailures: 0, sameSignature: 0, failedRunIds: [], active: false, detail: 'no run on main in the runs read' };
  }
  const lastRunAt = runs[0]?.createdAt ?? null;
  const done = completedOutcomes(runs);
  const lastSuccess = done.find((r) => r.conclusion === 'success');
  const streak: RunInfo[] = [];
  for (const r of done) {
    if (!FAILED.has(r.conclusion as string)) break;
    streak.push(r);
  }
  const latestFailure = streak[0] ? failures[String(streak[0].id)] : undefined;
  let sameSignature = 0;
  let sameSignatureSince: string | undefined;
  if (latestFailure) {
    for (const r of streak) {
      if (failures[String(r.id)]?.signature !== latestFailure.signature) break;
      sameSignature++;
      sameSignatureSince = r.updatedAt;
    }
  }
  const sinceRun = lastRunAt ? hoursBetween(lastRunAt, now) : Infinity;
  const active = runs.some(isActive);
  const where = latestFailure ? ` at "${latestFailure.step}": ${latestFailure.error.slice(0, 160)}` : '';
  let state: HealthState = 'ok';
  let detail = lastSuccess ? `last success ${fmtH(hoursBetween(lastSuccess.updatedAt, now))} ago` : 'no success in the window';
  if (streak.length >= w.failingAfter) {
    state = 'failing';
    detail = `${streak.length} failed run${streak.length === 1 ? '' : 's'} in a row${where}`;
  } else if (!active && sinceRun > 2 * w.cadenceH) {
    state = 'stopped';
    detail = lastRunAt ? `no run for ${fmtH(sinceRun)} (expected every ${fmtH(w.cadenceH)})` : `no run in the window (expected every ${fmtH(w.cadenceH)})`;
  } else if (streak.length > 0) {
    state = 'warn';
    detail = `${streak.length} failed run${streak.length === 1 ? '' : 's'}${where}`;
  }
  return {
    ...base,
    state,
    lastRunAt,
    lastSuccessAt: lastSuccess?.updatedAt ?? null,
    consecutiveFailures: streak.length,
    sameSignature,
    latestFailure,
    failedRunIds: streak.map((r) => r.id),
    sameSignatureSince,
    active,
    detail,
  };
}

// ── 1b. Output checks: green, but nothing came out ───────────────────────

export type OutputId = 'deploy-lag' | 'heavy-queue' | 'hourly-commits' | 'nightly-output' | 'videos' | 'images' | 'visits';

export interface OutputCheck {
  id: OutputId;
  status: 'ok' | 'fail' | 'unknown';
  detail: string;
  /** The workflow that produces it. */
  producer: string;
  /** dispatch = dispatch the producer once a day; alert = tell a human. */
  remedy: 'dispatch' | 'alert';
}

/**
 * Deploy lag, shared with scripts/metrics/delivery-canary.ts (same rule,
 * same grace): the last successful deploy must have started after the newest
 * commit that touched trackers/, or that commit must be younger than the grace.
 */
export function evaluateDeployLag(lastDataCommitAt: string | null, lastDeployStartedAt: string | null, now: string, graceMin = DEPLOY_GRACE_MIN): { status: 'ok' | 'fail' | 'unknown'; detail: string } {
  if (!lastDataCommitAt || !lastDeployStartedAt || Number.isNaN(t(lastDataCommitAt)) || Number.isNaN(t(lastDeployStartedAt))) {
    return { status: 'unknown', detail: 'last data commit or last successful deploy not readable' };
  }
  const age = hoursBetween(lastDataCommitAt, now);
  if (t(lastDeployStartedAt) >= t(lastDataCommitAt)) return { status: 'ok', detail: `last deploy started after the last data commit (${fmtH(age)} ago)` };
  if (age * 60 <= graceMin) return { status: 'ok', detail: `data commit ${fmtH(age)} old, within the ${graceMin} min grace for its deploy` };
  return { status: 'fail', detail: `data committed ${fmtH(age)} ago is not live: the last successful deploy started ${lastDeployStartedAt}` };
}

export function evaluateOutputs(i: WatchInputs): OutputCheck[] {
  const now = i.now;
  const out: OutputCheck[] = [];

  // deploy-lag: the newest successful deploy run vs the newest data commit.
  const deploys = i.runs['deploy.yml'];
  const lastDeploy = deploys?.find((r) => r.status === 'completed' && r.conclusion === 'success');
  const lag = deploys ? evaluateDeployLag(i.lastDataCommitAt, lastDeploy?.createdAt ?? null, now) : { status: 'unknown' as const, detail: 'deploy runs not readable' };
  out.push({ id: 'deploy-lag', ...lag, producer: 'deploy.yml', remedy: 'dispatch' });

  // heavy-queue: a ≥ 0.85 candidate the light scan queued 6-72 h ago that no heavy triage has decided.
  if (!i.triage) {
    out.push({ id: 'heavy-queue', status: 'unknown', detail: 'triage log not readable', producer: 'hourly-scan.yml', remedy: 'alert' });
  } else {
    // Decided is what the queue calls decided (splitPending): any heavy decision
    // for the URL, also one from before the light scan queued it. The heavy scan
    // polls sources of its own and can get there first: a headline decided at
    // 20:09 and queued at 20:16 held this check red until it aged out, and a
    // problem that is already open alerts nobody about the next one.
    const decided = new Set(i.triage.filter((e) => e.scan === 'heavy').map((e) => urlKey(e.url)));
    const waiting = i.triage.filter((e) => {
      if (e.scan !== 'light' || e.decision === 'discard' || e.confidence < HIGH_SCORE) return false;
      const age = hoursBetween(e.at, now);
      if (age < HEAVY_QUEUE_MAX_AGE_H || age > HEAVY_QUEUE_LOOKBACK_H) return false;
      return !decided.has(urlKey(e.url));
    });
    const oldest = waiting.map((e) => hoursBetween(e.at, now)).sort((a, b) => b - a)[0];
    out.push(waiting.length
      ? { id: 'heavy-queue', status: 'fail', detail: `${waiting.length} candidate${waiting.length === 1 ? '' : 's'} scored ≥ ${HIGH_SCORE} not triaged by the heavy scan (oldest queued ${fmtH(oldest)} ago)`, producer: 'hourly-scan.yml', remedy: 'alert' }
      : { id: 'heavy-queue', status: 'ok', detail: `no ≥ ${HIGH_SCORE} candidate waiting more than ${HEAVY_QUEUE_MAX_AGE_H} h`, producer: 'hourly-scan.yml', remedy: 'alert' });
  }

  // hourly-commits: no chore(hourly) commit in 24 h while the light scan queued candidates.
  if (!i.commits || !i.triage) {
    out.push({ id: 'hourly-commits', status: 'unknown', detail: 'commits or triage log not readable', producer: 'hourly-scan.yml', remedy: 'alert' });
  } else {
    const dayAgo = t(now) - 24 * HOUR;
    const hourly = i.commits.filter((c) => /^chore\(hourly\)/.test(c.subject) && t(c.at) >= dayAgo && t(c.at) <= t(now));
    const queued = i.triage.filter((e) => e.scan === 'light' && e.decision !== 'discard' && t(e.at) >= dayAgo && t(e.at) <= t(now)).length;
    out.push(hourly.length === 0 && queued > 0
      ? { id: 'hourly-commits', status: 'fail', detail: `no breaking update committed in 24 h while the light scan queued ${queued} candidate${queued === 1 ? '' : 's'}`, producer: 'hourly-scan.yml', remedy: 'alert' }
      : { id: 'hourly-commits', status: 'ok', detail: `${hourly.length} breaking update commit${hourly.length === 1 ? '' : 's'} in 24 h, ${queued} queued`, producer: 'hourly-scan.yml', remedy: 'alert' });
  }

  // nightly-output: the two newest successful nightly runs each committed no nightly update.
  const nightly = i.runs['update-data.yml'];
  if (!nightly || !i.commits) {
    out.push({ id: 'nightly-output', status: 'unknown', detail: 'nightly runs or commits not readable', producer: 'update-data.yml', remedy: 'dispatch' });
  } else {
    const green = nightly.filter((r) => r.status === 'completed' && r.conclusion === 'success').slice(0, 2);
    const committed = (r: RunInfo) => i.commits!.some((c) => /^chore\(data\): nightly/.test(c.subject) && t(c.at) >= t(r.createdAt) && t(c.at) <= t(r.updatedAt) + 15 * 60_000);
    const empty = green.filter((r) => !committed(r));
    // Only runs whose commit window is inside the 72 h of commits read.
    const judged = green.every((r) => hoursBetween(r.createdAt, now) < 70);
    out.push(green.length === 2 && judged && empty.length === 2
      ? { id: 'nightly-output', status: 'fail', detail: 'the last two green nightly runs committed no tracker update', producer: 'update-data.yml', remedy: 'dispatch' }
      : { id: 'nightly-output', status: green.length < 2 || !judged ? 'unknown' : 'ok', detail: green.length < 2 || !judged ? 'fewer than two recent green nightly runs to judge' : `${2 - empty.length} of the last two green nightly runs committed data`, producer: 'update-data.yml', remedy: 'dispatch' });
  }

  // videos: no chore(video) commit (post record + daily log) for 48 h.
  if (!i.commits) {
    out.push({ id: 'videos', status: 'unknown', detail: 'commits not readable', producer: 'video-formats.yml', remedy: 'alert' });
  } else {
    const last = i.commits.filter((c) => /^chore\(video\)/.test(c.subject) && t(c.at) <= t(now)).map((c) => c.at).sort().pop();
    const age = last ? hoursBetween(last, now) : Infinity;
    out.push(age > 48
      ? { id: 'videos', status: 'fail', detail: last ? `no video post record for ${fmtH(age)}: both video workflows skipped or lost their record two days running` : 'no video post record in 72 h', producer: 'video-formats.yml', remedy: 'alert' }
      : { id: 'videos', status: 'ok', detail: `last video post record ${fmtH(age)} ago`, producer: 'video-formats.yml', remedy: 'alert' });
  }

  // images: more than IMAGES_FAIL_SHARE_MAX of the homepage photos broken or a logo (scripts/metrics/images-core.ts).
  out.push({ id: 'images', ...evaluateImages(i.images ?? null, now), producer: 'metrics-daily.yml', remedy: 'alert' });
  // visits: the site's visits history stopped growing, or a closed day lost visits.
  out.push({ id: 'visits', ...evaluateVisits(i.visits ?? null, now), producer: 'metrics-daily.yml', remedy: 'alert' });
  return out;
}

// ── 2-3. Decisions ──────────────────────────────────────────────────────

export interface PlannedAction extends ActionRecord {
  /** For a repair: the failed runs, newest first. */
  runIds?: number[];
}

export interface Plan {
  health: WorkflowHealth[];
  outputs: OutputCheck[];
  actions: PlannedAction[];
  /** What it would have done but did not (caps), and remedies that did not help. */
  gaveUp: string[];
  newProblems: { key: string; detail: string }[];
  resolved: { key: string; detail: string }[];
  state: SelfHealState;
  digest: string | null;
}

const within = (iso: string, now: string, hours: number) => hoursBetween(iso, now) <= hours;

/**
 * One tick. Pure: returns what to do and the next state with the planned
 * actions already recorded (the caller fills `outcome`).
 */
export function decide(i: WatchInputs, prev: SelfHealState, watched: readonly WatchedWorkflow[] = WATCHED): Plan {
  const now = i.now;
  const state: SelfHealState = {
    ...prev,
    actions: prev.actions.filter((a) => within(a.at, now, 14 * 24)).map((a) => ({ ...a })),
    problems: { ...prev.problems },
    resolved: prev.resolved.filter((r) => within(r.at, now, 48)),
    failures: Object.fromEntries(Object.entries({ ...prev.failures, ...i.failures }).filter(([, f]) => within(f.at, now, 8 * 24))),
    gaveUp: Object.fromEntries(Object.entries(prev.gaveUp ?? {}).filter(([, at]) => within(at, now, 24))),
  };
  const failures = state.failures;
  const health = watched.map((w) => evaluateWorkflow(w, i.runs[w.file], failures, now));
  const outputs = evaluateOutputs(i);
  const byFile = new Map(watched.map((w) => [w.file, w]));
  const healthOf = new Map(health.map((h) => [h.file, h]));

  const actions: PlannedAction[] = [];
  const gaveUp: string[] = [];
  /** A give-up is reported once per key per 24 h. */
  const giveUp = (key: string, text: string) => {
    if (state.gaveUp[key]) return;
    state.gaveUp[key] = now;
    gaveUp.push(text);
  };
  const usedToday = () => state.actions.filter((a) => a.kind !== 'repair' && within(a.at, now, 24)).length + actions.filter((a) => a.kind !== 'repair').length;
  const plan = (a: Omit<PlannedAction, 'at'>) => {
    if (usedToday() >= MAX_ACTIONS_PER_DAY) {
      giveUp(`cap:${a.key}`, `daily cap of ${MAX_ACTIONS_PER_DAY} automatic actions reached: did not ${a.kind} ${a.workflow} (${a.reason})`);
      return;
    }
    actions.push({ ...a, at: now });
  };
  const done = (pred: (a: ActionRecord) => boolean) => state.actions.some(pred) || actions.some(pred);
  /** When the problem behind `key` started (previous ticks), or now if it is new. */
  const problemSince = (key: string) => prev.problems[key]?.since ?? now;

  // Re-runs: the newest run of the workflow, failed for a transient reason, once.
  for (const w of watched) {
    const runs = i.runs[w.file];
    const newest = runs?.[0];
    if (!newest || newest.status !== 'completed' || !FAILED.has(newest.conclusion ?? '')) continue;
    const f = failures[String(newest.id)];
    const rerunBefore = state.actions.find((a) => a.kind === 'rerun' && a.runId === newest.id);
    if (rerunBefore) {
      if (newest.runAttempt > 1 && !rerunBefore.reportedFailedAgain) {
        rerunBefore.reportedFailedAgain = true;
        gaveUp.push(`re-running ${w.file} run ${newest.id} did not help (${f?.error.slice(0, 120) ?? 'failed again'}) — not retrying`);
      }
      continue;
    }
    if (!w.rerun || !f || !f.transient || f.doNotRerun || newest.runAttempt > 1) continue;
    if (!within(newest.updatedAt, now, RERUN_MAX_AGE_H)) continue;
    plan({ kind: 'rerun', workflow: w.file, key: `run:${newest.id}`, runId: newest.id, reason: `transient failure at "${f.step}": ${f.error.slice(0, 140)}` });
  }

  // Dispatch a workflow whose schedule stopped.
  for (const h of health) {
    const w = byFile.get(h.file)!;
    if (h.state !== 'stopped' || !w.dispatch || h.active) continue;
    // Once per outage: a dispatch since the problem began already had its chance.
    const since = problemSince(`wf:${w.file}`);
    if (done((a) => a.kind === 'dispatch' && a.workflow === w.file && t(a.at) >= t(since))) continue;
    plan({ kind: 'dispatch', workflow: w.file, key: `stopped:${w.file}`, reason: `schedule stopped: ${h.detail}` });
  }

  // Dispatch the producer of a stalled output, once a day.
  for (const o of outputs) {
    if (o.status !== 'fail' || o.remedy !== 'dispatch') continue;
    const w = byFile.get(o.producer);
    if (!w?.dispatch || healthOf.get(o.producer)?.active) continue;
    // Once per stall, and never twice in 6 h for two reasons.
    const since = problemSince(`out:${o.id}`);
    if (done((a) => a.kind === 'dispatch' && a.workflow === o.producer && (a.key === `out:${o.id}` ? t(a.at) >= t(since) : within(a.at, now, 6)))) continue;
    plan({ kind: 'dispatch', workflow: o.producer, key: `out:${o.id}`, reason: o.detail });
  }

  // Repair session: the same failure REPAIR_AFTER times in a row.
  for (const h of health) {
    if (actions.some((a) => a.kind === 'repair')) break;
    if (h.sameSignature < REPAIR_AFTER || !h.latestFailure || !h.sameSignatureSince) continue;
    if (hoursBetween(h.sameSignatureSince, now) < REPAIR_MIN_SPAN_H) continue;
    const sig = h.latestFailure.signature;
    if (state.actions.some((a) => a.kind === 'repair' && a.signature === sig && within(a.at, now, REPAIR_COOLDOWN_DAYS * 24))) continue;
    if (state.actions.filter((a) => a.kind === 'repair' && within(a.at, now, 24)).length >= MAX_REPAIRS_PER_DAY) {
      giveUp(`repaircap:${signatureId(sig)}`, `repair cap of ${MAX_REPAIRS_PER_DAY} sessions a day reached: ${h.file} failed ${h.sameSignature}× the same way and gets no repair session today`);
      continue;
    }
    actions.push({
      at: now,
      kind: 'repair',
      workflow: h.file,
      key: `sig:${signatureId(sig)}`,
      signature: sig,
      runIds: h.failedRunIds.slice(0, h.sameSignature),
      reason: `${h.sameSignature} failed runs in a row at "${h.latestFailure.step}": ${h.latestFailure.error.slice(0, 160)}`,
    });
  }

  // Problems: announced when they appear, then only in the digest.
  const current = new Map<string, string>();
  for (const h of health) if (h.state === 'failing' || h.state === 'stopped') current.set(`wf:${h.file}`, `${h.label} (${h.file}) ${h.state}: ${h.detail}`);
  for (const o of outputs) if (o.status === 'fail') current.set(`out:${o.id}`, `${o.id}: ${o.detail}`);
  const newProblems: { key: string; detail: string }[] = [];
  const resolved: { key: string; detail: string }[] = [];
  for (const [key, detail] of current) {
    if (!state.problems[key]) {
      state.problems[key] = { since: now, detail };
      newProblems.push({ key, detail });
    } else {
      state.problems[key] = { ...state.problems[key], detail };
    }
  }
  for (const [key, p] of Object.entries(state.problems)) {
    if (current.has(key)) continue;
    delete state.problems[key];
    state.resolved.push({ key, since: p.since, at: now, detail: p.detail });
    resolved.push({ key, detail: p.detail });
  }

  state.actions.push(...actions.map(({ runIds: _r, ...a }) => a));
  state.updatedAt = now;

  // Daily digest: only when something was wrong or done in the last 24 h.
  let digest: string | null = null;
  const today = now.slice(0, 10);
  if (state.lastDigestDate !== today && new Date(now).getUTCHours() >= DIGEST_HOUR_UTC) {
    state.lastDigestDate = today;
    digest = composeDigest(state, now);
  }
  return { health, outputs, actions, gaveUp, newProblems, resolved, state, digest };
}

export function composeDigest(state: SelfHealState, now: string): string | null {
  const open = Object.values(state.problems);
  const recovered = state.resolved.filter((r) => within(r.at, now, 24));
  const acted = state.actions.filter((a) => within(a.at, now, 24));
  if (!open.length && !recovered.length && !acted.length) return null;
  const lines = ['📋 Watchboard self-heal — last 24 h'];
  if (open.length) lines.push(`Still wrong (${open.length}):`, ...open.map((p) => `• ${p.detail} — since ${p.since.slice(0, 16).replace('T', ' ')} UTC`));
  if (recovered.length) lines.push(`Recovered (${recovered.length}):`, ...recovered.map((r) => `• ${r.detail.split(':')[0]} — after ${fmtH(hoursBetween(r.since, r.at))}`));
  if (acted.length) lines.push(`Actions (${acted.length}):`, ...acted.map((a) => `• ${a.kind} ${a.workflow}${a.runId ? ` run ${a.runId}` : ''}${a.outcome && a.outcome !== 'ok' ? ` (${a.outcome})` : ''}`));
  return lines.join('\n');
}

/** The immediate ops message of a tick, or null when there is nothing new. */
export function composeAlert(p: Plan, dryRun = false): string | null {
  const lines: string[] = [];
  for (const n of p.newProblems) lines.push(`❌ ${n.detail}`);
  for (const a of p.actions) {
    const res = a.outcome && a.outcome !== 'ok' ? ` — FAILED: ${a.outcome}` : '';
    if (a.kind === 'rerun') lines.push(`🔁 re-ran the failed jobs of ${a.workflow} run ${a.runId}: ${a.reason}${res}`);
    if (a.kind === 'dispatch') lines.push(`▶️ dispatched ${a.workflow}: ${a.reason}${res}`);
    if (a.kind === 'repair') lines.push(`🛠 repair session for ${a.workflow}: ${a.reason}`);
  }
  for (const g of p.gaveUp) lines.push(`⏸ ${g}`);
  if (!lines.length) return null;
  return [`${dryRun ? '[DRY-RUN] ' : ''}🩺 Watchboard self-heal`, ...lines].join('\n');
}

/** Markdown for $GITHUB_STEP_SUMMARY. */
export function summaryTable(p: Plan, dryRun = false): string {
  const icon: Record<HealthState, string> = { ok: '✅', warn: '🟡', failing: '❌', stopped: '⏹', unknown: '⚪' };
  const byWf = new Map<string, string[]>();
  for (const a of p.actions) byWf.set(a.workflow, [...(byWf.get(a.workflow) ?? []), `${a.kind}${a.outcome && a.outcome !== 'ok' ? ` (${a.outcome})` : ''}`]);
  const rows = p.health.map((h) => `| ${h.file} | ${icon[h.state]} ${h.state} | ${h.lastSuccessAt ? h.lastSuccessAt.slice(0, 16).replace('T', ' ') : '—'} | ${h.consecutiveFailures} | ${(byWf.get(h.file) ?? []).join(', ') || '—'} | ${h.detail.replace(/\|/g, '\\|')} |`);
  const outs = p.outputs.map((o) => `| ${o.id} | ${o.status === 'ok' ? '✅' : o.status === 'fail' ? '❌' : '⚪'} ${o.status} | ${o.producer} | ${o.remedy} | ${o.detail.replace(/\|/g, '\\|')} |`);
  return [
    `## Self-heal watchdog${dryRun ? ' (dry run: nothing executed, nothing recorded)' : ''}`,
    '',
    '| Workflow | State | Last success (UTC) | Failures in a row | Action | Detail |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    '| Output | Status | Producer | Remedy | Detail |',
    '|---|---|---|---|---|',
    ...outs,
    '',
    p.gaveUp.length ? `**Gave up:**\n${p.gaveUp.map((g) => `- ${g}`).join('\n')}` : '',
  ].join('\n');
}

/** Stable JSON of the state without the tick stamp: a tick that changed nothing writes nothing. */
export const stateFingerprint = (s: SelfHealState) => JSON.stringify({ ...s, updatedAt: undefined });

// Run as a script, this file is the CLI (`watchdog.ts run|replay`, or just
// `watchdog.ts --dry-run`); the I/O lives in cli.ts and github.ts so that the
// tests import only the pure logic above.
if (process.argv[1] && /watchdog\.ts$/.test(process.argv[1])) {
  import('./cli.js').then((m) => m.main(process.argv.slice(2))).catch((err) => {
    console.error('[self-heal] fatal:', err);
    process.exit(1);
  });
}
