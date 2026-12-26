#!/usr/bin/env tsx
/**
 * quota.ts — Claude Max quota guard (review item AI-07, recommendation R9).
 *
 * The weekly Max window reached 98% on 2026-12-06 with nobody told, overage
 * disabled (`out_of_credits`): at 100% the CLI is cut off, and the nightly's
 * Claude step is `continue-on-error`, so a cut-off night would still go green
 * and stamp every tracker as freshly updated.
 *
 * The signal: every Claude Code session emits SDK messages of
 * `type: "rate_limit_event"` carrying `rate_limit_info` { status:
 * allowed|allowed_warning|rejected, utilization?, rateLimitType?, resetsAt?,
 * overageStatus? }. claude-code-action writes every SDK message to the JSON
 * array behind its `execution_file` output, so a step after it can read them.
 *
 * Known gap: `utilization` is only present once the account is in the warning
 * band (the 2026-12 audit saw none below 0.75). Below it the event still
 * arrives with status `allowed`, which is a reliable "below the warning
 * threshold" — so `ok` is real, but the exact number is unknown. A session
 * that never emits the event (an API key instead of OAuth, an older CLI, a
 * crash before the first request) reads as `unknown` and changes nothing.
 *
 * Levels: rejected (cut off) > critical (≥ 0.95) > warn (≥ 0.85) > ok > unknown.
 *   warn     → one line to the private ops chat.
 *   critical → the nightly drops trackers whose effective cadence is
 *              ≥ SLOW_INTERVAL_DAYS, so what quota is left goes to live ones.
 *   rejected → same as critical, and a matrix job whose own session was
 *              rejected fails so "Stamp update-log" does not fake freshness.
 *
 * Subcommands:
 *   read   --file <execution_file> [--source <name>] [--out <reading.json>] [--fail-on-rejected]
 *          → prints the reading; GITHUB_OUTPUT: level, utilization, status; exit 1 when
 *            --fail-on-rejected and the session was cut off
 *   guard  --reading <reading.json> --slugs-json '<json>' [--manual]
 *          → GITHUB_OUTPUT: slugs_json, slugs, has_trackers, skipped, fallback_json; alerts ops at ≥ warn
 *            With HAS_FALLBACK_TOKEN=true and the plan cut off, the night runs only the
 *            topics the other Max account covers (scripts/ci/claude-fallback.ts); fallback_json
 *            names them on every night, for a window that runs out half-way
 *   alert  --reading <reading.json> [--context <text>]
 *          → alerts ops at ≥ warn, filters nothing (the daily credential canary)
 *   record --dir <dir with reading*.json> [--state public/_metrics/quota.json] [--baseline <reading.json>]
 *          → appends the night's worst reading; alerts ops if it is worse than the baseline
 *   headroom --reading <reading.json> [--max <0-1>] [--what <text>]
 *          → GITHUB_OUTPUT: proceed=true|false, detail. For OPTIONAL runs (the
 *            extra Spanish translation, owner decision TR): they go ahead only
 *            with a reading below --max (default OPTIONAL_RUN_MAX_UTILIZATION).
 *            Never fails; a skip is a visible ::notice:: (::warning:: when the
 *            quota could not be read at all).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, appendFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { FALLBACK_NIGHTLY_MAX, fallbackSlugs, limitFrom } from '../lib/claude-fallback-limits.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const WARN_UTILIZATION = 0.85;
export const CRITICAL_UTILIZATION = 0.95;
/**
 * An optional run (one that only exists to use spare quota, such as the extra
 * Spanish translation run, owner decision TR) goes ahead only below this.
 */
export const OPTIONAL_RUN_MAX_UTILIZATION = 0.7;
/**
 * Near the end of the seven-day window, what is left expires unused: an
 * optional run may then go up to this figure when the window resets within
 * NEAR_RESET_HOURS. On 2026-12-20 the KPI rotation skipped at 87 % with the
 * window resetting 17.5 h later, which left 13 % of the week to expire.
 */
