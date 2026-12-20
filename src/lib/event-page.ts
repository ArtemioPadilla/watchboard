/**
 * Pure helpers for the event permalink page (`src/pages/[tracker]/events/
 * [...slug].astro`), kept here so the rules are unit-tested.
 *
 * Audit 2026-12-19 (step 8a): half the sessions enter on an event page,
 * mostly from Google, and 77-80 % leave after it. The page had no next step,
 * a 994-character meta description, 132-character titles and a NewsArticle
 * whose `datePublished` was the historical event date (1940-06-10).
 */
import type { FlatEvent } from './timeline-utils';

/** Search engines show ~160 characters of a description and ~60-70 of a title. */
export const META_DESCRIPTION_MAX = 160;
export const TITLE_MAX = 70;
/** BaseLayout's brandTitle() appends this unless the title names the brand. */
const BRAND_SUFFIX = ' | Watchboard';
/** "Latest in this tracker": how many of the tracker's newest events. */
export const LATEST_IN_TRACKER = 5;

/**
 * Cut `text` to at most `max` characters at a word boundary, with an ellipsis.
 * Never cuts a word in half: a first word longer than `max` is the one case
 * where the cut falls inside it (there is no boundary to cut at).
 */
export function clipAtWord(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const room = clean.slice(0, max - 1);
  // The room ends on a whole word when the next character is a space.
  const lastSpace = clean.charAt(max - 1) === ' ' ? room.length : room.lastIndexOf(' ');
  const cut = lastSpace > 0 ? room.slice(0, lastSpace) : room;
  return `${cut.replace(/[\s,;:.\-–—]+$/, '')}…`;
}

/** Meta description: the event text, cut at a word near 160 characters. */
export function eventMetaDescription(detail: string): string {
  return clipAtWord(detail, META_DESCRIPTION_MAX);
}

/**
 * `<title>` before BaseLayout adds " | Watchboard": the event title cut at a
 * word, then " — {tracker}" while that still fits in ~70 characters.
 */
export function eventPageTitle(title: string, trackerShortName: string): string {
  const suffix = ` — ${trackerShortName}`;
  const budget = TITLE_MAX - BRAND_SUFFIX.length - suffix.length;
  if (budget >= 30) return `${clipAtWord(title, budget)}${suffix}`;
  return clipAtWord(title, TITLE_MAX - BRAND_SUFFIX.length);
}

/** `YYYY-MM-DD…` of a parseable date string, else null. */
function validStamp(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  return Number.isNaN(new Date(v).getTime()) ? null : v;
}

/**
 * The first day a page of ours can have been published. Watchboard's first
 * tracker (iran-conflict) starts on 2026-02-28 and its oldest social queue is
 * 2026-03-30: no article on this site is older than March 2026.
 */
export const SITE_LAUNCH_DAY = '2026-03-01';

/**
 * NewsArticle dates. The article is our page about the event, so it was
 * published when the pipeline wrote the event, not on the day the event
 * happened — but the pipelines write an event within a day or two of it, so
 * for an event dated after the site existed, its own day (day precision) is
 * the honest publication date. 56 % of event pages (audit round 3, all 2026
 * events without `lastUpdated`) had no date at all, while the news sitemap
 * declared one.
 *
 *  - `datePublished`: the event day when it is on or after SITE_LAUNCH_DAY
 *    (and not after `lastUpdated`), else `lastUpdated`, else omitted. A 1940
 *    event is never a 1940 article: without `lastUpdated` it gets no date and
 *    the event day stays in `about` as an Event's `startDate`.
 *  - `dateModified`: `lastUpdated` when it is not before the event day, else
 *    the publication date.
 */
export function eventArticleDates(event: Pick<FlatEvent, 'resolvedDate' | 'lastUpdated'>): {
  datePublished?: string;
  dateModified?: string;
} {
  const raw = validStamp(event.lastUpdated);
  const stamp = raw && raw.slice(0, 10) >= event.resolvedDate ? raw : null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(event.resolvedDate) && event.resolvedDate >= SITE_LAUNCH_DAY
    ? event.resolvedDate
    : null;
  const published = day ?? stamp;
  if (!published) return {};
  return { datePublished: published, dateModified: stamp ?? published };
}

/** The tracker's newest events, newest first, without the current one. */
export function latestInTracker<E extends Pick<FlatEvent, 'id' | 'resolvedDate'>>(
  allEvents: readonly E[],
  currentId: string,
  n = LATEST_IN_TRACKER,
): E[] {
  // Sort first: allEvents is not always in date order (an event filed in a
  // partition other than its own day, or a timeline event), and taking the
  // last n before sorting showed an older event in place of one of the five
  // newest (hormuz-food-security-crisis, 2026-12-20). Stable, so events of the
  // same day keep their order.
  return allEvents
    .filter((e) => e.id !== currentId)
    .sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate))
    .slice(0, n);
}
