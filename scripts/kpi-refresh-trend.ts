/**
 * kpi-refresh-trend.ts — is the stale-KPI share coming down by itself, and
 * what should the KPI rotation do about it (#544, self-healing round).
 *
 * The freshness alarm (scripts/check-data-freshness.ts) fired the same text
 * every day from early December: 98 % of live KPIs older than 30 days, then
 * 91 %, then 86 %, while the KPI rotation (kpi-refresh.yml) was fixing it at
 * a few dozen KPIs a day. An alarm that says the same thing while the remedy
 * is visibly working stops being read. This module gives both workflows the
 * same view of the trend:
 *
 *   - a daily series (public/_metrics/freshness.json, last SERIES_DAYS days)
 *     that the freshness check writes;
 *   - a projection of the day the share drops under the alarm threshold at
 *     the current pace. "Pace" is measured, not extrapolated from the share:
 *     the KPIs re-verified in the last THROUGHPUT_WINDOW_DAYS (their own
 *     `lastUpdated`), per day. The projection then ages every fresh KPI
 *     forward, because a KPI verified today is stale again in 31 days unless
 *     somebody re-checks it: a straight line through the share would promise
 *     a date the fleet never reaches;
 *   - `chooseCount`: the rotation's trackers per run, raised stepwise while
 *     the projection is too far away and lowered back once it is on track;
 *   - `decideKpiAlarm`: silent while the share falls fast enough, an alert
 *     when the healing stalls.
 *
 * Pure, except the small readers at the bottom; the clock is passed in.
 */
import { readFileSync } from 'node:fs';
import { KPI_STALE_DAYS } from '../src/lib/kpi-freshness';

export const SERIES_PATH = 'public/_metrics/freshness.json';
/** Points kept in the series. */
export const SERIES_DAYS = 60;
/** KPIs re-verified within this many days measure the current pace. */
export const THROUGHPUT_WINDOW_DAYS = 7;
/** How far ahead the projection looks before it says "not at this pace". */
export const PROJECTION_HORIZON_DAYS = 120;

/** Rotation: the projection the raise aims for, and the one where it relaxes. */
export const TARGET_DAYS = 21;
export const ON_TRACK_DAYS = 14;
/** Rotation: trackers added or removed per decision, and the hard ceiling. */
export const COUNT_STEP = 4;
export const COUNT_CAP = 20;
/**
 * Rotation: days between two raises. The pace is a 7-day measure, so a raise
 * shows in it only over the following days; raising every day would reach the
 * cap before the first raise was visible.
 */
export const RAISE_EVERY_DAYS = 3;
/** Below the threshold, step down only while the 30-day projection keeps this margin. */
export const RELAX_MARGIN = 0.05;

/** Alarm: silent while the projection is within this many days. */
export const HEALING_DAYS = 30;
/** Alarm: the projection slipping past this many days is a failure to heal. */
export const SLIPPED_DAYS = 45;
/** Alarm: no rotation run recorded for this long means it failed or was skipped twice. */
export const ROTATION_SILENCE_HOURS = 60;

const DAY = 86_400_000;

// ── Series ──

export interface FreshnessPoint {
  /** UTC date of the reading. */
  date: string;
  /** When it was taken. */
  at: string;
  /** KPIs on active live trackers, day counters excluded. */
  live: number;
  /** Of those, older than KPI_STALE_DAYS or undated. */
  stale: number;
  undated: number;
  /** stale / live, 0-1, four decimals. */
  share: number;
  /** Distinct KPIs whose lastUpdated is within THROUGHPUT_WINDOW_DAYS; absent on points rebuilt from logs. */
  reVerified7d?: number;
  /** `check` = written by the freshness check; `run-log` = rebuilt from a past run's log. */
  source: 'check' | 'run-log';
}

export interface KpiAlarmRecord {
  state: KpiAlarmState | null;
  /** UTC date of the last ops alert about the KPI share (at most one a day). */
  lastAlertDate: string | null;
  /** When the share was last seen under the threshold and #544 closed. */
  recoveredAt: string | null;
}

export interface FreshnessSeries {
  version: 1;
  updatedAt: string;
  threshold: number;
  points: FreshnessPoint[];
  trend: KpiTrend | null;
  alarm: KpiAlarmRecord;
}

export function emptySeries(threshold: number): FreshnessSeries {
  return { version: 1, updatedAt: '', threshold, points: [], trend: null, alarm: { state: null, lastAlertDate: null, recoveredAt: null } };
}

