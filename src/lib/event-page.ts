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
 * NewsArticle dates. The article is our page about the event, so it was
 * published when the pipeline wrote the event, not on the day the event
 * happened. The only such date the data carries is `lastUpdated`; it counts
 * when it is not before the event day. Without one, both dates are omitted
 * (the event day goes in `about` as an Event's `startDate` instead) rather
 * than claiming a WW2 article was published in 1940.
 */
export function eventArticleDates(event: Pick<FlatEvent, 'resolvedDate' | 'lastUpdated'>): {
  datePublished?: string;
  dateModified?: string;
} {
  const stamp = validStamp(event.lastUpdated);
  if (!stamp || stamp.slice(0, 10) < event.resolvedDate) return {};
  return { datePublished: stamp, dateModified: stamp };
}

/** The tracker's newest events, newest first, without the current one. */
export function latestInTracker<E extends Pick<FlatEvent, 'id' | 'resolvedDate'>>(
  allEvents: readonly E[],
  currentId: string,
  n = LATEST_IN_TRACKER,
): E[] {
  const out: E[] = [];
  for (let i = allEvents.length - 1; i >= 0 && out.length < n; i--) {
    if (allEvents[i].id !== currentId) out.push(allEvents[i]);
  }
  return out.sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate));
}
