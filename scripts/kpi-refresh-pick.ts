#!/usr/bin/env tsx
/**
 * kpi-refresh-pick.ts — which trackers the daily KPI refresh re-verifies (#544).
 *
 * On 2026-12-16, 894 of the 985 KPIs on live trackers (91%) were last verified
 * more than 30 days ago, every one of them dated, none undated. The nightly
 * visited 72 of the 76 live trackers in the previous 14 days, yet only 89 KPI
 * dates moved, on 33 trackers: it spends its turns on events first and reaches
 * the KPI pass with little left. kpi-refresh.yml is a second, KPI-only pass on
 * a few trackers a day; this script decides which ones and which KPIs.
 *
 * Eligible: `status: active`, `temporal: live`, not frozen, with at least one
 * stale KPI (`isStaleKpi`: undated or older than KPI_STALE_DAYS; day counters
 * and `static` KPIs never, not even on a manual run). Skipped:
 *   - trackers whose KPIs were updated within SKIP_RECENT_HOURS (update-log
 *     `sections.kpis.lastRun`, written when a nightly or heavy-scan run
 *     really changed kpis.json): that pass has just had its turn at them,
 *     and a second writer on the same kpis.json hours later is a conflict
 *     waiting. Not the tracker's `lastRun`: the heavy scan stamps it on every
 *     breaking update, so the busiest trackers (iran-conflict,
 *     israel-palestine, trump-presidencies…) were skipped every day while
 *     9 of their 9 KPIs were over 30 days old (data audit 2026-12-19);
 *   - trackers this rotation attempted within COOLDOWN_DAYS (from the state
 *     file), so a tracker whose figures cannot be found does not take a slot
 *     every day.
 * The cooldown shrinks when the rotation runs more trackers than the default
 * (see "Adaptive size" below), and a tracker whose last session ran fewer
 * searches than it had KPIs (`underResearched`) is due again after
 * UNDER_RESEARCHED_RETRY_DAYS with its not-found KPIs not pushed back: on
 * 2026-12-18 mrna-revolution ran 5 searches for 10 KPIs and found none, while
 * climate-solutions ran 9 and found 8, so "not found" after a thin session
 * says more about the session than about the figure. A tracker whose
 * thorough attempt found nothing keeps the full COOLDOWN_DAYS.
 *
 * Adaptive size (self-healing round, 2026-12-19): the number of trackers per
 * run follows the stale-KPI trend (scripts/kpi-refresh-trend.ts chooseCount):
 * KPI_REFRESH_TRACKERS (default 8) is the FLOOR, the run grows by 4 (at most
 * once every 3 days, cap 20) while the share of stale live KPIs is not on
 * course to drop under the alarm threshold within 21 days, and shrinks back
 * once it is. `trim` cuts a raised plan back to the floor when the quota
 * reading leaves no room for it. KPI_REFRESH_ADAPTIVE=off pins the floor.
 *
 * Order: trackers with a KPI that their own newer events contradict
 * (scripts/check-kpi-contradictions.ts, `--contradictions <file>`) first, then
 * the number of stale KPIs, capped at what one run checks
 * (MAX_KPIS_PER_TRACKER), then the oldest stale KPI, then the slug. Every
 * other place goes to the most read tracker instead (`shareSlots`). A
 * contradicted KPI counts as stale whatever its date. Within a tracker the
 * contradicted KPIs go first, then the stalest, except that the ones the
 * previous attempt could not find go last, so a retry starts with figures not
 * yet tried.
 *
 * The rotation never writes update-log.json: its `lastRun` / `lastNightlyRun`
 * drive the cadences, and a KPI pass is not a tracker update.
 *
 * Usage:
 *   KPI_REFRESH_TRACKERS=8 npx tsx scripts/kpi-refresh-pick.ts pick --out plan.json [--slug <slug>] [--now ISO] [--contradictions kpi-contradictions.json]
 *     → GITHUB_OUTPUT: slugs_json, has_trackers, count; a table in the step summary
 *   npx tsx scripts/kpi-refresh-pick.ts trim --plan plan.json --reading probe.json [--quota-state public/_metrics/quota.json]
 *     → after the quota probe: a raised plan goes back to the floor unless the quota has room;
 *       GITHUB_OUTPUT: slugs_json, has_trackers, count
 *   npx tsx scripts/kpi-refresh-pick.ts brief --plan plan.json --slug <slug> --out brief.txt
 *     → the per-tracker KPI list the prompt embeds (through set-output-file.sh)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isStaleKpi, kpiAgeDays } from '../src/lib/kpi-freshness';
import { TRACKER_SLUG_RE } from './lib/triage-plan';
import { collectStaleKpis } from './check-data-freshness';
import { loadContradictions } from './check-kpi-contradictions';
import type { QuotaReading, QuotaStateFile } from './metrics/quota';
import { topicReaders } from './lib/topic-readers';
import {
  SERIES_PATH, chooseCount, computeTrend, cooldownDaysFor, readSeries, trendLine,
  type AdaptiveRecord, type CountDecision, type KpiTrend,
} from './kpi-refresh-trend';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Trackers per run when the repo variable KPI_REFRESH_TRACKERS is unset. */
export const DEFAULT_TRACKERS = 8;
/** Upper bound for KPI_REFRESH_TRACKERS: each one is a Claude session. */
export const MAX_TRACKERS = 20;
/** KPIs one 15-turn session is asked to check. */
export const MAX_KPIS_PER_TRACKER = 10;
/** A tracker whose KPIs a run changed this recently (sections.kpis.lastRun) is left alone. */
export const SKIP_RECENT_HOURS = 24;
/** A tracker with a contradicted KPI is retried after this many days at most. */
export const CONTRADICTED_COOLDOWN_DAYS = 2;
/** A tracker this rotation attempted this recently waits its turn. */
export const COOLDOWN_DAYS = 7;
/** A tracker whose last session ran fewer searches than it had KPIs is due again after this. */
export const UNDER_RESEARCHED_RETRY_DAYS = 2;
/**
 * A raised plan (more trackers than the floor) runs only if the probe shows
 * no utilization figure at or above this: the base run needs < 0.70, a raise
 * spends more of the same window.
 */
