/**
 * edition-page.ts — the editions joined with the trackers as they are at build
 * time. Apart from edition-node.ts because data.ts needs Vite, and the script
 * that writes the editions runs outside it.
 */
import type { Locale } from '../i18n/translations';
import { loadTrackerData } from './data';
import { coverageViewFor } from './coverage/coverage-node';
import { carriedBy } from './event-view';
import type { Source } from './schemas';
import { economyFacts, type Edition } from './edition';
import { loadEditions } from './edition-node';
import { editionView, type EditionLocale, type EditionView, type EventInfo, type TrackerInfo } from './edition-view';
import { eventLink, eventTitle, hasSpanishPage, type EventRow } from './event-link';
import { photoCredit, firstLargeThumbnail } from './media-utils';
import { eventTypeGroupId } from './ontology/event-types';
import { firstPublished } from './published-at';
import { flattenTimelineEvents } from './timeline-utils';
import { storylinePath } from './storylines';
import { storylineOf } from './storylines-node';
import { topicName } from './local-text';
import { loadAllTrackers } from './tracker-registry';
import { dateRow, datesAhead, EDITION_DATES_DAYS, editionDates, type DateRow } from './upcoming';
import { loadUpcoming } from './upcoming-node';

export { loadEditions };

const sourcesOf = new Map<string, Source[]>();
let events: Map<string, Map<string, EventInfo>> | null = null;

/** The event as the site has it now, or null when it was merged, withdrawn or has no page. */
export function editionEvent(tracker: string, id: string): EventInfo | null {
  events ??= new Map();
  let own = events.get(tracker);
  if (!own) {
    own = new Map();
    const config = loadAllTrackers().find((t) => t.slug === tracker && t.status !== 'draft');
    if (config) {
      for (const ev of flattenTimelineEvents(loadTrackerData(tracker, config.eraLabel).timeline)) {
        const picture = firstLargeThumbnail(ev.media, { width: 960 });
        const published = firstPublished(ev.sources, ev.resolvedDate);
        sourcesOf.set(`${tracker}/${ev.id}`, ev.sources);
        own.set(ev.id, { day: ev.resolvedDate, ...(published ? { published } : {}), ...(hasSpanishPage({ tracker, id: ev.id, day: ev.resolvedDate }) ? { es: true as const } : {}), ...(picture?.thumbnail ? { image: { src: picture.thumbnail, credit: photoCredit(picture) } } : {}) });
      }
    }
    events.set(tracker, own);
  }
  const ev = own.get(id);
  if (ev && ev.outlets === undefined) {
    const told = sourcesOf.get(`${tracker}/${id}`);
    const items = coverageViewFor(tracker, id, null)?.items ?? [];
    ev.outlets = told ? carriedBy(items, told) : 0;
  }
  return ev ?? null;
}

export function editionTracker(slug: string, locale: Locale): TrackerInfo | null {
  const t = loadAllTrackers().find((x) => x.slug === slug);
  return t ? { name: topicName(slug, t.shortName, locale), ...(t.icon ? { icon: t.icon } : {}) } : null;
}

/**
 * "What comes next": the dates the edition chose and, on the latest one, those
 * of every topic in the two weeks ahead (plan 4.2). An older edition keeps its
 * own, as they were that day.
 */
export function editionDatesOf(view: EditionView, locale: EditionLocale, basePath: string, latest: boolean): DateRow[] {
  const today = latest ? new Date().toISOString().slice(0, 10) : view.date;
  const ahead = !latest ? [] : loadAllTrackers().filter((t) => t.status === 'active').flatMap((t) =>
    datesAhead(loadUpcoming(t.slug), today, EDITION_DATES_DAYS).map((r) => {
      const home = `${basePath}${locale === 'es' ? 'es/' : ''}${t.slug}/`;
      const ev = r.eventId ? editionEvent(t.slug, r.eventId) : null;
      const page = ev && (locale === 'en' || ev.es) ? eventLink({ tracker: t.slug, id: r.eventId!, day: ev.day }, locale, basePath).href : undefined;
      return { slug: t.slug, english: r.title, ...(r.until ? { until: r.until } : {}), row: dateRow(t.slug, r, { locale, basePath, today, href: page, topic: { name: editionTracker(t.slug, locale)?.name ?? t.shortName, href: home } }) };
    }));
  return editionDates(view.next, ahead, { locale, today });
}

/** "Also in the economy", on the latest edition: facts of the last two days, in the page's language where they have one. */
export function economyRows(view: EditionView, locale: EditionLocale, basePath: string): (EventRow & { topic: string; published?: string })[] {
  const told = loadEditions().find((e) => e.date === view.date)?.stories.map((s) => ({ id: s.eventId, title: s.title.en })) ?? [];
  const events = loadAllTrackers().filter((t) => t.status === 'active' && t.domain === 'economy').flatMap((t) =>
    // Not every event of these topics is economic: Hormuz also has its attacks on tankers.
    flattenTimelineEvents(loadTrackerData(t.slug, t.eraLabel).timeline).filter((e) => eventTypeGroupId(e.type) === 'economy').map((e) => ({
      tracker: t.slug, id: e.id, day: e.resolvedDate, title: e.title, sources: e.sources, unverified: e.status === 'unverified', published: firstPublished(e.sources, e.resolvedDate),
    })));
  return economyFacts(events, told, new Date().toISOString().slice(0, 10)).map((e) => {
    const { text, lang } = eventTitle(e.title, locale);
    return { day: e.day, title: text, ...(lang ? { lang } : {}), ...eventLink(e, locale, basePath), topic: editionTracker(e.tracker, locale)?.name ?? e.tracker, ...(e.published ? { published: e.published } : {}) };
  });
}

/** The storyline an event is a step of, as the edition links it. */
function editionStoryline(tracker: string, id: string, locale: EditionLocale, basePath: string): { title: string; href: string; steps: number } | undefined {
  const story = storylineOf(tracker, id)?.story;
  return story && { title: story.title[locale], href: storylinePath(locale, basePath, story.id), steps: story.steps.length };
}

/** The page's data for one edition. */
export function buildEditionView(edition: Edition, locale: EditionLocale, basePath: string, editions: readonly Edition[] = loadEditions()): EditionView {
  return editionView(edition, locale, { basePath, editions, tracker: (slug) => editionTracker(slug, locale), event: editionEvent, storyline: (tracker, id) => editionStoryline(tracker, id, locale, basePath) });
}
