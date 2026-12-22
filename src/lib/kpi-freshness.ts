/**
 * How old a KPI is, and what the strip should say about it (E4-02).
 *
 * On 2026-12-07, 73% of the KPIs on live trackers had a `lastUpdated` more
 * than 90 days old, and the hero strip showed them exactly like a figure
 * checked this morning. A number with no date next to it reads as current.
 * The rule here: a KPI on a live tracker older than `KPI_AS_OF_DAYS` is shown
 * with "as of {date}"; the freshness alarm (scripts/check-data-freshness.ts)
 * reports live KPIs older than `KPI_STALE_DAYS`.
 *
 * Historical trackers are exempt: "Deaths at Tlatelolco, 1968" does not age.
 * Day-counter KPIs are exempt too: the page recomputes them at build time
 * (`deriveKpis` in day-count.ts), so their date is always today. So are
 * `static` KPIs: the figure of a closed period ("ADIZ Incursions (2022)")
 * has nothing newer to be checked against.
 *
 * Pure; the clock is passed in.
 */
import type { KpiItem } from './schemas';

/** Older than this, the UI prints "as of {date}" next to the value. */
export const KPI_AS_OF_DAYS = 14;
/** Older than this, a live KPI counts as stale for the freshness alarm. */
export const KPI_STALE_DAYS = 30;

const MS_PER_DAY = 86_400_000;

type KpiDates = Pick<KpiItem, 'lastUpdated' | 'dayCounter' | 'static'>;

/**
 * Whole days between the KPI's `lastUpdated` and `now`, or `null` when the
 * KPI has no parseable date. Accepts `YYYY-MM-DD` and full ISO timestamps.
 */
export function kpiAgeDays(kpi: KpiDates, now: Date): number | null {
  if (!kpi.lastUpdated) return null;
  const ms = Date.parse(kpi.lastUpdated);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((now.getTime() - ms) / MS_PER_DAY));
}

export type Temporal = 'live' | 'historical';

/** Is this KPI old enough that a reader must be told its date? */
export function needsAsOf(kpi: KpiDates, now: Date, temporal: Temporal = 'live'): boolean {
  if (temporal !== 'live' || kpi.dayCounter || kpi.static) return false;
  const age = kpiAgeDays(kpi, now);
  return age !== null && age > KPI_AS_OF_DAYS;
}

/** Is this live KPI past the point where the alarm reports it? */
export function isStaleKpi(kpi: KpiDates, now: Date, temporal: Temporal = 'live'): boolean {
  if (temporal !== 'live' || kpi.dayCounter || kpi.static) return false;
  const age = kpiAgeDays(kpi, now);
  // A live KPI nobody ever dated is not evidence of a current figure.
  return age === null || age > KPI_STALE_DAYS;
}

const AS_OF_PREFIX: Record<string, string> = {
  en: 'as of',
  es: 'al',
  fr: 'au',
  pt: 'em',
};

const DATE_LOCALE: Record<string, string> = {
  en: 'en-US',
  es: 'es-MX',
  fr: 'fr-FR',
  pt: 'pt-BR',
};

/**
 * "as of Sep 26, 2026" (en), "al 26 sept 2026" (es)… or `null` when the KPI is
 * fresh, exempt, or undated. The date is the KPI's own, in UTC.
 */
export function kpiAsOfLabel(
  kpi: KpiDates,
  now: Date,
  temporal: Temporal = 'live',
  locale: string = 'en',
): string | null {
  if (!needsAsOf(kpi, now, temporal)) return null;
  return `${AS_OF_PREFIX[locale] ?? AS_OF_PREFIX.en} ${dataDate(kpi.lastUpdated, locale)}`;
}

/** "Sep 26, 2026" / "26 sept 2026" in UTC, or `null` for a missing or bad date. */
export function dataDate(iso: string | undefined, locale: string = 'en'): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleDateString(DATE_LOCALE[locale] ?? 'en-US', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Older than this, a casualty or economy row of a live tracker has its date highlighted. */
export const ROW_OLD_DAYS = 90;

/**
 * Is this casualty or economy row old enough to point at (plan 0.3)? On
 * 2026-12-22, 1,324 of the 1,385 rows on active trackers were past 90 days and
 * nothing said so. Every row now carries its date; on a live tracker an old one
 * is highlighted. The figures of a closed topic do not age.
 */
export function isOldRow(lastUpdated: string | undefined, now: Date, live: boolean): boolean {
  if (!live) return false;
  const age = kpiAgeDays({ lastUpdated }, now);
  return age !== null && age > ROW_OLD_DAYS;
}