export const OPTIONAL_RUN_NEAR_RESET_MAX = 0.9;
export const NEAR_RESET_HOURS = 24;
/** "Slow" trackers (R9): effective update interval of a week or more. */
export const SLOW_INTERVAL_DAYS = 7;
const MAX_HISTORY = 120;

export type QuotaLevel = 'unknown' | 'ok' | 'warn' | 'critical' | 'rejected';
const LEVEL_RANK: Record<QuotaLevel, number> = { unknown: 0, ok: 1, warn: 2, critical: 3, rejected: 4 };

export interface QuotaReading {
  source: string;
  observedAt: string;
  status: 'allowed' | 'allowed_warning' | 'rejected' | null;
  /** 0–1. Null when the event did not carry one (below the warning band). */
  utilization: number | null;
  rateLimitType: string | null;
  resetsAt: string | null;
  overageStatus: string | null;
  level: QuotaLevel;
}

/** Normalise `utilization`: the event reports a fraction, the /usage API a percentage. */
export function normalizeUtilization(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  return v > 1.5 ? v / 100 : v;
}

export function levelOf(r: Pick<QuotaReading, 'status' | 'utilization'>): QuotaLevel {
  if (r.status === 'rejected') return 'rejected';
  if (r.utilization != null) {
    if (r.utilization >= CRITICAL_UTILIZATION) return 'critical';
    if (r.utilization >= WARN_UTILIZATION) return 'warn';
    return 'ok';
  }
  if (r.status === 'allowed') return 'ok';
  // allowed_warning without a number: the CLI says we are in the warning band.
  if (r.status === 'allowed_warning') return 'warn';
  return 'unknown';
}

const epochToIso = (v: unknown): string | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return new Date(v < 1e12 ? v * 1000 : v).toISOString();
};

/**
 * The reading of one session: the worst of its rate_limit_events (a long run
 * can cross a threshold mid-session; the last event is not always the worst).
 * Accepts the execution file's JSON array, or JSON lines of the same messages.
 */
export function readingFromMessages(messages: unknown[], source: string, observedAt: string): QuotaReading {
  let worst: QuotaReading | null = null;
  for (const m of messages) {
    if (!m || typeof m !== 'object' || (m as { type?: unknown }).type !== 'rate_limit_event') continue;
    const info = (m as { rate_limit_info?: Record<string, unknown> }).rate_limit_info ?? {};
    const status = (['allowed', 'allowed_warning', 'rejected'] as const).find((s) => s === info.status) ?? null;
    const base = {
      source, observedAt, status,
      utilization: normalizeUtilization(info.utilization),
      rateLimitType: typeof info.rateLimitType === 'string' ? info.rateLimitType : null,
      resetsAt: epochToIso(info.resetsAt),
      overageStatus: typeof info.overageStatus === 'string' ? info.overageStatus : null,
    };
    const reading: QuotaReading = { ...base, level: levelOf(base) };
    if (!worst || compareReadings(reading, worst) > 0) worst = reading;
  }
  return worst ?? {
    source, observedAt, status: null, utilization: null, rateLimitType: null, resetsAt: null, overageStatus: null, level: 'unknown',
  };
}

/** >0 when `a` is worse than `b`: level first, then utilization. */
export function compareReadings(a: QuotaReading, b: QuotaReading): number {
  const d = LEVEL_RANK[a.level] - LEVEL_RANK[b.level];
  if (d !== 0) return d;
  // Two cut-offs: the weekly window outranks the five-hour one, whose reset is hours away.
  if (a.level === 'rejected' && b.level === 'rejected') {
    const week = (t: string | null) => (t === 'five_hour' ? 0 : 1);
    const w = week(a.rateLimitType) - week(b.rateLimitType);
    if (w !== 0) return w;
  }
  return (a.utilization ?? -1) - (b.utilization ?? -1);
}

/**
 * The weekly plan is spent. A `five_hour` rejection is a short window: the
 * night must not shrink to the other account's list, and the urgent-news
 * scan must not wait on that reading as if the week were over.
 */
