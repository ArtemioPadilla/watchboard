/**
 * event-link.ts — where an event's link goes from a page in each language
 * (plan 3.2), and its title there.
 *
 * An event has a page in Spanish only while its text is translated
 * (`SeoIndex.spanishEvents`), so a Spanish page cannot build the address by
 * itself: it asks here, and gets the English page, marked as such, when there
 * is no other. Build only (the index reads the disk); islands get the answer
 * in their payload (`esPage`).
 */
import { eventPermalink, spanishBase } from './event-slug';
import type { StoryStep } from './ontology/story-links';
import { getSeoIndex } from './seo-index';
import type { FlatEvent } from './timeline-utils';
import { cachedMemory, lookup } from './translation-memory';

export interface EventRef { tracker: string; id: string; day: string }
export interface EventLink { href: string; hreflang?: 'en' }

export function hasSpanishPage(e: EventRef): boolean {
  return Boolean(getSeoIndex().spanishEvents?.has(eventPermalink(e.tracker, e.day, e.id)));
}

/** The ids of these events of a topic whose page exists in Spanish. */
export function spanishPagesOf(tracker: string, events: readonly Pick<FlatEvent, 'id' | 'resolvedDate'>[]): Set<string> {
  return new Set(events.filter((e) => hasSpanishPage({ tracker, id: e.id, day: e.resolvedDate })).map((e) => e.id));
}

/** The event's page in the language of the page that links it, else its English one. */
export function eventLink(e: EventRef, locale: string, basePath: string): EventLink {
  if (locale === 'es' && hasSpanishPage(e)) return { href: eventPermalink(e.tracker, e.day, e.id, spanishBase(basePath)) };
  return { href: eventPermalink(e.tracker, e.day, e.id, basePath), ...(locale === 'en' ? {} : { hreflang: 'en' as const }) };
}

/** An English title in the page's language when there is a translation, else as it is and marked. */
export function eventTitle(title: string, locale: string): { text: string; lang?: 'en' } {
  if (locale === 'en') return { text: title };
  const own = lookup(cachedMemory(locale), title);
  return own === undefined ? { text: title, lang: 'en' } : { text: own };
}

/** One event in a list of a page: its day, its title and where it goes. */
export interface EventRow extends EventLink { day: string; title: string; lang?: 'en' }

/** An event of the page's own data, whose title the loader already gave in the page's language. */
export function eventRow(tracker: string, e: Pick<FlatEvent, 'id' | 'resolvedDate' | 'title' | 'lang'>, locale: string, basePath: string): EventRow {
  return { day: e.resolvedDate, title: e.title, ...(e.lang ? { lang: e.lang } : {}), ...eventLink({ tracker, id: e.id, day: e.resolvedDate }, locale, basePath) };
}

/** A step of a story (story-links.ts), whose title comes in English. */
export function stepRow(s: StoryStep, locale: string, basePath: string): EventRow {
  const { text, lang } = eventTitle(s.title, locale);
  return { day: s.date, title: text, ...(lang ? { lang } : {}), ...eventLink({ tracker: s.tracker, id: s.event, day: s.date }, locale, basePath) };
}
