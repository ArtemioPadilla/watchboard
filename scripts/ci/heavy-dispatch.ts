#!/usr/bin/env tsx
/**
 * heavy-dispatch.ts — the light scan starts the heavy scan on demand
 * (ADR-0004, review 2026-12 P-05).
 *
 * The heavy scan (hourly-scan.yml: AI triage + the act matrix) ran on a 6 h
 * GitHub schedule that fired ~60% of the time, so what the 15-minute light
 * scan queued in public/_hourly/pending-candidates.json waited hours for
 * triage. Two modes, one rule set:
 *
 *   dispatch  Run by light-scan.yml after its state commit. Reads the queue it
 *             just wrote and the heavy scan's own state, lists recent
 *             hourly-scan.yml runs, and calls workflow_dispatch when the queue
 *             needs triage and the minimum interval has passed.
 *   guard     Run by hourly-scan.yml's first job. Turns a dispatched run
 *             that lost a race into a no-op when a heavy scan polled less
 *             than GUARD_MIN_INTERVAL_MIN ago, and a schedule run when one
 *             polled less than FALLBACK_MIN_INTERVAL_MIN ago. A manual
 *             dispatch always runs.
 *
 * Every heavy run spends the shared Claude Max quota (the weekly window hit
 * 98% on 2026-12-06), so the limits below are the budget, not tuning knobs:
 * at most one run per HIGH_MIN_INTERVAL_MIN, MAX_DISPATCHES_PER_WINDOW per
 * WINDOW_HOURS, and MAX_DISPATCHES_PER_24H.
 * Owner decision HD (2026-12-09): 60 / 180 min and 10 a day, up from
 * 90 / 300 min and 6 — faster triage, paid for with up to ~4 more heavy runs
 * a day against the same Max window.
 *
 * Exit codes (dispatch): 0 dispatched or not needed, also 0 with a ::warning::
 * when the run list cannot be read (no blind dispatch: the 6 h schedule is the
 * fallback); 1 when the dispatch call itself is refused — the step turns red,
 * because a queue that never reaches triage is the failure this replaces.
 * guard never fails on data: unreadable state means "run".
 *
 * Usage: npx tsx scripts/ci/heavy-dispatch.ts dispatch|guard
 * Env:   GH_TOKEN or GITHUB_TOKEN, GITHUB_REPOSITORY (dispatch);
 *        EVENT_NAME, DISPATCH_REASON, GITHUB_OUTPUT (guard);
 *        GITHUB_STEP_SUMMARY (optional, both);
 *        HAS_FALLBACK_TOKEN=true (optional, dispatch): CLAUDE_FALLBACK_OAUTH_TOKEN is set
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  PATHS,
  loadHeavyState,
  loadPending,
  splitPending,
  loadHeavyDecidedUrls,
  heavyDecisionsPath,
} from '../hourly-types.js';
import { HIGH_THRESHOLD } from '../../src/lib/keyword-match.js';
import { SAVINGS_DISPATCH, savingsMode } from './savings-mode.js';
import { readTriageLog } from '../../src/lib/triage-log.js';
import type { TriageLogEntry } from '../hourly-types.js';
import { alreadyHandled, bigStories, type BigStory } from '../lib/big-stories.js';
import { isFrozen, type FreezerConfig } from '../lib/freezer.js';
import { alertWorthiness, isPiece } from '../lib/alert-worthiness.js';
import { TALK_HOURS, TALK_MAJOR, talkOfTheDay, type TalkStory } from '../lib/wide-stories.js';

/** The workflow this module dispatches. Nothing else, whatever the input. */
export const HEAVY_WORKFLOW = 'hourly-scan.yml';
/** A waiting candidate scored >= HIGH_THRESHOLD: triage after this long since the last heavy scan. */
export const HIGH_MIN_INTERVAL_MIN = 60;
/** Only moderate candidates waiting: triage after this long. */
export const PENDING_MIN_INTERVAL_MIN = 180;
/** hourly-scan.yml skips a light-scan dispatch when a heavy scan polled less than this ago. */
export const GUARD_MIN_INTERVAL_MIN = HIGH_MIN_INTERVAL_MIN;
/**
 * hourly-scan.yml skips a schedule run when a heavy scan polled less than
 * this ago. Equal to the pending interval: while the light scan is up and
 * anything is queued (98% of light runs, Oct–Dec 2026) it dispatches at least
 * this often, so a schedule run only does work when that path is down or the
 * queue was empty.
 */