export const RAISE_MAX_UTILIZATION = 0.5;
/** The nightly's recorded quota reading counts for a raise while younger than this. */
export const NIGHTLY_READING_MAX_AGE_HOURS = 48;
/** The stale share the freshness alarm reports at (FRESHNESS_KPI_STALE_RATIO there). */
export const KPI_STALE_THRESHOLD = Number(process.env.FRESHNESS_KPI_STALE_RATIO ?? 0.5);
/** Run history kept in the state file. */
export const MAX_RUNS = 60;
export const STATE_PATH = 'public/_metrics/kpi-refresh.json';

const HOUR = 3_600_000;
const DAY = 86_400_000;

// ── State (written by kpi-refresh-check.ts apply, read here) ──

export interface KpiRefreshRun {
  at: string;
  trackers: number;
  checked: number;
  changed: number;
  verified: number;
  notFound: number;
  /** Edits the finalize check refused (no report, no source, bad date, schema). */
  rejected: number;
  /** Report entries the diff does not bear out. */
  mismatches: number;
}

export interface TrackerAttempt {
  lastAttempt: string;
  notFound: string[];
  /** KPIs the session reported on, and how many it changed or verified (accepted). */
  checked?: number;
  found?: number;
  /** The session's own WebSearch / WebFetch counts (from its execution file); null when unknown. */
  searches?: number | null;
  fetches?: number | null;
  /**
   * KPI id → attempts in a row that reported it not found (kpi-refresh-check
   * apply). Two or more make it a candidate for `static: true`, listed in the
   * run's summary; nothing marks it automatically.
   */
  notFoundStreak?: Record<string, number>;
}

export interface KpiRefreshState {
  version: 1;
  updatedAt: string;
  trackers: Record<string, TrackerAttempt>;
  runs: KpiRefreshRun[];
  /** The adaptive size of the last daily run (absent before 2026-12-19 and after manual runs only). */
  adaptive?: AdaptiveRecord;
  /**
   * Tracker → sessions in a row that ended without a structured report
   * (kpi-refresh-check.ts apply). Such a session is not an attempt: it does
   * not stamp `lastAttempt`, up to MAX_LOST_SESSIONS in a row.
   */
  lostSessions?: Record<string, number>;
}

