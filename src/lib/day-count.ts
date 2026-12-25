/**
 * Day counts and datelines derived from the calendar at build time.
 *
 * `meta.dayCount`, `meta.dateline` and day-counter KPIs ("Days of Conflict")
 * used to be written into the data files — first by the legacy updater, then
 * by nobody once the nightly moved to claude-code-action. On 2026-12-07 all 87
 * live trackers had a `dayCount` more than two days off `today − startDate`;
 * iran-conflict showed "Day 255 — November 9" and a KPI of 210 on day 283.
 * Arithmetic does not belong in a file a model rewrites, so the pages compute
 * these from `startDate` here and the stored values are only a fallback.
 *
 * Convention: day 1 is the start date itself (`dayOf`), which is what every
 * "Day N" in the corpus uses. `daysSince` is the elapsed count (start = 0) for
 * KPIs labelled "Days since …".
 */

import type { KpiItem, Meta } from './schemas';

const MS_PER_DAY = 86_400_000;

const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = MONTHS_LONG.map((m) => m.slice(0, 3).toUpperCase());

/**
 * Index of the UTC calendar day for an ISO date (`YYYY-MM-DD`, also negative
 * or expanded years such as `-0550-01-01`). `null` when unparseable or out of
 * the range a JS Date can hold.
 */
export function utcDayIndexOfIsoDate(iso: string): number | null {
  const m = /^(-?\d{1,7})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(0);
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0–99 to 1900–1999.
  d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const ms = d.getTime();
  if (Number.isNaN(ms)) return null;
  return Math.floor(ms / MS_PER_DAY);
}

function dayIndexOf(date: Date): number {
  return Math.floor(date.getTime() / MS_PER_DAY);
}

function dateOfDayIndex(index: number): Date {
  return new Date(index * MS_PER_DAY);
}

/** The day the count runs to: today, or the end date if it is already past. */
function effectiveDayIndex(now: Date, endDate?: string): number {
  const today = dayIndexOf(now);
  const end = endDate ? utcDayIndexOfIsoDate(endDate) : null;
  return end !== null && end < today ? end : today;
}

/**
 * Day N of a period that began on `startDate` (start date = day 1), counted
 * to `now` or to `endDate` when that is already past. `null` when the start
 * date is unparseable or still in the future.
 */
export function computeDayCount(startDate: string, now: Date, endDate?: string): number | null {
  const start = utcDayIndexOfIsoDate(startDate);
  if (start === null) return null;
  const n = effectiveDayIndex(now, endDate) - start + 1;
  return n >= 1 ? n : null;
}

/** Whole days elapsed since `from` (that day itself = 0). `null` if unparseable or future. */
export function computeDaysSince(from: string, now: Date): number | null {
  const start = utcDayIndexOfIsoDate(from);
  if (start === null) return null;
  const n = dayIndexOf(now) - start;
  return n >= 0 ? n : null;
}

/** Whole years since `from`: the anniversaries that have passed. `null` if unparseable or future. */
export function computeYearsSince(from: string, now: Date): number | null {
  const m = /^(-?\d{1,7})-(\d{2})-(\d{2})$/.exec(from.trim());
  if (!m) return null;
  const before = now.getUTCMonth() + 1 < Number(m[2]) || (now.getUTCMonth() + 1 === Number(m[2]) && now.getUTCDate() < Number(m[3]));
  const n = now.getUTCFullYear() - Number(m[1]) - (before ? 1 : 0);
  return n >= 0 ? n : null;
}