export const FALLBACK_MIN_INTERVAL_MIN = PENDING_MIN_INTERVAL_MIN;
/** Automatic workflow_dispatch runs of hourly-scan.yml (countsAgainstCap) in the last 24 h above which nothing is dispatched. */
export const MAX_DISPATCHES_PER_24H = 14;
/**
 * …and in any rolling WINDOW_HOURS, so the day's budget is not spent at
 * night: on 2026-12-18/19 seven of the ten went out between 21:31 and 05:31
 * UTC, and from 15:31 to 21:46 (the European and American afternoon) only
 * the 18:26 schedule fallback ran while ≥ 0.85 candidates waited (round-2
 * pipelines audit, N2). Four per six hours still allows the fourteen a day.
 *
 * 14 and 4 since 2026-12-20 (owner decision): replaying 12 days of the real
 * queue (scripts/metrics/dispatch-replay.ts), 10/3 kept a ≥ 0.85 candidate
 * waiting 164 min at the 90th percentile and 14/4 73 min, for about 1.6 more
 * heavy runs a day of the Max quota.
 */
export const MAX_DISPATCHES_PER_WINDOW = 4;

/**
 * Quota reserve for the nightly (2026-12-21). The heavy scan, the nightly and
 * the interactive sessions share one Claude Max seven-day window. On 20 Dec
 * it was at 90 % after the nightly and ran out before 23:00, and every heavy
 * scan until the 02:00 reset was cut off. That night was harmless (the reset
 * came before the next nightly); a week that runs out on a Friday would leave
 * the Saturday and Sunday nightlies without quota. From this share of the
 * seven-day window, when the window resets only after the next nightly, the
 * light scan dispatches the heavy scan only for a candidate >= HIGH_THRESHOLD
 * and at most every PENDING_MIN_INTERVAL_MIN.
 */
export const QUOTA_RESERVE_UTILIZATION = 0.9;
/** A reading older than this says nothing about now. */
export const QUOTA_READING_MAX_AGE_H = 12;
/** update-data.yml's cron hour (UTC). */
export const NIGHTLY_HOUR_UTC = 14;

/** The fields of a quota reading (scripts/metrics/quota.ts) the dispatch reads. */
export interface QuotaHint {
  observedAt: string;
  utilization: number | null;
  rateLimitType: string | null;
  resetsAt: string | null;
  level?: string;
}