export function readSeries(path: string, threshold: number): FreshnessSeries {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    if (s && s.version === 1 && Array.isArray(s.points)) {
      return {
        ...emptySeries(threshold),
        ...s,
        threshold,
        alarm: { ...emptySeries(threshold).alarm, ...(s.alarm ?? {}) },
      };
    }
  } catch { /* missing or unreadable: start over */ }
  return emptySeries(threshold);
}

const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

export function makePoint(now: Date, live: number, stale: number, undated: number, reVerified7d?: number): FreshnessPoint {
  return {
    date: now.toISOString().slice(0, 10),
    at: now.toISOString(),
    live,
    stale,
    undated,
    share: live > 0 ? round4(stale / live) : 0,
    ...(reVerified7d === undefined ? {} : { reVerified7d }),
    source: 'check',
  };
}

/** One point per UTC date (a later reading replaces an earlier one), oldest first, last SERIES_DAYS days. */
export function upsertPoint(points: FreshnessPoint[], p: FreshnessPoint): FreshnessPoint[] {
  const cutoff = new Date(Date.parse(`${p.date}T00:00:00Z`) - (SERIES_DAYS - 1) * DAY).toISOString().slice(0, 10);
  return [...points.filter((x) => x.date !== p.date), p]
    .filter((x) => x.date >= cutoff)
    .sort((a, b) => a.date.localeCompare(b.date));
}

const dateMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** The point `days` before `date`, or the closest earlier one within a day of it. */
export function pointDaysBefore(points: FreshnessPoint[], date: string, days: number): FreshnessPoint | null {
  const target = dateMs(date) - days * DAY;
  let best: FreshnessPoint | null = null;
  for (const p of points) {
    const t = dateMs(p.date);
    if (t <= target && t >= target - DAY && (!best || t > dateMs(best.date))) best = p;
  }
  return best;
}

/**
 * Least-squares slope of the share, per day, over the points of the last
 * `windowDays`. A jump of more than 5 % in `live` (trackers archived or added)
 * starts the window again, so a change of denominator is not read as pace.
 * Null with fewer than three points.
 */
export function shareSlope(points: FreshnessPoint[], date: string, windowDays = THROUGHPUT_WINDOW_DAYS): number | null {
  const from = dateMs(date) - windowDays * DAY;
  let pts = points.filter((p) => dateMs(p.date) >= from && dateMs(p.date) <= dateMs(date));
  for (let i = pts.length - 1; i > 0; i--) {
    if (Math.abs(pts[i].live - pts[i - 1].live) / Math.max(pts[i - 1].live, 1) > 0.05) { pts = pts.slice(i); break; }
  }
  if (pts.length < 3) return null;
  const xs = pts.map((p) => (dateMs(p.date) - dateMs(pts[0].date)) / DAY);
  const ys = pts.map((p) => p.share);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (den === 0) return null;
  return xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / den;
}

// ── Projection ──

export interface KpiAgeProfile {
  live: number;
  stale: number;
  /** Age in days of every KPI that is not stale today (dated, ≤ KPI_STALE_DAYS). */
  freshAges: number[];
}

/** Distinct KPIs re-verified in the last `windowDays`, per day. */
export function reVerifiedPerDay(profile: KpiAgeProfile, windowDays = THROUGHPUT_WINDOW_DAYS): number {
  return profile.freshAges.filter((a) => a < windowDays).length / windowDays;
}

/**
 * Stale share `t` days from now if `perDay` stale KPIs keep being re-verified
 * every day: today's fresh KPIs age out on schedule, and a KPI verified on day
 * s is fresh until day s + KPI_STALE_DAYS. Re-verifying a KPI that was still
 * fresh is not counted twice (the pace is measured in distinct KPIs).
 */
export function projectedShare(profile: KpiAgeProfile, perDay: number, t: number): number {
  if (profile.live <= 0) return 0;
  const stillFresh = profile.freshAges.filter((a) => a + t <= KPI_STALE_DAYS).length;
  const added = perDay * Math.min(t, KPI_STALE_DAYS + 1);
  const fresh = Math.min(profile.live, stillFresh + added);
  return 1 - fresh / profile.live;
}

/** First day (0 = today) the share is under `threshold`, or null within the horizon. */
export function daysToThreshold(profile: KpiAgeProfile, perDay: number, threshold: number): number | null {
  for (let t = 0; t <= PROJECTION_HORIZON_DAYS; t++) if (projectedShare(profile, perDay, t) < threshold) return t;
  return null;
}