/** "December 8, 2026" (UTC). */
export function formatLongDate(date: Date): string {
  return `${MONTHS_LONG[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** "08 DEC 2026" (UTC); `pad: false` gives "8 DEC 2026". */
export function formatShortDate(date: Date, pad = true): string {
  const day = String(date.getUTCDate());
  return `${pad ? day.padStart(2, '0') : day} ${MONTHS_SHORT[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

// "Day 255 — November 9, 2026", "DAY 12 — OCTOBER 1, 2026 — SITUATION REPORT"
const DAY_FORM = /^day\s+[\d,.]+\s*[—–-]\s*(.+)$/i;
// Labels that stay true whatever the date; anything else after the date is a
// headline ("… — GOVERNMENT REPORT PRESENTED WITHOUT PARENTS") and is dropped.
const GENERIC_TAIL = /^(situation report|sitrep|daily brief(ing)?)$/i;
// "17 SEP 2026", "9 SEP 2026"
const SHORT_DATE_FORM = /^(\d{1,2}) [A-Za-z]{3,4}\.? -?\d{1,7}$/;
// "November 9, 2026"
const LONG_DATE_FORM = /^[A-Za-z]+\.? \d{1,2}, -?\d{1,7}$/;

export interface DatelineInput {
  dateline: string;
  startDate: string;
  endDate?: string;
  /** meta.lastUpdated — the "as of" date for date-only datelines. */
  lastUpdated?: string;
}

/**
 * Recompute a generated dateline; leave an editorial one alone.
 *
 * - "Day N — <date>[ — suffix]": N and the date are today's (or the end
 *   date's), so the two halves always agree. Case and a generic suffix
 *   ("SITUATION REPORT") are kept; a headline suffix is dropped, since it
 *   described the old date.
 * - a bare date ("17 SEP 2026", "November 9, 2026"): the date `lastUpdated`
 *   falls on, in the same format — the dateline is an "as of" stamp and was
 *   lagging the data by up to 137 days.
 * - anything else ("Kabul, Afghanistan — October 7, 2001–Present") is written
 *   by a person and returned unchanged.
 */
export function deriveDateline(input: DatelineInput, now: Date): string {
  const original = input.dateline ?? '';
  const trimmed = original.trim();
  const upper = trimmed.length > 0 && trimmed === trimmed.toUpperCase();
  const caseLike = (s: string) => (upper ? s.toUpperCase() : s);

  const dayForm = DAY_FORM.exec(trimmed);
  if (dayForm) {
    const n = computeDayCount(input.startDate, now, input.endDate);
    if (n === null) return original;
    const date = dateOfDayIndex(effectiveDayIndex(now, input.endDate));
    // Keep a generic label; drop a headline — it belonged to the old date.
    const tail = dayForm[1].split(/\s+[—–]\s+/).slice(1).filter((t) => GENERIC_TAIL.test(t));
    const parts = [`Day ${n.toLocaleString('en-US')}`, formatLongDate(date), ...tail];
    return caseLike(parts.join(' — '));
  }

  const asOf = input.lastUpdated ? utcDayIndexOfIsoDate(input.lastUpdated) : null;
  if (asOf === null) return original;
  const asOfDate = dateOfDayIndex(asOf);

  const short = SHORT_DATE_FORM.exec(trimmed);
  if (short) return formatShortDate(asOfDate, short[1].length === 2);
  if (LONG_DATE_FORM.test(trimmed)) return caseLike(formatLongDate(asOfDate));

  return original;
}

export interface PeriodConfig {
  startDate: string;
  endDate?: string;
}

/** Past ten years "Day N" is no story's age: Ukraine's page starts in 882 and read "Day 418194". */
export const DAY_COUNT_MAX = 3650;
export const showsDayCount = (n: number | null | undefined): n is number => n != null && n >= 1 && n <= DAY_COUNT_MAX;

/** Meta with `dayCount` and `dateline` computed for `now`; stored values are the fallback. */
export function deriveMeta<M extends Pick<Meta, 'dayCount' | 'dateline' | 'lastUpdated'>>(
  meta: M,
  config: PeriodConfig,
  now: Date,
): M {
  const dayCount = computeDayCount(config.startDate, now, config.endDate);
  return {
    ...meta,
    dayCount: dayCount ?? meta.dayCount,
    dateline: deriveDateline(
      { dateline: meta.dateline, startDate: config.startDate, endDate: config.endDate, lastUpdated: meta.lastUpdated },
      now,
    ),
  };
}

/**
 * KPIs whose `dayCounter` says they are a day count get their value computed
 * for `now`. The stored `delta`/`deltaDetail` described the stale value and
 * are dropped; every other KPI is returned as-is.
 */
export function deriveKpis(kpis: KpiItem[], config: PeriodConfig, now: Date): KpiItem[] {
  return kpis.map((kpi) => {
    const counter = kpi.dayCounter;
    if (!counter) return kpi;
    const fromStart = counter.from === 'startDate';
    const from = fromStart ? config.startDate : counter.from;
    const n = counter.mode === 'yearsSince'
      ? computeYearsSince(from, now)
      : counter.mode === 'daysSince'
      ? computeDaysSince(from, now)
      : computeDayCount(from, now, fromStart ? config.endDate : undefined);
    if (n === null) return kpi;
    const { delta: _delta, deltaDetail: _deltaDetail, ...rest } = kpi;
    return { ...rest, value: n.toLocaleString('en-US'), lastUpdated: now.toISOString() };
  });
}

/**
 * Translated KPI files are written by the translation pipeline, which does not
 * carry `dayCounter` over — so a Spanish "Días de invasión" would keep the
 * value frozen on the day it was translated. A day counter is a property of
 * the KPI, not of its language: copy it from the English KPI with the same id.
 */
export function inheritDayCounters(localeKpis: KpiItem[], enKpis: readonly KpiItem[]): KpiItem[] {
  const counters = new Map<string, NonNullable<KpiItem['dayCounter']>>();
  // `static` (a closed period's figure) is a property of the KPI too.
  const statics = new Set<string>();
  for (const kpi of enKpis) {
    if (kpi.id && kpi.dayCounter) counters.set(kpi.id, kpi.dayCounter);
    if (kpi.id && kpi.static) statics.add(kpi.id);
  }
  if (counters.size === 0 && statics.size === 0) return localeKpis;
  return localeKpis.map((kpi) => {
    const counter = !kpi.dayCounter && kpi.id ? counters.get(kpi.id) : undefined;
    const isStatic = !kpi.static && !!kpi.id && statics.has(kpi.id);
    return counter || isStatic ? { ...kpi, ...(counter ? { dayCounter: counter } : {}), ...(isStatic ? { static: true } : {}) } : kpi;
  });
}