/** The next start of the nightly after `now`. */
export function nextNightly(now: Date): Date {
  const d = new Date(now.getTime());
  d.setUTCHours(NIGHTLY_HOUR_UTC, 0, 0, 0);
  if (d.getTime() <= now.getTime()) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/** Whether the heavy scan should hold back for the nightly. Pure. */
export function quotaReserve(q: QuotaHint | undefined, now: Date): { reserve: boolean; exhausted: boolean; detail: string } {
  const none = (detail: string) => ({ reserve: false, exhausted: false, detail });
  if (!q) return none('no quota reading');
  const age = (now.getTime() - Date.parse(q.observedAt)) / 3_600_000;
  if (!(age >= 0 && age <= QUOTA_READING_MAX_AGE_H)) return none(`quota reading ${Number.isFinite(age) ? `${Math.round(age)} h old` : 'undated'}`);
  const reset = Date.parse(q.resetsAt ?? '');
  if (!Number.isFinite(reset) || reset <= now.getTime()) return none('the window has reset since the reading');
  const at = q.resetsAt!.replace('T', ' ').slice(0, 16);
  if (q.level === 'rejected') return { reserve: true, exhausted: true, detail: `the plan limit cut a session off; the window resets ${at} UTC` };
  if (q.rateLimitType !== 'seven_day' || q.utilization == null || q.utilization < QUOTA_RESERVE_UTILIZATION) return none('quota below the reserve');
  const pct = `${Math.round(q.utilization * 100)}%`;
  if (reset <= nextNightly(now).getTime()) return none(`seven-day window at ${pct}, but it resets (${at} UTC) before the next nightly`);
  return { reserve: true, exhausted: false, detail: `seven-day window at ${pct}, resetting ${at} UTC, after the next nightly: keeping the rest for it` };
}
/**
 * With the plan cut off and the other account's token set
 * (scripts/ci/claude-fallback.ts), a heavy scan spends that account's window:
 * only for a candidate >= HIGH_THRESHOLD, and this long after the last
 * attempt. Four a day at most. The schedule run never uses the other token
 * (hourly-scan.yml), so its failures, every six hours too, do not count as
 * attempts: they would keep this from ever being reached.
 */
export const FALLBACK_SCAN_INTERVAL_MIN = 360;
export const WINDOW_HOURS = 6;
/** Inputs the light scan passes as `reason`; hourly-scan.yml's guard treats anything else as manual. */
export const DISPATCH_REASONS = ['high', 'pending'] as const;
export type DispatchReason = (typeof DISPATCH_REASONS)[number];

/** Conclusions that count as an attempt for the interval (a run that keeps failing is not retried every 15 min). */
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const REQUEST_TIMEOUT_MS = 15_000;
const API = 'https://api.github.com';

/** Who starts a run dispatched with GITHUB_TOKEN: the light scan (and the watchdog's remedies). */
export const BOT_LOGIN = 'github-actions[bot]';

/** The fields of a workflow run this module reads. */
export interface RunSummary {
  status: string | null;
  conclusion: string | null;
  created_at: string;
  event: string;
  /** run-name of the workflow. */
  display_title?: string;
  /** Who created the run (kept across re-runs). */
  actor?: { login?: string } | null;
  /** Who started this attempt. */
  triggering_actor?: { login?: string } | null;
}

/**
 * A run that counts against the dispatch caps: a workflow_dispatch the
 * automation started. A person's dispatch does not: the caps budget what the
 * light scan may spend on its own, and on 2026-12-19 three manual runs
 * (22:10, 22:43, 23:07) filled them, so from 23:07 to about 04:10 every light
 * scan answered `daily-cap` with a ≥ 0.85 candidate waiting (round-3
 * pipelines audit, N3). A run whose actor the API did not report counts, as
 * before.
 */
export function countsAgainstCap(r: RunSummary): boolean {
  if (r.event !== 'workflow_dispatch' || isExpress(r)) return false;
  const login = r.actor?.login ?? r.triggering_actor?.login;
  return login === undefined || login === BOT_LOGIN;
}

/** The limits decideDispatch applies; the constants above by default (replays try others). */
export interface DispatchPolicy {
  highMinIntervalMin: number;
  pendingMinIntervalMin: number;
  maxPer24h: number;
  maxPerWindow: number;
  windowHours: number;
}

export const DISPATCH_POLICY: DispatchPolicy = {
  highMinIntervalMin: HIGH_MIN_INTERVAL_MIN,
  pendingMinIntervalMin: PENDING_MIN_INTERVAL_MIN,
  maxPer24h: MAX_DISPATCHES_PER_24H,
  maxPerWindow: MAX_DISPATCHES_PER_WINDOW,
  windowHours: WINDOW_HOURS,
};

/** The policy in force: the savings-mode limits (savings-mode.ts, SAVINGS_MODE) or the constants above. */
export function dispatchPolicyFor(env: Record<string, string | undefined>): DispatchPolicy {
  return savingsMode(env) ? { ...DISPATCH_POLICY, ...SAVINGS_DISPATCH } : DISPATCH_POLICY;
}

export interface DispatchInput {
  /** Queue entries the heavy scan has not triaged yet. */
  waiting: ReadonlyArray<{ score: number; recordedAt?: string }>;
  /** heavy-state.json `lastHeavyScan`: when the previous heavy run polled. */
  lastHeavyScan?: string;
  /** Recent runs of hourly-scan.yml, any event, newest first. */
  runs: readonly RunSummary[];
  now: Date;
  policy?: DispatchPolicy;
  /** The newest quota reading (heavy-state.json `quota`, or the nightly's). */
  quota?: QuotaHint;
  /** The other Max account can take over when the plan is cut off. */
  fallback?: boolean;
}

export type DispatchDecision =
  | { dispatch: true; reason: DispatchReason; detail: string }
  | { dispatch: false; reason: 'empty' | 'in-flight' | 'daily-cap' | 'window-cap' | 'min-interval' | 'quota-reserve'; detail: string };

/**
 * The express lane (2027-01-02): a story five major outlets tell does not wait
 * for the interval or the caps above. It is one session on one topic, without
 * the triage, so it has limits of its own and does not count against theirs.
 */
export const EXPRESS_REASON = 'express';
export const EXPRESS_MAX_PER_24H = 6;
export const EXPRESS_MIN_INTERVAL_MIN = 60;
/** hourly-scan.yml's run-name marks the run: the API does not give a run's inputs. */
export const EXPRESS_TITLE = '(express)';
const isExpress = (r: RunSummary): boolean => r.display_title?.includes(EXPRESS_TITLE) ?? false;

/** The biggest story the heavy scan has not seen, in a topic that takes updates. */
export function expressStory(log: readonly TriageLogEntry[], heavy: readonly TriageLogEntry[], open: (slug: string) => boolean, now: Date): BigStory | undefined {
  return bigStories(log, now).find((s) => open(s.tracker) && !alreadyHandled(s, heavy));
}

/** What tells that something happened, with no topic to tell it from. */
export const tellsNews = (title: string): boolean => !isPiece(title) && alertWorthiness({ title, tracker: { slug: '' }, sources: TALK_MAJOR }).worthy;

/**
 * The biggest story no topic's words match and no heavy scan has judged, in its
 * first hours. Its express run has a triage, of that story alone, which says
 * whose it is: half of the day's express runs at most.
 */
export const EXPRESS_TALK_MAX_PER_24H = 3;
export function expressTalk(log: readonly TriageLogEntry[], heavy: readonly TriageLogEntry[], now: Date): TalkStory | undefined {
  const judged = new Set(heavy.flatMap((e) => [e.candidate?.url, ...(e.candidate?.wide?.urls ?? [])]));
  return talkOfTheDay(log, now, tellsNews).find((s) => now.getTime() - Date.parse(s.since) < TALK_HOURS * 3_600_000 && !s.items.some((c) => judged.has(c.url)));
}

/** Active and not frozen, as parse-triage-plan.ts asks. */
export function openTopic(slug: string): boolean {
  const c = readJsonSafe<FreezerConfig & { status?: string }>(`trackers/${slug}/tracker.json`);
  return c?.status === 'active' && !isFrozen(c);
}

/** Whether an express run may start now; why not, when it may not. Pure. */
export function expressAllowed(runs: readonly RunSummary[], now: Date, quota?: QuotaHint, max = EXPRESS_MAX_PER_24H): { ok: boolean; detail: string } {
  if (runs.some((r) => r.status !== 'completed')) return { ok: false, detail: 'a heavy scan is queued or in progress' };
  const ago = runs.filter(isExpress).map((r) => pastTime(r.created_at, now)).filter((t): t is number => t !== undefined).map((t) => minutes(now.getTime() - t));
  const today = ago.filter((m) => m < 24 * 60).length;
  if (today >= max) return { ok: false, detail: `${today} express runs in the last 24 h (cap ${max})` };
  if (ago.some((m) => m < EXPRESS_MIN_INTERVAL_MIN)) return { ok: false, detail: `an express run less than ${EXPRESS_MIN_INTERVAL_MIN} min ago` };
  const reserve = quotaReserve(quota, now);
  return reserve.exhausted ? { ok: false, detail: reserve.detail } : { ok: true, detail: `${today} express runs in the last 24 h` };
}

const minutes = (ms: number) => Math.floor(ms / 60_000);

/** Parses an ISO time; NaN, or a time more than 5 min in the future, counts as unknown. */
function pastTime(iso: string | undefined, now: Date): number | undefined {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t) || t > now.getTime() + 5 * 60_000) return undefined;
  return t;
}