export function weeklyPlanSpent(r: Pick<QuotaReading, 'level' | 'rateLimitType'>): boolean {
  return r.level === 'rejected' && r.rateLimitType !== 'five_hour';
}

export function parseExecutionFile(text: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // stream-json: one message per line
    return trimmed.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  }
}

/** Same rule as the nightly's resolve step: escalation policy by quiet runs, else updateIntervalDays, else 1. */
export function effectiveIntervalDays(config: unknown, updateLog: unknown): number {
  const ai = (config as { ai?: { updatePolicy?: { escalation?: unknown }; updateIntervalDays?: unknown } })?.ai;
  const esc = ai?.updatePolicy?.escalation;
  if (Array.isArray(esc) && esc.length > 0) {
    const quiet = Number((updateLog as { consecutiveQuietRuns?: unknown })?.consecutiveQuietRuns) || 0;
    const v = Number(esc[Math.min(quiet, esc.length - 1)]);
    return Number.isFinite(v) ? v : 1;
  }
  const v = Number(ai?.updateIntervalDays);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/** Trackers to keep at this level. Below critical nothing is dropped. */
export function applyGuard(
  slugs: string[], level: QuotaLevel, intervalOf: (slug: string) => number,
): { keep: string[]; skipped: string[] } {
  if (LEVEL_RANK[level] < LEVEL_RANK.critical) return { keep: [...slugs], skipped: [] };
  const keep: string[] = [];
  const skipped: string[] = [];
  for (const s of slugs) (intervalOf(s) >= SLOW_INTERVAL_DAYS ? skipped : keep).push(s);
  return { keep, skipped };
}

/**
 * Whether an optional run may spend quota now. Pure.
 *
 * Unlike the nightly guard, which fails open (the nightly is the product),
 * an optional run fails closed: it proceeds only on a reading that shows
 * headroom. A figure ≥ `max`, the warning band without a figure, a cut-off
 * session, or no reading at all mean skip. Known gap (see the header): below
 * the CLI's warning band the event carries no figure, so `allowed` without
 * one is taken as below `max`; the 2026-12 audit saw no figure below 0.75.
 */
export function optionalRunVerdict(
  r: Pick<QuotaReading, 'status' | 'utilization' | 'level'> & Partial<Pick<QuotaReading, 'rateLimitType' | 'resetsAt'>>,
  max = OPTIONAL_RUN_MAX_UTILIZATION,
  now: Date = new Date(),
): { proceed: boolean; detail: string } {
  const limit = `${Math.round(max * 100)}%`;
  if (r.level === 'rejected') return { proceed: false, detail: 'the probe session was cut off by the plan limit' };
  if (r.utilization != null) {
    const pct = `${Math.round(r.utilization * 100)}%`;
    if (r.utilization < max) return { proceed: true, detail: `Max window at ${pct}, under ${limit}` };
    const hoursLeft = r.resetsAt ? (Date.parse(r.resetsAt) - now.getTime()) / 36e5 : NaN;
    if (r.rateLimitType === 'seven_day' && hoursLeft > 0 && hoursLeft <= NEAR_RESET_HOURS && r.utilization < OPTIONAL_RUN_NEAR_RESET_MAX) {
      return { proceed: true, detail: `Max window at ${pct}, but the seven-day window resets in ${Math.round(hoursLeft)} h: what is left would expire unused (limit near the reset: ${Math.round(OPTIONAL_RUN_NEAR_RESET_MAX * 100)}%)` };
    }
    return { proceed: false, detail: `Max window at ${pct} (limit for optional runs: ${limit})` };
  }
  if (r.status === 'allowed_warning') return { proceed: false, detail: `Max window in the warning band (no figure reported; limit for optional runs: ${limit})` };
  if (r.status === 'allowed') return { proceed: true, detail: 'Max window below the warning band (no figure reported)' };
  return { proceed: false, detail: 'quota unknown: the probe emitted no rate_limit_event, so an optional run does not spend quota blind' };
}

export function describe(r: QuotaReading): string {
  const pct = r.utilization != null ? `${Math.round(r.utilization * 100)}%` : 'below the warning band (no figure reported)';
  const parts = [`Claude Max quota ${r.level.toUpperCase()}: ${pct}`];
  if (r.rateLimitType) parts.push(`window ${r.rateLimitType}`);
  if (r.resetsAt) parts.push(`resets ${r.resetsAt.replace('T', ' ').slice(0, 16)} UTC`);
  if (r.overageStatus) parts.push(`overage ${r.overageStatus}`);
  return parts.join(' · ');
}

export interface QuotaStateFile {
  version: 1;
  updatedAt: string;
  latest: QuotaReading | null;
  history: QuotaReading[];
}

export function recordReading(state: QuotaStateFile | null, r: QuotaReading, now: string): QuotaStateFile {
  const history = [...(state?.history ?? []), r].slice(-MAX_HISTORY);
  // A run whose sessions emitted no rate_limit_event (a short single-tracker
  // dispatch, say) knows nothing about the quota. It goes into the history,
  // but it must not replace an informative reading as `latest`: on 2026-12-15
  // a 2-session manual run overwrote the nightly's "allowed" from two hours
  // earlier, and every optional run gated on `latest` (story-queue drafts,
  // the extra translation run) stood down until the next nightly. The age
  // check of each consumer still retires an old informative reading.
  const prev = state?.latest ?? null;
  const latest = r.level === 'unknown' && prev && prev.level !== 'unknown' ? prev : r;
  return { version: 1, updatedAt: now, latest, history };
}

// ── CLI ──────────────────────────────────────────────────────────────────

const readJson = <T>(path: string, fallback: T): T => {
  if (!path || !existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

function setOutput(pairs: Record<string, string>) {
  const out = process.env.GITHUB_OUTPUT;
  for (const [k, v] of Object.entries(pairs)) {
    if (out) appendFileSync(out, `${k}=${v}\n`);
    console.log(`${k}=${v}`);
  }
}

function opsAlert(text: string) {
  spawnSync('bash', [join(ROOT, 'scripts/ci/ops-alert.sh'), text], { stdio: 'inherit' });
}

function summary(lines: string[]) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) appendFileSync(f, lines.join('\n') + '\n');
}

function readCmd(arg: (n: string) => string | undefined, flag: (n: string) => boolean) {
  const file = arg('--file') ?? '';
  const source = arg('--source') ?? 'claude';
  const now = new Date().toISOString();
  let reading: QuotaReading;
  if (!file || !existsSync(file)) {
    console.log(`::warning::quota: no execution file (${file || 'empty path'}) — the Claude step did not run or wrote nothing; quota unknown`);
    reading = readingFromMessages([], source, now);
  } else {
    reading = readingFromMessages(parseExecutionFile(readFileSync(file, 'utf8')), source, now);
    if (reading.level === 'unknown') console.log('::warning::quota: the session emitted no rate_limit_event (API-key auth, old CLI, or it never reached the API)');
  }
  const outPath = arg('--out');
  if (outPath) { mkdirSync(dirname(outPath), { recursive: true }); writeFileSync(outPath, JSON.stringify(reading, null, 2) + '\n'); }
  console.log(describe(reading));
  if (reading.level === 'rejected') console.log(`::error::${describe(reading)} — this session was cut off by the plan limit`);
  else if (reading.level === 'critical' || reading.level === 'warn') console.log(`::warning::${describe(reading)}`);
  setOutput({ level: reading.level, utilization: reading.utilization == null ? '' : String(reading.utilization), status: reading.status ?? '' });
  // In a nightly matrix job: a cut-off session wrote nothing, and failing here
  // keeps "Stamp update-log" (if: success()) from marking the tracker fresh.
  if (flag('--fail-on-rejected') && reading.level === 'rejected') process.exitCode = 1;
}

function guardCmd(arg: (n: string) => string | undefined, flag: (n: string) => boolean) {
  const reading = readJson<QuotaReading | null>(arg('--reading') ?? '', null)
    ?? readingFromMessages([], 'missing', new Date().toISOString());
  let slugs: string[] = [];
  try { slugs = JSON.parse(arg('--slugs-json') ?? '[]'); } catch { slugs = []; }
  const trackersDir = arg('--trackers-dir') ?? join(ROOT, 'trackers');
  const intervalOf = (slug: string) => effectiveIntervalDays(
    readJson(join(trackersDir, slug, 'tracker.json'), {}),
    readJson(join(trackersDir, slug, 'data', 'update-log.json'), {}),
  );
  // A hand-picked list is a human decision; report, do not override it.
  const manual = flag('--manual');
  const guarded = manual ? { keep: slugs, skipped: [] as string[] } : applyGuard(slugs, reading.level, intervalOf);
  // The other Max account takes over only where the plan cut the session off,
  // and only for these. Already cut off at the start: the rest would end in a
  // second and turn the night red, which skips its deploy (2026-12-25), so they wait.
  const fallback = process.env.HAS_FALLBACK_TOKEN === 'true'
    ? fallbackSlugs(guarded.keep, limitFrom(process.env.CLAUDE_FALLBACK_NIGHTLY_MAX, FALLBACK_NIGHTLY_MAX), intervalOf)
    : [];
  const onFallback = weeklyPlanSpent(reading) && fallback.length > 0;
  const keep = onFallback ? guarded.keep.filter((s) => fallback.includes(s)) : guarded.keep;
  const skipped = onFallback ? slugs.filter((s) => !fallback.includes(s)) : guarded.skipped;

  const lines = ['## Quota guard', '', `- ${describe(reading)}`, `- Trackers: ${slugs.length} eligible, ${keep.length} kept, ${skipped.length} skipped`];
  if (onFallback) lines.push(`- Running with the other account's Max token: ${keep.join(', ')}`);
  if (skipped.length) lines.push(`- Skipped (${onFallback ? 'not covered by the other account' : `cadence ≥ ${SLOW_INTERVAL_DAYS} d`}): ${skipped.join(', ')}`);
  if (reading.level === 'unknown') lines.push('- No rate_limit_event was read: nothing skipped. See scripts/metrics/quota.ts for the gap.');
  summary(lines);
  console.log(lines.join('\n'));

  if (LEVEL_RANK[reading.level] >= LEVEL_RANK.warn) {
    const action = onFallback
      ? `The nightly runs ${keep.length} topic(s) with the other account's Max token; ${skipped.length} wait for the plan.`
      : skipped.length
      ? `Nightly skips ${skipped.length} slow tracker(s) (cadence ≥ ${SLOW_INTERVAL_DAYS} d): ${skipped.slice(0, 12).join(', ')}${skipped.length > 12 ? '…' : ''}`
      : manual && LEVEL_RANK[reading.level] >= LEVEL_RANK.critical
        ? 'Manual run: the requested trackers run anyway.'
        : `Nightly runs all ${keep.length} tracker(s); slow ones are dropped from ${Math.round(CRITICAL_UTILIZATION * 100)}%.`;
    opsAlert(`⚠️ ${describe(reading)}\n${action}`);
  }
  setOutput({
    slugs_json: JSON.stringify(keep),
    slugs: keep.join(' '),
    has_trackers: keep.length > 0 ? 'true' : 'false',
    skipped: skipped.join(' '),
    fallback_json: JSON.stringify(fallback),
  });
}

/** Alert the ops chat at ≥ warn, with no tracker filtering (the daily canary). */
function alertCmd(arg: (n: string) => string | undefined) {
  const reading = readJson<QuotaReading | null>(arg('--reading') ?? '', null)
    ?? readingFromMessages([], 'missing', new Date().toISOString());
  summary(['## Claude quota', '', `- ${describe(reading)}`]);
  console.log(describe(reading));
  if (LEVEL_RANK[reading.level] >= LEVEL_RANK.warn) {
    opsAlert(`⚠️ ${describe(reading)}\n${arg('--context') ?? ''}`.trim());
  }
}

function recordCmd(arg: (n: string) => string | undefined) {
  const dir = arg('--dir') ?? '';
  const statePath = arg('--state') ?? join(ROOT, 'public', '_metrics', 'quota.json');
  const baselinePath = arg('--baseline') ?? '';
  const baseline = readJson<QuotaReading | null>(baselinePath, null);
  const now = new Date().toISOString();
  const readings: QuotaReading[] = [];
  const walk = (d: string) => {
    if (!d || !existsSync(d)) return;
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.json') && p !== baselinePath) {
        // `<slug>.plan.json` is the primary session. `<slug>.json` is the
        // session that finished the topic: the same one when the other
        // account did not run, the other account's window when it did.
        // Counting both doubles the night, and a cut-off second account can
        // carry a later reset than the primary plan.
        if (!f.endsWith('.plan.json') && existsSync(join(d, f.replace(/\.json$/, '.plan.json')))) continue;
        const r = readJson<QuotaReading | null>(p, null);
        if (r && r.level) readings.push(r);
      }
    }
  };
  walk(dir);
  if (baseline) readings.push(baseline);
  if (readings.length === 0) {
    console.log('::warning::quota: no readings to record (no Claude session wrote an execution file)');
    return;
  }
  const worst = readings.reduce((a, b) => (compareReadings(b, a) > 0 ? b : a));
  const rejected = readings.filter((r) => r.level === 'rejected').map((r) => r.source);
  const state = recordReading(readJson<QuotaStateFile | null>(statePath, null), { ...worst, source: `nightly (${readings.length} sessions)` }, now);
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
  console.log(`[quota] ${readings.length} readings; worst: ${describe(worst)}${rejected.length ? `; rejected: ${rejected.join(', ')}` : ''}`);
  summary(['## Claude quota (nightly)', '', `- ${readings.length} sessions read; worst: ${describe(worst)}`, ...(rejected.length ? [`- **Cut off by the plan limit:** ${rejected.join(', ')}`] : [])]);
  // The guard already alerted on the baseline; only a worsening during the night is news.
  if (LEVEL_RANK[worst.level] >= LEVEL_RANK.warn && (!baseline || (compareReadings(worst, baseline) > 0 && worst.level !== baseline.level))) {
    opsAlert(`⚠️ During the nightly: ${describe(worst)}${rejected.length ? `\nCut off: ${rejected.slice(0, 12).join(', ')}` : ''}`);
  }
}

