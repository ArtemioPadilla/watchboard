/**
 * kpi-static.ts — which KPIs are fixed facts (`static: true`), by rules.
 *
 * On 2026-12-20, 785 of the 942 KPIs counted on live trackers (83.3 %) were
 * older than 30 days. The round-3 source audit classified the labels: about
 * 389 are tied to a date, a period, a peak or a "final" figure — "ADIZ
 * Incursions (2022)", "FDA Oncology Approvals in Q1 2026", "World Tour Final
 * Gross". Nothing newer exists to check them against, yet the freshness share,
 * the "as of" label and the KPI rotation all treated them as overdue, so the
 * rotation spent sessions re-searching them and the alarm stayed red.
 *
 * The schema has had `static` since #544 (36 KPIs carried it). This module
 * decides it deterministically, so the same corpus always gives the same
 * answer and every decision carries its rule:
 *
 *   closed-arc        the tracker has an `endDate` before today: every figure
 *                     on it belongs to a closed period
 *   past-year         the label names a year before this one ("(2022)",
 *                     "in 2024", "2019–2023", "FY2025"), and not as the start
 *                     of a running count ("since 2019", "2019–present", "vs
 *                     2019", "as of 2024" — a dated snapshot that can be
 *                     re-checked is stale, not static)
 *   closed-period     a quarter or half of this year that has ended
 *                     ("Q1 2026", "H1 2026", "Jan–Jun 2026")
 *   final             the label says "final" ("Final Gross", "Final Toll"),
 *                     or the value says the thing is complete
 *   dated-event       an exact date of this year at least DATED_EVENT_SETTLE_DAYS
 *                     old ("Killed in … (Mar 16, 2026)"): one event's toll, which
 *                     stops being revised once the event is a month behind
 *                     (owner decision 2026-12-20); a newer date stays borderline
 *
 * Borderline labels are reported and never applied (a person decides):
 *
 *   not-found         the KPI rotation searched for it in 2+ attempts in a row
 *                     and found nothing newer (`notFoundStreak` in
 *                     public/_metrics/kpi-refresh.json). Marked static until
 *                     2026-12-24: that a figure of March has no successor does
 *                     not make it true today, and the mark kept it among the
 *                     topic's current ones (figures.ts folds it)
 *   dated-event       an exact date of this year less than
 *                     DATED_EVENT_SETTLE_DAYS old: one event's toll, still revisable
 *   dated-snapshot    a month of this year ("(UNDP-UNHCR, Jul 2026)"): the
 *                     source's date, a newer edition may exist
 *   record            "record", "peak", "all-time high" with no year: fixed
 *                     until broken
 *   ended-status      a value such as "Ended", "Concluded", "Signed"
 *   rolling-indicator a recurring indicator labelled with its latest reading's
 *                     period, this year or last ("US GDP Q4 2025", "UMich
 *                     Consumer Sentiment (Final Jun 2026)"): the figure is
 *                     fixed, but a newer reading exists and the KPI should
 *                     roll forward (or be fed by scripts/kpi-data/), not be
 *                     frozen
 *
 * A forecast, a projection or odds about a period is never static: once the
 * period passes it is obsolete, not fixed, and should be replaced.
 *
 * Day counters are never touched (they compute themselves), nor is a KPI
 * already marked. Pure: the clock and the inputs are passed in.
 */

/** Days after which a KPI labelled with one event's exact date is a closed figure. */
export const DATED_EVENT_SETTLE_DAYS = 30;

export type StaticRule = 'closed-arc' | 'past-year' | 'closed-period' | 'final' | 'dated-event';
export type BorderlineRule = 'not-found' | 'dated-event' | 'dated-snapshot' | 'record' | 'ended-status' | 'rolling-indicator';

export interface KpiLike {
  id?: unknown;
  label?: unknown;
  value?: unknown;
  static?: unknown;
  dayCounter?: unknown;
}

export interface TrackerLike {
  temporal?: string;
  endDate?: string;
}

export type StaticDecision =
  | { kind: 'static'; rule: StaticRule; evidence: string }
  | { kind: 'borderline'; rule: BorderlineRule; evidence: string }
  | { kind: 'live' };

/** In 2+ consecutive rotation attempts the KPI was not found: the bar for a static candidate (kpi-refresh-check.ts). */
export const NOT_FOUND_STATIC_STREAK = 2;

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const MONTH_INDEX: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const monthOf = (m: string): number => MONTH_INDEX[m.slice(0, 3).toLowerCase()];

/**
 * Words before a year that make it the start or the reference of a running
 * figure, not the period the figure belongs to.
 */