/**
 * Whether the light scan should dispatch the heavy scan now. Pure.
 *
 * Order matters: nothing waiting → nothing to do; a run queued or running
 * will triage the queue (or the next light run asks again); the 24 h cap
 * bounds the quota whatever the clock says; then the interval since the last
 * attempt, HIGH_MIN_INTERVAL_MIN when a high-scoring candidate waits,
 * PENDING_MIN_INTERVAL_MIN otherwise.
 */
export function decideDispatch(input: DispatchInput): DispatchDecision {
  const { waiting, runs, now } = input;
  const p = input.policy ?? DISPATCH_POLICY;
  if (waiting.length === 0) return { dispatch: false, reason: 'empty', detail: 'the pending queue has nothing waiting for triage' };

  const inFlight = runs.filter((r) => r.status !== 'completed');
  if (inFlight.length > 0) {
    return { dispatch: false, reason: 'in-flight', detail: `${inFlight.length} ${HEAVY_WORKFLOW} run(s) queued or in progress` };
  }

  const dayAgo = now.getTime() - 24 * 3600_000;
  const dispatched = runs.filter((r) => countsAgainstCap(r) && (pastTime(r.created_at, now) ?? -Infinity) >= dayAgo).length;
  if (dispatched >= p.maxPer24h) {
    return { dispatch: false, reason: 'daily-cap', detail: `${dispatched} dispatched runs in the last 24 h (cap ${p.maxPer24h})` };
  }
  const windowAgo = now.getTime() - p.windowHours * 3600_000;
  const inWindow = runs.filter((r) => countsAgainstCap(r) && (pastTime(r.created_at, now) ?? -Infinity) >= windowAgo).length;
  if (inWindow >= p.maxPerWindow) {
    return { dispatch: false, reason: 'window-cap', detail: `${inWindow} dispatched runs in the last ${p.windowHours} h (cap ${p.maxPerWindow}, ${p.maxPer24h} a day)` };
  }

  const reserve = quotaReserve(input.quota, now);
  const onFallback = reserve.exhausted && input.fallback === true;
  const attempts = [
    pastTime(input.lastHeavyScan, now),
    ...runs.filter((r) => !isExpress(r) && r.conclusion && FAILED.has(r.conclusion) && !(onFallback && r.event === 'schedule')).map((r) => pastTime(r.created_at, now)),
  ].filter((t): t is number => t !== undefined);
  const last = attempts.length ? Math.max(...attempts) : undefined;
  const since = last === undefined ? Infinity : minutes(now.getTime() - last);

  const high = waiting.filter((e) => typeof e.score === 'number' && e.score >= HIGH_THRESHOLD).length;
  if ((reserve.exhausted && !onFallback) || (reserve.reserve && high === 0)) {
    return { dispatch: false, reason: 'quota-reserve', detail: `${reserve.detail}${reserve.exhausted && !onFallback ? '' : `; ${waiting.length} waiting, none >= ${HIGH_THRESHOLD}`}` };
  }
  const reason: DispatchReason = high > 0 ? 'high' : 'pending';
  const need = onFallback ? FALLBACK_SCAN_INTERVAL_MIN : reserve.reserve ? Math.max(p.highMinIntervalMin, p.pendingMinIntervalMin) : high > 0 ? p.highMinIntervalMin : p.pendingMinIntervalMin;
  const what = `${waiting.length} waiting (${high} >= ${HIGH_THRESHOLD})`;
  const ago = since === Infinity ? 'no previous heavy scan recorded' : `last heavy attempt ${since} min ago`;
  if (since < need) {
    return { dispatch: false, reason: 'min-interval', detail: `${what}; ${ago}, ${reason} needs ${need} min` };
  }
  return { dispatch: true, reason, detail: `${what}; ${ago}` };
}