/**
 * Sessions in a row without a structured report that leave a tracker out of
 * the cooldown. The next one is stamped like any attempt, so a tracker whose
 * sessions always die does not hold a slot of the rotation every day.
 */
export const MAX_LOST_SESSIONS = 2;

export function emptyState(): KpiRefreshState {
  return { version: 1, updatedAt: '', trackers: {}, runs: [] };
}

export function readState(path: string): KpiRefreshState {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    if (s && s.version === 1 && s.trackers && typeof s.trackers === 'object' && Array.isArray(s.runs)) return s;
  } catch { /* missing or unreadable: start over */ }
  return emptyState();
}

// ── Plan ──

export interface TrackerInput {
  slug: string;
  config: { status?: string; temporal?: string; frozen?: unknown; catchAll?: boolean };
  /** Parsed kpis.json (anything: validated here). */
  kpis: unknown;
  /**
   * When a run last changed kpis.json: update-log.json `sections.kpis.lastRun`
   * (null when no run has recorded one).
   */
  kpisLastRun: string | null;
}

export interface PlannedKpi {
  id: string;
  label: string;
  value: string;
  source: string;
  lastUpdated: string | null;
  ageDays: number | null;
  /** The previous attempt could not find this one. */
  retry: boolean;
  /** A newer event of the same tracker states a different figure. */
  contradicted?: true;
}

export interface PlannedTracker {
  slug: string;
  staleCount: number;
  /** How many of its KPIs a newer event of the tracker contradicts. */
  contradictedCount?: number;
  oldestAgeDays: number | null;
  kpis: PlannedKpi[];
  /** The previous attempt ran fewer searches than it had KPIs. */
  previousEffort?: { searches: number; checked: number; found: number };
}

/** Why the plan has the size it has (daily runs; absent on a manual one-tracker run). */
export interface PlanAdaptive extends CountDecision {
  adaptive: boolean;
  cooldownDays: number;
  trend: KpiTrend | null;
  trendLine: string | null;
  /** Set by `trim` when the quota left no room for a raised plan. */
  trimmed?: string;
}

export interface Plan {
  generatedAt: string;
  /** UTC date of the run: the only `lastUpdated` the finalize check accepts as "today". */
  date: string;
  count: number;
  /** Trackers with at least one stale KPI before the skips. */
  eligible: number;
  /** Days a tracker waits after an attempt in this run (before per-tracker adjustments). */
  cooldownDays?: number;
  trackers: PlannedTracker[];
  skipped: { recentlyUpdated: string[]; cooldown: string[] };
  adaptive?: PlanAdaptive;
}

export interface PickOptions {
  count: number;
  maxKpis?: number;
  skipHours?: number;
  cooldownDays?: number;
  /** Manual dispatch: this tracker only, skips and cooldown ignored. */
  only?: string;
  /** slug → ids of KPIs the tracker's own newer events contradict (loadContradictions). */
  contradicted?: Map<string, Set<string>>;
  /** slug → visits that read it in 30 days (lib/topic-readers.ts). */
  readers?: ReadonlyMap<string, number>;
}

type RawKpi = { id?: unknown; label?: unknown; value?: unknown; source?: unknown; lastUpdated?: unknown; dayCounter?: unknown; static?: unknown };

function isLive(c: TrackerInput['config']): boolean {
  return c.status === 'active' && (c.temporal ?? 'live') === 'live' && !c.frozen && !c.catchAll;
}

const ageKey = (a: number | null) => (a === null ? Infinity : a);

/** Age of the oldest KPI in the list; null when one is undated. */
function oldestAge(kpis: PlannedKpi[]): number | null {
  const max = Math.max(...kpis.map((k) => ageKey(k.ageDays)));
  return max === Infinity ? null : max;
}

/** The last session ran fewer searches than it had KPIs to check (unknown counts are not held against it). */
export function underResearched(a: TrackerAttempt | undefined): boolean {
  return !!a && typeof a.searches === 'number' && typeof a.checked === 'number' && a.checked > 0 && a.searches < a.checked;
}