const RUNNING_BEFORE = new RegExp(
  `(?:\\bsince|\\bfrom|\\bafter|\\bpost|\\bas of|\\bas at|\\bvs\\.?|\\bversus|\\bcompared (?:with|to)|\\brelative to|\\bthan|\\babove|\\bbelow|\\bbaseline|\\bbeginning|\\bstarting)\\s*[-(]?\\s*(?:(?:early|mid|late|end)[- ])?(?:(?:${MONTHS})\\.?\\s+)?(?:\\d{1,2},?\\s+)?$`,
  'i',
);
/** After a year: it opens a range that is still running. */
const RUNNING_AFTER = /^\s*(?:[-–—]|to)\s*(?:present|now|today|date|ongoing)\b|^\s*\+|^\s*[-–—]\s*$/i;
/** A target, a forecast or a plan names a future year; a past one is a missed or met target, not a period. */
const TARGET_BEFORE = /\b(?:by|target(?:ed)?|goal|plan(?:ned)?|forecast|projected|expected|vision|agenda|deadline)\s*[-(]?\s*$/i;

const YEAR = /(?<![\d.,$€£¥#])(?:FY\s?)?((?:19|20)\d{2})(?!\d|s\b|,\d|\s?(?:k?Wh|GWh|MW|km|kg|mi\b|tonnes|bn\b|million|billion|%|people|troops|soldiers|deaths|killed|units|cases)\b)/gi;

function yearsInLabel(label: string): Array<{ year: number; index: number; end: number; text: string }> {
  const out: Array<{ year: number; index: number; end: number; text: string }> = [];
  for (const m of label.matchAll(YEAR)) out.push({ year: Number(m[1]), index: m.index!, end: m.index! + m[0].length, text: m[0] });
  return out;
}

/** A range "2019–2023" / "2019-23": the later year ends it. */
function rangeEnd(label: string, afterIndex: number, startYear: number): number | null {
  const m = new RegExp(`^\\s*(?:[-–—/]|to\\b)\\s*(?:(?:${MONTHS})\\.?\\s+)?((?:19|20)\\d{2}|\\d{2})(?!\\d)`, 'i').exec(label.slice(afterIndex));
  if (!m) return null;
  return m[1].length === 4 ? Number(m[1]) : Math.floor(startYear / 100) * 100 + Number(m[1]);
}

/** Is the label's year `y` the period the figure belongs to (and before `currentYear`)? */
function closedYear(label: string, y: { year: number; index: number; end: number }, currentYear: number): boolean {
  if (y.year >= currentYear) return false;
  const before = label.slice(0, y.index);
  if (RUNNING_BEFORE.test(before) || TARGET_BEFORE.test(before)) return false;
  if (RUNNING_AFTER.test(label.slice(y.end))) return false;
  const end = rangeEnd(label, y.end, y.year);
  if (end !== null && end >= currentYear) return false;
  return true;
}

/** "(1861–1865)", "(755–763 CE)", "(1274 BCE)", "1770 Great Bengal Famine": before the years YEAR reads. */
const OLD_PERIOD = /\([^)]*\d\s*[-–]\s*(?:1[0-8]\d{2}|\d{3})\b[^)]*\)|\([^)]*\bB?CE\b[^)]*\)|\(1[0-8]\d{2}[^)\d]*\)|^1[0-8]\d{2}\s/;

const QUARTER = /\b(Q[1-4]|H[12]|first half|second half|1H|2H)\s*(?:of\s+)?((?:19|20)\d{2})\b/gi;
const MONTH_RANGE = new RegExp(`\\b(${MONTHS})\\.?\\s*[-–—]\\s*(${MONTHS})\\.?\\s+((?:19|20)\\d{2})\\b`, 'gi');
const EXACT_DATE = new RegExp(`\\b(${MONTHS})\\.?\\s+(?:\\d{1,2}\\s*[-–]\\s*)?\\d{1,2},?\\s+((?:19|20)\\d{2})\\b`, 'i');
const MONTH_YEAR = new RegExp(`\\b(${MONTHS})\\.?\\s+((?:19|20)\\d{2})\\b`, 'i');

/** Month index (0–11) after which the period ends. */
function periodEndMonth(tag: string): number {
  const t = tag.toUpperCase();
  if (t === 'Q1') return 2;
  if (t === 'Q2' || t === 'H1' || t === '1H' || t === 'FIRST HALF') return 5;
  if (t === 'Q3') return 8;
  return 11;
}

function isEnded(year: number, endMonth: number, now: Date): boolean {
  // Ended when the first day of the following month is not after today.
  return Date.UTC(year, endMonth + 1, 1) <= now.getTime();
}