export interface GuardInput {
  /** github.event_name of the hourly-scan.yml run. */
  event: string;
  /** inputs.reason; empty on a schedule run. */
  reason?: string;
  lastHeavyScan?: string;
  now: Date;
  policy?: DispatchPolicy;
}

/**
 * Whether hourly-scan.yml should skip this run. Pure.
 *
 * A manual dispatch (reason empty or anything but high/pending) always runs:
 * a human asked. A dispatch from the light scan that raced a heavy run
 * committing its state is skipped inside GUARD_MIN_INTERVAL_MIN; the fallback
 * schedule inside FALLBACK_MIN_INTERVAL_MIN (the same two intervals of
 * `policy` when one is given). Unknown or future
 * `lastHeavyScan` means run.
 */
export function guardHeavyRun(input: GuardInput): { skip: boolean; detail: string } {
  const dispatched = input.event === 'workflow_dispatch' && (DISPATCH_REASONS as readonly string[]).includes(input.reason ?? '');
  const fallbackMin = input.policy?.pendingMinIntervalMin ?? FALLBACK_MIN_INTERVAL_MIN;
  const guardMin = input.policy?.highMinIntervalMin ?? GUARD_MIN_INTERVAL_MIN;
  const need = input.event === 'schedule' ? fallbackMin : dispatched ? guardMin : 0;
  if (need === 0) return { skip: false, detail: `${input.event} (${input.reason || 'manual'}): runs unconditionally` };
  const last = pastTime(input.lastHeavyScan, input.now);
  if (last === undefined) return { skip: false, detail: 'no usable lastHeavyScan: running' };
  const since = minutes(input.now.getTime() - last);
  if (since < need) {
    return { skip: true, detail: `a heavy scan polled ${since} min ago (< ${need}); skipping this ${input.event} run` };
  }
  return { skip: false, detail: `last heavy scan ${since} min ago: running` };
}