/** Days this tracker waits after its last attempt, given the run's base cooldown. */
export function trackerCooldownDays(a: TrackerAttempt | undefined, baseDays: number): number {
  if (!a) return baseDays;
  if (underResearched(a)) return Math.min(baseDays, UNDER_RESEARCHED_RETRY_DAYS);
  // A thorough attempt that found nothing: the figures are hard to find, do
  // not spend a shortened cooldown on them.
  if (a.found === 0 && typeof a.searches === 'number') return Math.max(baseDays, COOLDOWN_DAYS);
  return baseDays;
}

function plannedKpis(t: TrackerInput, now: Date, notFound: Set<string>, all: boolean, contradicted: Set<string> = new Set()): PlannedKpi[] {
  if (!Array.isArray(t.kpis)) return [];
  const out: PlannedKpi[] = [];
  for (const k of t.kpis as RawKpi[]) {
    // Day counters count themselves; a static KPI (a closed period's figure) has nothing newer to find.
    if (!k || typeof k !== 'object' || k.dayCounter || k.static === true || typeof k.id !== 'string') continue;
    const lastUpdated = typeof k.lastUpdated === 'string' ? k.lastUpdated : undefined;
    const wrong = contradicted.has(k.id);
    // A KPI its own tracker's newer events disprove is stale whatever its date.
    if (!all && !wrong && !isStaleKpi({ lastUpdated }, now)) continue;
    out.push({
      id: k.id,
      label: String(k.label ?? ''),
      value: String(k.value ?? ''),
      source: String(k.source ?? ''),
      lastUpdated: lastUpdated ?? null,
      ageDays: kpiAgeDays({ lastUpdated }, now),
      retry: notFound.has(k.id),
      ...(wrong ? { contradicted: true as const } : {}),
    });
  }
  // Contradicted first, then not tried last time, then oldest (undated
  // counts as oldest), then id.
  return out.sort(
    (a, b) =>
      Number(!!b.contradicted) - Number(!!a.contradicted) ||
      Number(a.retry) - Number(b.retry) ||
      ageKey(b.ageDays) - ageKey(a.ageDays) ||
      a.id.localeCompare(b.id),
  );
}

/**
 * The run's places. A figure a newer event contradicts goes first; the rest
 * alternate between the stalest tracker and the most read one, so what people
 * open is not wrong for weeks and what nobody opens still gets its turn.
 */
export function shareSlots(candidates: readonly PlannedTracker[], readers: ReadonlyMap<string, number>, count: number): PlannedTracker[] {
  const reads = (t: PlannedTracker) => readers.get(t.slug) ?? 0;
  const wrong = candidates.filter((t) => (t.contradictedCount ?? 0) > 0);
  const stalest = candidates.filter((t) => !wrong.includes(t));
  const read = stalest.filter((t) => reads(t) > 0).sort((a, b) => reads(b) - reads(a));
  const picked = new Set(wrong);
  for (let turn = 0; picked.size < Math.min(count, candidates.length); turn++) {
    const next = (turn % 2 ? read : stalest).find((t) => !picked.has(t));
    if (next) picked.add(next);
  }
  return [...picked].slice(0, count);
}

