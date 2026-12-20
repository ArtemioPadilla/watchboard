/**
 * The date range of the 2D map's timeline (IntelMap).
 *
 * It used to come from map points and lines only, so "LIVE" showed the day of
 * the newest map point: Gaza read 18 Nov with events up to 19 Dec, /es/mexico/
 * "EN VIVO May 10, 2026", and 62 of 68 live trackers with a map were more than
 * 14 days behind (audit round 3, web #4). The nightly adds events far more
 * often than points, so the events' days count too, and no day after today
 * (a mis-dated item must not push "LIVE" into the future).
 */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface MapDateRange {
  min: string;
  max: string;
}

export function mapDateRange(
  pointDates: Iterable<string | undefined>,
  lineDates: Iterable<string | undefined>,
  eventDates: Iterable<string | undefined>,
  today: string,
  fallback: MapDateRange = { min: '2025-12-01', max: today },
): MapDateRange {
  let min: string | undefined;
  let max: string | undefined;
  for (const source of [pointDates, lineDates, eventDates]) {
    for (const raw of source) {
      const d = raw?.slice(0, 10);
      if (!d || !ISO_DAY.test(d) || d > today) continue;
      if (!min || d < min) min = d;
      if (!max || d > max) max = d;
    }
  }
  return { min: min ?? fallback.min, max: max ?? fallback.max };
}