/** Optional run gate: never fails, writes proceed=true|false. */
function headroomCmd(arg: (n: string) => string | undefined) {
  const reading = readJson<QuotaReading | null>(arg('--reading') ?? '', null)
    ?? readingFromMessages([], 'missing', new Date().toISOString());
  const maxArg = Number(arg('--max'));
  const max = Number.isFinite(maxArg) && maxArg > 0 && maxArg <= 1 ? maxArg : OPTIONAL_RUN_MAX_UTILIZATION;
  const what = arg('--what') ?? 'optional run';
  const v = optionalRunVerdict(reading, max);
  if (v.proceed) console.log(`[quota] ${what}: proceeding — ${v.detail}`);
  else console.log(`${reading.level === 'unknown' ? '::warning::' : '::notice::'}Skipping the ${what}: ${v.detail}`);
  summary(['## Quota headroom', '', `- ${describe(reading)}`, `- ${what}: **${v.proceed ? 'runs' : 'skipped'}** — ${v.detail}`]);
  setOutput({ proceed: String(v.proceed), detail: v.detail.replace(/\n/g, ' ') });
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const flag = (name: string) => args.includes(name);
  if (cmd === 'read') return readCmd(arg, flag);
  if (cmd === 'guard') return guardCmd(arg, flag);
  if (cmd === 'record') return recordCmd(arg);
  if (cmd === 'alert') return alertCmd(arg);
  if (cmd === 'headroom') return headroomCmd(arg);
  console.error('usage: quota.ts read|guard|record|alert|headroom …');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