export function planRefresh(inputs: TrackerInput[], state: KpiRefreshState, now: Date, opts: PickOptions): Plan {
  const maxKpis = opts.maxKpis ?? MAX_KPIS_PER_TRACKER;
  const skipMs = (opts.skipHours ?? SKIP_RECENT_HOURS) * HOUR;
  const plan: Plan = {
    generatedAt: now.toISOString(),
    date: now.toISOString().slice(0, 10),
    count: opts.count,
    eligible: 0,
    trackers: [],
    skipped: { recentlyUpdated: [], cooldown: [] },
  };

  const eligible: { t: TrackerInput; stale: PlannedKpi[]; kpis: PlannedKpi[]; attempt?: TrackerAttempt }[] = [];
  for (const t of inputs) {
    if (opts.only && t.slug !== opts.only) continue;
    if (!isLive(t.config)) continue;
    const attempt = state.trackers[t.slug];
    // After a thin session its not-found KPIs were barely tried: they are not pushed back.
    const notFound = new Set(underResearched(attempt) ? [] : attempt?.notFound ?? []);
    const wrong = opts.contradicted?.get(t.slug);
    // A manual run on one tracker checks its oldest KPIs even when none is stale yet.
    const stale = plannedKpis(t, now, notFound, false, wrong);
    const kpis = stale.length || !opts.only ? stale : plannedKpis(t, now, notFound, true, wrong);
    if (!kpis.length) continue;
    eligible.push({ t, stale, kpis, attempt });
  }
  plan.eligible = eligible.length;
  // More trackers per run than the default would empty a 7-day pool in under
  // a week: the cooldown shrinks with the size (cooldownDaysFor).
  const baseCooldown = opts.cooldownDays
    ?? (opts.count > DEFAULT_TRACKERS ? cooldownDaysFor(opts.count, plan.eligible, COOLDOWN_DAYS) : COOLDOWN_DAYS);
  plan.cooldownDays = baseCooldown;

  const candidates: PlannedTracker[] = [];
  for (const { t, stale, kpis, attempt } of eligible) {
    if (!opts.only) {
      const kpisRun = t.kpisLastRun ? Date.parse(t.kpisLastRun) : NaN;
      if (!Number.isNaN(kpisRun) && now.getTime() - kpisRun < skipMs) {
        plan.skipped.recentlyUpdated.push(t.slug);
        continue;
      }
      const last = Date.parse(attempt?.lastAttempt ?? '');
      // A KPI a newer event of the tracker contradicts is wrong now, not merely
      // old: it waits at most CONTRADICTED_COOLDOWN_DAYS, not the full cooldown.
      const cooldown = stale.some((k) => k.contradicted)
        ? Math.min(CONTRADICTED_COOLDOWN_DAYS, trackerCooldownDays(attempt, baseCooldown))
        : trackerCooldownDays(attempt, baseCooldown);
      if (!Number.isNaN(last) && now.getTime() - last < cooldown * DAY) {
        plan.skipped.cooldown.push(t.slug);
        continue;
      }
    }
    const contradictedCount = stale.filter((k) => k.contradicted).length;
    candidates.push({
      slug: t.slug,
      staleCount: stale.length,
      ...(contradictedCount ? { contradictedCount } : {}),
      oldestAgeDays: oldestAge(kpis),
      kpis: kpis.slice(0, maxKpis),
      ...(underResearched(attempt)
        ? { previousEffort: { searches: attempt!.searches as number, checked: attempt!.checked as number, found: attempt!.found ?? 0 } }
        : {}),
    });
  }

  candidates.sort(
    (a, b) =>
      Number((b.contradictedCount ?? 0) > 0) - Number((a.contradictedCount ?? 0) > 0) ||
      Math.min(b.staleCount, maxKpis) - Math.min(a.staleCount, maxKpis) ||
      ageKey(b.oldestAgeDays) - ageKey(a.oldestAgeDays) ||
      a.slug.localeCompare(b.slug),
  );
  plan.trackers = shareSlots(candidates, opts.readers ?? new Map(), opts.count);
  return plan;
}

/** The KPI list for one tracker's prompt. */
export function renderBrief(t: PlannedTracker): string {
  const lines = [`KPIS TO CHECK (${t.kpis.length}; the stalest first, check them in this order):`];
  if (t.previousEffort) {
    lines.unshift(
      `THE PREVIOUS ATTEMPT ran ${t.previousEffort.searches} WebSearch queries for ${t.previousEffort.checked} KPIs and ` +
        `confirmed ${t.previousEffort.found}. Its "not found" KPIs were barely looked for: give every KPI below its own ` +
        'searches and fetch a page before you call it not found.',
      '',
    );
  }
  for (const k of t.kpis) {
    const when = k.lastUpdated === null ? 'never dated' : `last verified ${k.lastUpdated.slice(0, 10)} (${k.ageDays} days ago)`;
    lines.push(
      `- id "${k.id}" — ${k.label} — value "${k.value}" — source "${k.source}" — ${when}` +
        (k.contradicted ? ' — a newer event of this tracker states a different figure: check it first' : '') +
        (k.retry ? ' — not found by the previous attempt' : ''),
    );
  }
  return lines.join('\n') + '\n';
}

/** KPI_REFRESH_TRACKERS, or the default with a warning when it is not a sane integer. */
export function trackerCount(raw: string | undefined): { count: number; warning?: string } {
  if (raw === undefined || raw.trim() === '') return { count: DEFAULT_TRACKERS };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TRACKERS) {
    return { count: DEFAULT_TRACKERS, warning: `KPI_REFRESH_TRACKERS="${raw}" is not an integer from 1 to ${MAX_TRACKERS}; using ${DEFAULT_TRACKERS}` };
  }
  return { count: n };
}