// ── I/O ──────────────────────────────────────────────────────────────────

export interface CliDeps {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  now: () => Date;
  log: (line: string) => void;
  /** Appends to a file named by env (GITHUB_OUTPUT / GITHUB_STEP_SUMMARY). */
  append: (file: string, text: string) => void;
  pendingPath?: string;
  heavyStatePath?: string;
  legacyStatePath?: string;
  decisionsPath?: string;
  quotaPath?: string;
  triageLogPath?: string;
  openTopic?: (slug: string) => boolean;
}

function readJsonSafe<T>(file: string): T | undefined {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : undefined; } catch { return undefined; }
}

/** The newest of several readings, by observedAt. */
export function newestQuota(readings: ReadonlyArray<QuotaHint | undefined | null>): QuotaHint | undefined {
  let best: QuotaHint | undefined;
  for (const r of readings) {
    if (!r || typeof r.observedAt !== 'string') continue;
    if (!best || Date.parse(r.observedAt) > Date.parse(best.observedAt)) best = r;
  }
  return best;
}

/**
 * `record-quota` mode: puts the triage session's reading (quota.ts read --out)
 * into heavy-state.json as `quota`, where the next light scan reads it. Never
 * fails the job: a missing or unknown reading leaves the state as it is.
 */
export function recordQuota(statePath: string, readingPath: string): string {
  const reading = readJsonSafe<QuotaHint & { level?: string }>(readingPath);
  if (!reading || !reading.level || reading.level === 'unknown') return 'no quota reading to record';
  const state = readJsonSafe<Record<string, unknown>>(statePath);
  if (!state) return `no ${statePath} to record the reading in`;
  const { observedAt, utilization, rateLimitType, resetsAt, level } = reading;
  state.quota = { observedAt, utilization, rateLimitType, resetsAt, level };
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
  return `recorded ${level}${utilization == null ? '' : ` ${Math.round(utilization * 100)}%`} (${rateLimitType ?? 'window unknown'})`;
}

const readState = (deps: CliDeps, now: Date) =>
  loadHeavyState(deps.heavyStatePath ?? PATHS.heavyState, deps.legacyStatePath ?? PATHS.state, now);