/** KPIs re-verified per day that would put the share under `threshold` within `days`. */
export function requiredPerDay(profile: KpiAgeProfile, threshold: number, days: number): number {
  let lo = 0;
  let hi = Math.max(1, profile.live);
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const d = daysToThreshold(profile, mid, threshold);
    if (d !== null && d <= days) hi = mid; else lo = mid;
  }
  return Math.ceil(hi * 10) / 10;
}

// ── Trend ──

export interface RotationRun {
  at: string;
  trackers: number;
  checked: number;
  changed: number;
  verified: number;
  notFound?: number;
}

export interface KpiTrend {
  date: string;
  live: number;
  stale: number;
  share: number;
  threshold: number;
  belowThreshold: boolean;
  /** Share now minus share 3 / 7 days ago (fraction); null without that point. */
  change3d: number | null;
  change7d: number | null;
  /** Least-squares slope of the share per day over the last 7 days; null with < 3 points. */
  slopePerDay: number | null;
  /** Distinct KPIs re-verified per day over the last 7 days, by anyone. */
  reVerifiedPerDay: number;
  /** KPIs the rotation re-verified per day over the last 7 days (its own runs); null without runs. */
  rotationPerDay: number | null;
  /** Days from `date` until the share is under the threshold at this pace; null = not within the horizon. */
  projectedDays: number | null;
  projectedDate: string | null;
  /** Share in 30 days at this pace. */
  share30: number;
  /** Pace that would reach the threshold within TARGET_DAYS. */
  neededPerDay: number;
}

export function rotationPerDay(runs: RotationRun[], now: Date, windowDays = THROUGHPUT_WINDOW_DAYS): number | null {
  const from = now.getTime() - windowDays * DAY;
  const recent = runs.filter((r) => Date.parse(r.at) > from && Date.parse(r.at) <= now.getTime());
  if (!runs.length) return null;
  return recent.reduce((n, r) => n + r.changed + r.verified, 0) / windowDays;
}

export function computeTrend(
  points: FreshnessPoint[], profile: KpiAgeProfile, runs: RotationRun[], now: Date, threshold: number,
): KpiTrend {
  const date = now.toISOString().slice(0, 10);
  const share = profile.live > 0 ? profile.stale / profile.live : 0;
  const withToday = upsertPoint(points, makePoint(now, profile.live, profile.stale, 0));
  const ago = (d: number) => pointDaysBefore(withToday, date, d);
  const p3 = ago(3);
  const p7 = ago(7);
  const perDay = reVerifiedPerDay(profile);
  const projectedDays = share < threshold ? 0 : daysToThreshold(profile, perDay, threshold);
  return {
    date,
    live: profile.live,
    stale: profile.stale,
    share: round4(share),
    threshold,
    belowThreshold: share < threshold,
    change3d: p3 ? round4(share - p3.share) : null,
    change7d: p7 ? round4(share - p7.share) : null,
    slopePerDay: (() => { const s = shareSlope(withToday, date); return s === null ? null : round4(s); })(),
    reVerifiedPerDay: Math.round(perDay * 10) / 10,
    rotationPerDay: (() => { const r = rotationPerDay(runs, now); return r === null ? null : Math.round(r * 10) / 10; })(),
    projectedDays,
    projectedDate: projectedDays === null ? null : new Date(dateMs(date) + projectedDays * DAY).toISOString().slice(0, 10),
    share30: round4(projectedShare(profile, perDay, 30)),
    neededPerDay: requiredPerDay(profile, threshold, TARGET_DAYS),
  };
}

// ── Adaptive rotation size ──

export interface AdaptiveRecord {
  /** Trackers per run the trend asked for (before any quota trim). */
  count: number;
  /** When `count` last changed. */
  changedAt: string;
  reason: string;
  /** Trackers that actually ran (after the quota trim and the pool). */
  ran?: number;
}