/** KPI_REFRESH_ADAPTIVE: anything but off/false/0/no leaves the adaptive size on. */
export function adaptiveEnabled(raw: string | undefined): boolean {
  return !/^\s*(off|false|0|no)\s*$/i.test(raw ?? '');
}

/**
 * Today's size and why: the floor from KPI_REFRESH_TRACKERS, the trend from
 * the KPIs as they are now plus the freshness series (for the 3-day change),
 * and the previous decision from the state file.
 */
export function decideSize(args: {
  floor: number;
  adaptive: boolean;
  state: KpiRefreshState;
  trend: KpiTrend | null;
  now: Date;
}): PlanAdaptive {
  const d = chooseCount({ floor: args.floor, previous: args.state.adaptive ?? null, trend: args.trend, now: args.now, adaptive: args.adaptive });
  return { ...d, adaptive: args.adaptive, cooldownDays: COOLDOWN_DAYS, trend: args.trend, trendLine: args.trend ? trendLine(args.trend) : null };
}

/**
 * May a plan larger than the floor run? Only on a probe that reads `ok` with
 * no figure at or above RAISE_MAX_UTILIZATION, and while the nightly's last
 * recorded reading (public/_metrics/quota.json, if younger than
 * NIGHTLY_READING_MAX_AGE_HOURS) is not in the warning band or worse. The
 * base run's own gate (quota.ts headroom, < 0.70) has already passed.
 */
export function raiseAllowed(
  probe: Pick<QuotaReading, 'level' | 'utilization'> | null,
  nightly: Pick<QuotaReading, 'level' | 'utilization' | 'observedAt'> | null,
  now: Date,
): { allowed: boolean; detail: string } {
  if (!probe || probe.level !== 'ok') return { allowed: false, detail: `quota probe reads ${probe?.level ?? 'nothing'}` };
  if (probe.utilization != null && probe.utilization >= RAISE_MAX_UTILIZATION) {
    return { allowed: false, detail: `Max window at ${Math.round(probe.utilization * 100)} % (a raised run needs under ${Math.round(RAISE_MAX_UTILIZATION * 100)} %)` };
  }
  if (nightly && now.getTime() - Date.parse(nightly.observedAt) < NIGHTLY_READING_MAX_AGE_HOURS * HOUR) {
    if (nightly.level === 'warn' || nightly.level === 'critical' || nightly.level === 'rejected') {
      return { allowed: false, detail: `the nightly's last reading was ${nightly.level}${nightly.utilization != null ? ` (${Math.round(nightly.utilization * 100)} %)` : ''}` };
    }
    if (nightly.utilization != null && nightly.utilization >= RAISE_MAX_UTILIZATION) {
      return { allowed: false, detail: `the nightly's last reading was ${Math.round(nightly.utilization * 100)} %` };
    }
  }
  return { allowed: true, detail: 'quota below the warning band' };
}

/** Cut a raised plan back to the floor when the quota has no room for it. */
export function trimPlan(plan: Plan, verdict: { allowed: boolean; detail: string }): Plan {
  const a = plan.adaptive;
  if (!a || verdict.allowed || plan.trackers.length <= a.floor) return plan;
  return {
    ...plan,
    trackers: plan.trackers.slice(0, a.floor),
    adaptive: { ...a, trimmed: `${plan.trackers.length} → ${a.floor} trackers: ${verdict.detail}` },
  };
}

/**
 * When a run last changed kpis.json, from an update-log: `sections.kpis.lastRun`
 * (nightly-run-report.ts and the heavy scan's act job write it only for the
 * sections a run really changed). Null when absent or not a date.
 */
export function kpisLastRunOf(log: unknown): string | null {
  const v = (log as { sections?: { kpis?: { lastRun?: unknown } | string } } | null)?.sections?.kpis;
  const at = v && typeof v === 'object' ? v.lastRun : undefined;
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
}

// ── I/O ──