async function gh(deps: CliDeps, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
  const token = deps.env.GH_TOKEN || deps.env.GITHUB_TOKEN;
  return deps.fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'watchboard-heavy-dispatch',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

/** `dispatch` mode. Returns the exit code; never throws. */
export async function runDispatch(deps: CliDeps): Promise<number> {
  const now = deps.now();
  const repo = deps.env.GITHUB_REPOSITORY;
  const token = deps.env.GH_TOKEN || deps.env.GITHUB_TOKEN;
  const summary = (md: string) => deps.env.GITHUB_STEP_SUMMARY && deps.append(deps.env.GITHUB_STEP_SUMMARY, md);

  const heavy = readState(deps, now);
  const queue = loadPending(deps.pendingPath ?? PATHS.pendingCandidates);
  const { waiting } = splitPending(queue.entries, loadHeavyDecidedUrls(deps.decisionsPath ?? heavyDecisionsPath()), now);
  if (waiting.length === 0) {
    deps.log('[heavy-dispatch] nothing waiting for triage; no dispatch');
    return 0;
  }
  if (!repo || !token) {
    deps.log('::warning::GITHUB_REPOSITORY or GH_TOKEN is not set: the heavy scan was NOT dispatched. The 6 h schedule of hourly-scan.yml is the only trigger left.');
    return 0;
  }

  let runs: RunSummary[];
  try {
    const res = await gh(deps, 'GET', `/repos/${repo}/actions/workflows/${HEAVY_WORKFLOW}/runs?per_page=50`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { workflow_runs?: RunSummary[] };
    if (!Array.isArray(body.workflow_runs)) throw new Error('no workflow_runs in the response');
    runs = body.workflow_runs;
  } catch (err) {
    deps.log(`::warning::Could not list ${HEAVY_WORKFLOW} runs (${(err as Error).message}); not dispatching blind. ${waiting.length} candidate(s) wait for the next light run or the 6 h schedule.`);
    return 0;
  }

  const quota = newestQuota([
    readJsonSafe<{ quota?: QuotaHint }>(deps.heavyStatePath ?? PATHS.heavyState)?.quota,
    readJsonSafe<{ latest?: QuotaHint }>(deps.quotaPath ?? 'public/_metrics/quota.json')?.latest,
  ]);
  const decision = decideDispatch({ waiting, lastHeavyScan: heavy.lastHeavyScan, runs, now, quota, policy: dispatchPolicyFor(deps.env), fallback: deps.env.HAS_FALLBACK_TOKEN === 'true' });
  let reason: string | undefined = decision.dispatch ? decision.reason : undefined;
  let detail = decision.detail;
  if (!decision.dispatch && decision.reason !== 'in-flight') {
    const log = readTriageLog(deps.triageLogPath ?? PATHS.triageLog).entries;
    const judged = readTriageLog(deps.decisionsPath ?? heavyDecisionsPath()).entries;
    const inTopic = expressStory(log, judged, deps.openTopic ?? openTopic, now);
    const story = inTopic ?? expressTalk(log, judged, now);
    if (story) {
      const may = expressAllowed(runs, now, quota, inTopic ? EXPRESS_MAX_PER_24H : EXPRESS_TALK_MAX_PER_24H);
      const what = `${inTopic?.tracker ?? 'no topic'}, ${story.outlets} major outlets`;
      if (may.ok) { reason = EXPRESS_REASON; detail = `${what}; ${may.detail}`; } else deps.log(`[heavy-dispatch] big story waits (${what}): ${may.detail}`);
    }
  }
  if (!reason) {
    deps.log(`[heavy-dispatch] no dispatch (${decision.reason}): ${decision.detail}`);
    summary(`### Heavy scan not dispatched\n\n\`${decision.reason}\`: ${decision.detail}\n`);
    return 0;
  }

  try {
    const res = await gh(deps, 'POST', `/repos/${repo}/actions/workflows/${HEAVY_WORKFLOW}/dispatches`, {
      ref: 'main',
      inputs: { reason },
    });
    // GitHub answers 204 No Content; newer API versions may answer 200 with the run id.
    if (res.status !== 204 && res.status !== 200) throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  } catch (err) {
    deps.log(`::error::workflow_dispatch of ${HEAVY_WORKFLOW} failed (${(err as Error).message}). ${detail}. Check that the scan job has \`actions: write\`.`);
    summary(`### Heavy scan dispatch FAILED\n\n${(err as Error).message}\n`);
    return 1;
  }
  deps.log(`[heavy-dispatch] dispatched ${HEAVY_WORKFLOW} (reason=${reason}): ${detail}`);
  summary(`### Heavy scan dispatched\n\nreason \`${reason}\`: ${detail}\n`);
  return 0;
}

/** `guard` mode. Writes `skip=true|false` to GITHUB_OUTPUT. Returns the exit code. */
export function runGuard(deps: CliDeps): number {
  const now = deps.now();
  const heavy = readState(deps, now);
  const verdict = guardHeavyRun({
    event: deps.env.EVENT_NAME ?? '',
    reason: deps.env.DISPATCH_REASON,
    lastHeavyScan: heavy.lastHeavyScan,
    now,
    policy: dispatchPolicyFor(deps.env),
  });
  deps.log(`[heavy-guard] ${verdict.detail}`);
  if (deps.env.GITHUB_OUTPUT) deps.append(deps.env.GITHUB_OUTPUT, `skip=${verdict.skip}\n`);
  if (verdict.skip && deps.env.GITHUB_STEP_SUMMARY) {
    deps.append(deps.env.GITHUB_STEP_SUMMARY, `### Heavy scan skipped\n\n${verdict.detail}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const deps: CliDeps = {
    fetch,
    env: process.env,
    now: () => new Date(),
    log: (line) => console.log(line),
    append: (file, text) => appendFileSync(file, text),
  };
  const mode = process.argv[2];
  if (mode === 'dispatch') {
    runDispatch(deps).then((code) => process.exit(code));
  } else if (mode === 'guard') {
    process.exit(runGuard(deps));
  } else if (mode === 'record-quota') {
    const a = process.argv.slice(3);
    const opt = (f: string) => (a.includes(f) ? a[a.indexOf(f) + 1] : undefined);
    console.log(`[heavy-dispatch] ${recordQuota(opt('--state') ?? PATHS.heavyState, opt('--reading') ?? '')}`);
  } else {
    console.error('usage: heavy-dispatch.ts dispatch|guard|record-quota --reading <file> [--state <file>]');
    process.exit(2);
  }
}
