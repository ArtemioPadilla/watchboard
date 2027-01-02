/**
 * Which events get their own OG card, and what og:image every event page uses.
 *
 * Per-event OG PNGs were the largest single block of the GitHub Pages
 * artifact: 16,525 files, 695 MB, in a 3.1 GB dist whose compressed upload
 * (1.34 GB) is over the 1 GB Pages limit (docs/reviews/2026-12, item B-01).
 * About 15,250 of them were for events more than a month older than their
 * tracker's newest. So only events from the last `OG_EVENT_WINDOW_DAYS` of each
 * tracker get a card; every other event page points og:image at the tracker
 * card `/og/{slug}.png`, which always exists for
 * a non-draft tracker.
 *
 * The window is measured back from the tracker's own newest event, not from
 * the build clock. Two reasons:
 *   - the OG route and the event page decide independently in the same build;
 *     with a clock, a build that crosses midnight UTC between the two could
 *     emit an og:image pointing at a PNG the other side chose not to render.
 *     A data-relative cutoff gives both the same answer from the same input;
 *   - a tracker that has gone quiet keeps cards for its latest events.
 *
 * The window also always reaches back to the tracker's `OG_EVENT_MIN_DATES`
 * newest distinct event dates. scripts/generate-social-queue.ts shows the model
 * the last three daily event partitions, whatever their age, and asks it to use
 * the per-event card as the image of a breaking post; on a sparse tracker those
 * three days can span more than 30 days. Measured on the 7 Dec build this keeps
 * 42 more cards (1.6 MB).
 *
 * Both `src/pages/og/[tracker]/[eventSlug].png.ts` and
 * `src/pages/[tracker]/events/[...slug].astro` (and their `es/` pairs) must go through this module.
 * If they disagree, an event page advertises a PNG that 404s.
 */
import { eventToSlug } from './event-slug';

export const OG_EVENT_WINDOW_DAYS = 30;
/** Cards in Spanish: 33 KB each that do not compress, twice what their page takes. */
export const OG_EVENT_WINDOW_DAYS_ES = 14;
export const OG_EVENT_MIN_DATES = 3;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDay(d: string): boolean {
  return ISO_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
}

interface DatedEvent {
  resolvedDate: string;
}

/**
 * Earliest resolvedDate (inclusive, YYYY-MM-DD) that still gets a per-event
 * card: the newest event date minus `windowDays`, or the `minDates`-th newest
 * distinct date if that is earlier. Null when the tracker has no event with a
 * usable date.
 */
export function ogEventCutoff(
  events: readonly DatedEvent[],
  windowDays: number = OG_EVENT_WINDOW_DAYS,
  minDates: number = OG_EVENT_MIN_DATES,
): string | null {
  const dates = new Set<string>();
  for (const ev of events) {
    if (isIsoDay(ev.resolvedDate)) dates.add(ev.resolvedDate);
  }
  if (dates.size === 0) return null;
  const newestFirst = [...dates].sort().reverse();
  const t = Date.parse(`${newestFirst[0]}T00:00:00Z`);
  const windowStart = new Date(t - windowDays * 86_400_000).toISOString().slice(0, 10);
  const nthDate = newestFirst[Math.min(Math.max(minDates, 1), newestFirst.length) - 1];
  return nthDate < windowStart ? nthDate : windowStart;
}

/** True when an event dated `resolvedDate` gets its own OG card. */
export function hasEventOgImage(resolvedDate: string, cutoff: string | null): boolean {
  if (cutoff === null || !isIsoDay(resolvedDate)) return false;
  return resolvedDate >= cutoff;
}

/** The subset of `events` the OG route renders a card for, in input order. */
export function eventsWithOgImage<T extends DatedEvent>(
  events: readonly T[],
  windowDays: number = OG_EVENT_WINDOW_DAYS,
  minDates: number = OG_EVENT_MIN_DATES,
): T[] {
  const cutoff = ogEventCutoff(events, windowDays, minDates);
  return events.filter((ev) => hasEventOgImage(ev.resolvedDate, cutoff));
}

/**
 * Absolute og:image URL for an event page: its own card when the OG route
 * renders one, the tracker card otherwise. `cutoff` must be
 * `ogEventCutoff()` of the same tracker's full flattened event list the OG
 * route sees — compute it once per tracker, not once per page.
 */
export function eventOgImageUrl(opts: {
  siteUrl: string;
  basePath: string;
  trackerSlug: string;
  event: DatedEvent & { id: string };
  cutoff: string | null;
  /** The page's language: an event page in Spanish has its card in Spanish. */
  locale?: 'en' | 'es';
}): string {
  const base = opts.basePath.endsWith('/') ? opts.basePath : `${opts.basePath}/`;
  const og = `${opts.siteUrl}${base}og/`;
  if (hasEventOgImage(opts.event.resolvedDate, opts.cutoff)) {
    return `${og}${opts.locale === 'es' ? 'es/' : ''}${opts.trackerSlug}/${eventToSlug(opts.event.resolvedDate, opts.event.id)}.png`;
  }
  return `${og}${opts.locale === 'es' ? 'es/' : ''}${opts.trackerSlug}.png`;
}