export interface CountDecision {
  count: number;
  floor: number;
  direction: 'up' | 'down' | 'hold';
  reason: string;
  changedAt: string;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;

/**
 * Trackers for today's run. `floor` is KPI_REFRESH_TRACKERS (or the default):
 * the rotation never goes below it and never above COUNT_CAP. Raised by
 * COUNT_STEP when the share is over the threshold and the projection is more
 * than TARGET_DAYS away (or the share did not fall in 3 days), at most once
 * every RAISE_EVERY_DAYS; lowered by COUNT_STEP once the projection is within
 * ON_TRACK_DAYS, or under the threshold with RELAX_MARGIN to spare in 30 days.
 */
export function chooseCount(args: {
  floor: number;
  previous: AdaptiveRecord | null;
  trend: KpiTrend | null;
  now: Date;
  adaptive: boolean;
}): CountDecision {
  const { floor, previous, trend, now } = args;
  const nowIso = now.toISOString();
  const cap = Math.max(floor, COUNT_CAP);
  const base = Math.min(cap, Math.max(floor, previous?.count ?? floor));
  const keep = (direction: CountDecision['direction'], count: number, reason: string): CountDecision => ({
    count, floor, direction, reason,
    changedAt: count !== (previous?.count ?? floor) || !previous ? nowIso : previous.changedAt,
  });
  if (!args.adaptive) return keep('hold', floor, 'adaptive rotation off (KPI_REFRESH_ADAPTIVE=off): fixed at the floor');
  if (!trend) return keep('hold', base, 'no freshness trend yet: keeping the current size');

  const proj = trend.projectedDays === null ? `not within ${PROJECTION_HORIZON_DAYS} days` : `in ${trend.projectedDays} days`;
  const notFalling = trend.change3d !== null && trend.change3d >= 0;
  const behind = !trend.belowThreshold && (trend.projectedDays === null || trend.projectedDays > TARGET_DAYS || notFalling);
  const onTrack = trend.belowThreshold
    ? trend.share30 < trend.threshold - RELAX_MARGIN
    : trend.projectedDays !== null && trend.projectedDays <= ON_TRACK_DAYS && !notFalling;

  if (behind) {
    const why = notFalling
      ? `share did not fall in 3 days (${pct(trend.share - trend.change3d!)} → ${pct(trend.share)})`
      : `under ${pct(trend.threshold)} ${proj} at ${trend.reVerifiedPerDay} KPIs/day (target ${TARGET_DAYS} days needs ${trend.neededPerDay}/day)`;
    if (base >= cap) return keep('hold', base, `${why}; already at the cap of ${cap}`);
    const sinceChange = previous ? (now.getTime() - Date.parse(previous.changedAt)) / DAY : Infinity;
    const lastWasRaise = previous ? previous.count > floor : false;
    if (lastWasRaise && sinceChange < RAISE_EVERY_DAYS) {
      return keep('hold', base, `${why}; raised ${Math.floor(sinceChange)} day(s) ago, waiting ${RAISE_EVERY_DAYS} days for the 7-day pace to show it`);
    }
    return keep('up', Math.min(cap, base + COUNT_STEP), `${why}: raised ${base} → ${Math.min(cap, base + COUNT_STEP)}`);
  }
  if (onTrack && base > floor) {
    const why = trend.belowThreshold
      ? `share ${pct(trend.share)}, ${pct(trend.share30)} in 30 days at this pace`
      : `under ${pct(trend.threshold)} ${proj}`;
    return keep('down', Math.max(floor, base - COUNT_STEP), `${why}: lowered ${base} → ${Math.max(floor, base - COUNT_STEP)}`);
  }
  return keep('hold', base, trend.belowThreshold
    ? `share ${pct(trend.share)} is under ${pct(trend.threshold)}`
    : `under ${pct(trend.threshold)} ${proj} at ${trend.reVerifiedPerDay} KPIs/day`);
}

/**
 * Cooldown between two attempts at the same tracker. Seven days at the
 * default size; with more trackers per run the pool of trackers with stale
 * KPIs (69 on 2026-12-19) would run dry in under a week, so the cooldown
 * shrinks to eligible / count days, never under 3.
 */
export function cooldownDaysFor(count: number, eligible: number, max = 7, min = 3): number {
  if (count <= 0 || eligible <= 0) return max;
  return Math.max(min, Math.min(max, Math.floor(eligible / count)));
}

// ── Alarm ──

export type KpiAlarmState = 'ok' | 'healing' | 'watch' | 'failing';

export interface KpiAlarmDecision {
  state: KpiAlarmState;
  /** Why it is failing (empty unless `failing`). */
  reasons: string[];
  /** Send the ops alert and the #544 comment now (failing, not yet today). */
  notify: boolean;
  /** The share is under the threshold: #544 can be closed. */
  recovered: boolean;
}

/**
 * Silent while the share falls fast enough: `healing` (under the threshold
 * within HEALING_DAYS) or `watch` (within SLIPPED_DAYS, rotation still
 * raising). `failing` — and one alert a day — when the share rose or stayed
 * flat over 3 days, the rotation updated nothing on its last two runs or has
 * recorded no run for ROTATION_SILENCE_HOURS, or the projection is past
 * SLIPPED_DAYS.
 */
export function decideKpiAlarm(args: {
  trend: KpiTrend;
  runs: RotationRun[];
  now: Date;
  lastAlertDate: string | null;
}): KpiAlarmDecision {
  const { trend, now } = args;
  const today = now.toISOString().slice(0, 10);
  if (trend.belowThreshold) return { state: 'ok', reasons: [], notify: false, recovered: true };

  const reasons: string[] = [];
  if (trend.change3d !== null && trend.change3d >= 0) {
    reasons.push(`the share ${trend.change3d > 0 ? 'rose' : 'stayed flat'} over 3 days (${pct(trend.share - trend.change3d)} → ${pct(trend.share)})`);
  }
  const runs = [...args.runs].filter((r) => Date.parse(r.at) <= now.getTime()).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = runs[runs.length - 1];
  if (!last) {
    reasons.push('the KPI rotation has recorded no run');
  } else {
    const silentH = (now.getTime() - Date.parse(last.at)) / 3_600_000;
    if (silentH > ROTATION_SILENCE_HOURS) {
      reasons.push(`no KPI rotation run recorded since ${last.at.slice(0, 10)} (failed, or skipped for quota, twice)`);
    }
    const lastTwo = runs.slice(-2);
    if (lastTwo.length === 2 && lastTwo.every((r) => r.changed + r.verified === 0)) {
      reasons.push('the KPI rotation re-verified nothing on its last two runs');
    }
  }
  if (trend.projectedDays === null || trend.projectedDays > SLIPPED_DAYS) {
    reasons.push(trend.projectedDays === null
      ? `at ${trend.reVerifiedPerDay} KPIs/day the share does not get under ${pct(trend.threshold)} within ${PROJECTION_HORIZON_DAYS} days (it would settle near ${pct(trend.share30)})`
      : `the projection slipped to ${trend.projectedDays} days (${trend.projectedDate}), past ${SLIPPED_DAYS}`);
  }
  if (reasons.length) return { state: 'failing', reasons, notify: args.lastAlertDate !== today, recovered: false };
  const state: KpiAlarmState = trend.projectedDays !== null && trend.projectedDays <= HEALING_DAYS ? 'healing' : 'watch';
  return { state, reasons: [], notify: false, recovered: false };
}

// ── Text ──

/** One line on the trend, for summaries and alerts. */
export function trendLine(t: KpiTrend): string {
  const parts = [`${t.stale}/${t.live} live KPIs older than ${KPI_STALE_DAYS} days (${pct(t.share)})`];
  if (t.change7d !== null) parts.push(`${t.change7d <= 0 ? '' : '+'}${Math.round(t.change7d * 1000) / 10} pts in 7 days`);
  else if (t.change3d !== null) parts.push(`${t.change3d <= 0 ? '' : '+'}${Math.round(t.change3d * 1000) / 10} pts in 3 days`);
  parts.push(`${t.reVerifiedPerDay} KPIs re-verified/day${t.rotationPerDay === null ? '' : ` (${t.rotationPerDay} by the rotation)`}`);
  parts.push(t.belowThreshold
    ? `under ${pct(t.threshold)}`
    : t.projectedDate ? `under ${pct(t.threshold)} by ${t.projectedDate}` : `not under ${pct(t.threshold)} at this pace (needs ${t.neededPerDay}/day)`);
  return parts.join(' · ');
}

/**
 * The Monday line in the private ops summary (Spanish, like the rest of the
 * owner's notes): "KPIs viejos: 86 % → 84 % en 7 días, ritmo 21/día, bajo
 * 50 % hacia 2027-01-06".
 */
export function weeklyLine(series: FreshnessSeries, now: Date): string {
  const t = series.trend;
  if (!t) return 'KPIs viejos: sin datos todavía (public/_metrics/freshness.json vacío).';
  const before = pointDaysBefore(series.points, t.date, 7);
  const from = before ? `${pct(before.share)} → ` : '';
  const span = before ? ' en 7 días' : '';
  const stale = (now.getTime() - dateMs(t.date)) / DAY > 2 ? ` (lectura del ${t.date})` : '';
  const goal = t.belowThreshold
    ? `bajo ${pct(t.threshold)}`
    : t.projectedDate
      ? `bajo ${pct(t.threshold)} hacia ${t.projectedDate}`
      : `no baja de ${pct(t.threshold)} a este ritmo (haría falta ${t.neededPerDay}/día)`;
  return `KPIs viejos: ${from}${pct(t.share)}${span}, ritmo ${t.reVerifiedPerDay}/día, ${goal}${stale}`;
}