export function loadInputs(root: string = ROOT): TrackerInput[] {
  const dir = join(root, 'trackers');
  const out: TrackerInput[] = [];
  for (const slug of readdirSync(dir).sort()) {
    let config: TrackerInput['config'];
    try {
      config = JSON.parse(readFileSync(join(dir, slug, 'tracker.json'), 'utf8'));
    } catch {
      continue;
    }
    let kpis: unknown = [];
    try { kpis = JSON.parse(readFileSync(join(dir, slug, 'data', 'kpis.json'), 'utf8')); } catch { /* no KPIs */ }
    let kpisLastRun: string | null = null;
    try {
      const log = JSON.parse(readFileSync(join(dir, slug, 'data', 'update-log.json'), 'utf8'));
      kpisLastRun = kpisLastRunOf(log);
    } catch { /* never run */ }
    out.push({ slug, config, kpis, kpisLastRun });
  }
  return out;
}

function setOutput(pairs: Record<string, string>) {
  const out = process.env.GITHUB_OUTPUT;
  if (!out) return;
  appendFileSync(out, Object.entries(pairs).map(([k, v]) => `${k}=${v}\n`).join(''));
}

function summary(text: string) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) appendFileSync(f, text);
}

export function renderPlanSummary(plan: Plan): string {
  const lines = [
    '## KPI refresh — pick',
    '',
    `- Live trackers with stale KPIs: **${plan.eligible}**; picked **${plan.trackers.length}** of ${plan.count}`,
    `- Skipped, updated in the last ${SKIP_RECENT_HOURS} h: ${plan.skipped.recentlyUpdated.length}` +
      (plan.skipped.recentlyUpdated.length ? ` (${plan.skipped.recentlyUpdated.join(', ')})` : ''),
    `- Skipped, attempted in the last ${plan.cooldownDays ?? COOLDOWN_DAYS} days ` +
      `(${UNDER_RESEARCHED_RETRY_DAYS} after a session with fewer searches than KPIs): ${plan.skipped.cooldown.length}` +
      (plan.skipped.cooldown.length ? ` (${plan.skipped.cooldown.join(', ')})` : ''),
  ];
  const a = plan.adaptive;
  if (a) {
    lines.push(
      `- Size: **${a.count}** trackers (floor ${a.floor}, cap ${Math.max(a.floor, MAX_TRACKERS)}; ${a.adaptive ? a.direction : 'adaptive off'}) — ${a.reason}`,
      ...(a.trendLine ? [`- Stale KPIs: ${a.trendLine}`] : []),
      ...(a.trimmed ? [`- **Trimmed for quota:** ${a.trimmed}`] : []),
    );
  }
  lines.push('');
  if (plan.trackers.length) {
    lines.push('| Tracker | Stale KPIs | Oldest | Checking |', '|---|---|---|---|');
    for (const t of plan.trackers) {
      lines.push(`| ${t.slug} | ${t.staleCount}${t.contradictedCount ? ` (${t.contradictedCount} contradicted)` : ''} | ${t.oldestAgeDays === null ? 'undated' : `${t.oldestAgeDays}d`} | ${t.kpis.length} |`);
    }
  }
  return lines.join('\n') + '\n\n';
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

  if (cmd === 'pick') {
    const out = arg('--out');
    if (!out) { console.error('usage: kpi-refresh-pick.ts pick --out <plan.json> [--slug <slug>] [--now ISO]'); process.exit(2); }
    const only = arg('--slug')?.trim() || undefined;
    if (only && (!TRACKER_SLUG_RE.test(only) || !existsSync(join(ROOT, 'trackers', only, 'tracker.json')))) {
      console.error('::error::tracker_slug must be an existing tracker slug [a-z0-9-]');
      process.exit(1);
    }
    const { count: floor, warning } = trackerCount(process.env.KPI_REFRESH_TRACKERS);
    if (warning) console.log(`::warning::${warning}`);
    const now = arg('--now') ? new Date(arg('--now')!) : new Date();
    const state = readState(join(ROOT, STATE_PATH));
    let size: PlanAdaptive | undefined;
    if (!only) {
      let trend: KpiTrend | null = null;
      try {
        const k = collectStaleKpis(now, ROOT);
        const series = readSeries(join(ROOT, SERIES_PATH), KPI_STALE_THRESHOLD);
        trend = computeTrend(series.points, { live: k.liveCount, stale: k.stale.length, freshAges: k.freshAges ?? [] }, state.runs, now, KPI_STALE_THRESHOLD);
      } catch (err) {
        console.log(`::warning::kpi-refresh: no freshness trend (${(err as Error).message}); keeping the current size`);
      }
      size = decideSize({ floor, adaptive: adaptiveEnabled(process.env.KPI_REFRESH_ADAPTIVE), state, trend, now });
      console.log(`[kpi-refresh] size ${size.count} (floor ${floor}, ${size.direction}): ${size.reason}`);
    }
    // Fresh from check-kpi-contradictions.ts in the same job (--contradictions),
    // or the nightly's committed copy; none = no contradiction ordering.
    const contradicted = loadContradictions(arg('--contradictions') ?? undefined);
    if (contradicted.size) console.log(`[kpi-refresh] ${[...contradicted.values()].reduce((n, x) => n + x.size, 0)} contradicted KPI(s) on ${contradicted.size} tracker(s) go first`);
    const plan = planRefresh(loadInputs(), state, now, { count: size?.count ?? floor, only, contradicted, readers: topicReaders(ROOT) });
    if (size) plan.adaptive = { ...size, cooldownDays: plan.cooldownDays ?? COOLDOWN_DAYS };
    if (only && !plan.trackers.length) {
      console.error(`::error::${only} is not an active live tracker with KPIs to check`);
      process.exit(1);
    }
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(plan, null, 2) + '\n');
    const slugs = plan.trackers.map((t) => t.slug);
    console.log(`[kpi-refresh] ${plan.eligible} live trackers with stale KPIs; picked ${slugs.length}: ${slugs.join(' ') || 'none'}`);
    summary(renderPlanSummary(plan));
    setOutput({ slugs_json: JSON.stringify(slugs), has_trackers: String(slugs.length > 0), count: String(slugs.length) });
    return;
  }

  if (cmd === 'trim') {
    const planPath = arg('--plan');
    if (!planPath) { console.error('usage: kpi-refresh-pick.ts trim --plan <plan.json> --reading <probe.json> [--quota-state f] [--now ISO]'); process.exit(2); }
    const readJson = <T>(p: string | undefined): T | null => {
      if (!p || !existsSync(p)) return null;
      try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; }
    };
    const plan = readJson<Plan>(planPath);
    if (!plan) { console.error(`::error::kpi-refresh: cannot read the plan ${planPath}`); process.exit(1); }
    const now = arg('--now') ? new Date(arg('--now')!) : new Date();
    const verdict = raiseAllowed(
      readJson<QuotaReading>(arg('--reading')),
      readJson<QuotaStateFile>(arg('--quota-state') ?? join(ROOT, 'public', '_metrics', 'quota.json'))?.latest ?? null,
      now,
    );
    const trimmed = trimPlan(plan, verdict);
    if (trimmed !== plan) {
      writeFileSync(planPath, JSON.stringify(trimmed, null, 2) + '\n');
      console.log(`::notice::KPI refresh trimmed ${trimmed.adaptive!.trimmed}`);
      summary(`- **KPI refresh trimmed for quota:** ${trimmed.adaptive!.trimmed}\n\n`);
    } else if (plan.adaptive && plan.trackers.length > plan.adaptive.floor) {
      console.log(`[kpi-refresh] raised plan of ${plan.trackers.length} runs: ${verdict.detail}`);
    }
    const slugs = trimmed.trackers.map((t) => t.slug);
    setOutput({ slugs_json: JSON.stringify(slugs), has_trackers: String(slugs.length > 0), count: String(slugs.length) });
    return;
  }

  if (cmd === 'brief') {
    const planPath = arg('--plan');
    const slug = arg('--slug');
    const out = arg('--out');
    if (!planPath || !slug || !out) { console.error('usage: kpi-refresh-pick.ts brief --plan <plan.json> --slug <slug> --out <file>'); process.exit(2); }
    const plan: Plan = JSON.parse(readFileSync(planPath, 'utf8'));
    const t = plan.trackers.find((x) => x.slug === slug);
    if (!t) { console.error(`::error::${slug} is not in the plan`); process.exit(1); }
    writeFileSync(out, renderBrief(t));
    return;
  }

  console.error('usage: kpi-refresh-pick.ts pick|trim|brief …');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