const FINAL_LABEL = /\bfinal\b(?!\s+(?:four|stage|round|phase|offer|status|decision|vote|approval|ruling|report due|deadline))/i;
const COMPLETE_VALUE = /^\s*(?:mission\s+)?(?:complete|completed|accomplished)\b/i;
const ENDED_VALUE = /^\s*(?:ended|concluded|over|finished|signed|dissolved|withdrawn)\b/i;
const FORECAST_LABEL = /\b(?:forecast|projected|projection|outlook|expected|odds|probability|target)\b/i;
const INDICATOR_LABEL = /\b(?:GDP|CPI|inflation|sentiment|unemployment|jobless|interest rate|policy rate|exchange rate|PMI|trade balance|retail sales|(?:budget|fiscal|trade|current[- ]account) deficit)\b/i;
const RECORD_LABEL = /\b(?:record|peak|all-time high|highest ever|largest ever)\b/i;

export interface StaticContext {
  now: Date;
  tracker: TrackerLike;
  /** Consecutive rotation attempts without a newer figure, from kpi-refresh.json. */
  notFoundStreak?: number;
}

export function classifyKpi(kpi: KpiLike, ctx: StaticContext): StaticDecision {
  if (kpi.dayCounter || kpi.static === true) return { kind: 'live' };
  const label = typeof kpi.label === 'string' ? kpi.label : '';
  const value = typeof kpi.value === 'string' ? kpi.value : '';
  const today = ctx.now.toISOString().slice(0, 10);
  const currentYear = ctx.now.getUTCFullYear();

  if (ctx.tracker.endDate && ctx.tracker.endDate < today) {
    return { kind: 'static', rule: 'closed-arc', evidence: `tracker endDate ${ctx.tracker.endDate}` };
  }
  const forecast = FORECAST_LABEL.test(label);
  /** A period of this year or last on a recurring indicator: a newer reading exists. */
  const rolling = (year: number, evidence: string): StaticDecision | null =>
    INDICATOR_LABEL.test(label) && year >= currentYear - 1 ? { kind: 'borderline', rule: 'rolling-indicator', evidence } : null;
  if (!forecast) {
    const old = OLD_PERIOD.exec(label);
    if (old && !/present|per\s/i.test(old[0])) return { kind: 'static', rule: 'past-year', evidence: old[0] };
    for (const y of yearsInLabel(label)) {
      if (closedYear(label, y, currentYear)) return rolling(y.year, y.text) ?? { kind: 'static', rule: 'past-year', evidence: y.text };
    }
    for (const m of label.matchAll(QUARTER)) {
      const year = Number(m[2]);
      if (year === currentYear && isEnded(year, periodEndMonth(m[1]), ctx.now)) {
        return rolling(year, m[0]) ?? { kind: 'static', rule: 'closed-period', evidence: m[0] };
      }
    }
    for (const m of label.matchAll(MONTH_RANGE)) {
      const year = Number(m[3]);
      if (year === currentYear && isEnded(year, monthOf(m[2]), ctx.now)) {
        return rolling(year, m[0]) ?? { kind: 'static', rule: 'closed-period', evidence: m[0] };
      }
    }
    if (FINAL_LABEL.test(label)) return rolling(currentYear, label) ?? { kind: 'static', rule: 'final', evidence: label.match(FINAL_LABEL)![0] };
  }
  if (COMPLETE_VALUE.test(value)) return { kind: 'static', rule: 'final', evidence: value };
  if ((ctx.notFoundStreak ?? 0) >= NOT_FOUND_STATIC_STREAK) {
    return { kind: 'borderline', rule: 'not-found', evidence: `not found in ${ctx.notFoundStreak} rotation attempts in a row` };
  }

  const exact = EXACT_DATE.exec(label);
  if (exact && Number(exact[2]) === currentYear && !RUNNING_BEFORE.test(label.slice(0, exact.index))) {
    const day = Date.parse(`${exact[0].replace(/[()]/g, '').replace(/\d{1,2}\s*[-–]\s*(?=\d)/, '').trim()} UTC`);
    const settled = Number.isFinite(day) && ctx.now.getTime() - day >= DATED_EVENT_SETTLE_DAYS * 86_400_000;
    return settled
      ? { kind: 'static', rule: 'dated-event', evidence: exact[0] }
      : { kind: 'borderline', rule: 'dated-event', evidence: exact[0] };
  }
  const my = MONTH_YEAR.exec(label);
  if (my && Number(my[2]) === currentYear) return { kind: 'borderline', rule: 'dated-snapshot', evidence: my[0] };
  if (RECORD_LABEL.test(label)) return { kind: 'borderline', rule: 'record', evidence: label.match(RECORD_LABEL)![0] };
  if (ENDED_VALUE.test(value)) return { kind: 'borderline', rule: 'ended-status', evidence: value };
  return { kind: 'live' };
}
