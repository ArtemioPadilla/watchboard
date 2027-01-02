/**
 * event-page-node.ts — the data of every event page, read once per build
 * (plan 3.1). The page's frontmatter has no type gate, so what used to live
 * in its getStaticPaths is here; EventPage.astro only draws it.
 *
 * In Spanish (plan 3.2) the corpus is the same, with the text of each event
 * translated where it is; a page is built only for the events whose text is
 * (`SeoIndex.spanishEvents`), and what it links to is Spanish where it can be.
 *
 * Apart from event-view.ts because data.ts needs Vite.
 */
import { loadTrackerData } from './data';
import { loadEditions } from './edition-node';
import { eventPlacesFor } from './event-places-build';
import { eventPermalink, eventToSlug } from './event-slug';
import type { EventLocale, Place } from './event-view';
import { OG_EVENT_WINDOW_DAYS_ES, ogEventCutoff } from './og-event-policy';
import { alsoIn, onEventPages, pageGraph, placeName, type AlsoInEntry } from './ontology/page-graph';
import { proposeRelations } from './ontology/relations';
import { buildStoryLinks, type StoryLinks, type StoryStep } from './ontology/story-links';
import type { Meta } from './schemas';
import { getSeoIndex } from './seo-index';
import { storylinePath } from './storylines';
import { storylineNeighbours, storylineOf } from './storylines-node';
import { readRepoJson } from './static-page-data';
import { flattenTimelineEvents, type FlatEvent } from './timeline-utils';
import type { TrackerConfig } from './tracker-config';
import { loadAllTrackers } from './tracker-registry';

export interface EventPageProps {
  config: TrackerConfig;
  event: FlatEvent;
  /** The events next to it by date, for an event whose story has no known steps. */
  adjacentEvents: { prev: FlatEvent[]; next: FlatEvent[] };
  allEvents: FlatEvent[];
  ogCutoff: string | null;
  /** Other trackers' events of the same happening (ON-09); [] when none. */
  alsoIn?: AlsoInEntry[];
  /** The steps of its story on each side (story-links.ts). */
  story?: { before: StoryStep[]; after: StoryStep[] };
  /** The storyline it is a step of (plan 5.2), whose steps are then the ones on each side. */
  storyline?: { title: string; href: string; n: number; of: number };
  /** Where it happened, when the tracker's map or its headline says so. */
  place?: Place;
  /** Why it matters: the event's own line, else the one of the edition that told it. */
  why?: string;
  /** The tracker's meta, for the site footer. */
  meta?: Meta;
}

export interface EventPagePath {
  params: { tracker: string; slug: string };
  props: EventPageProps;
}

interface LoadedTracker { config: TrackerConfig; allEvents: FlatEvent[]; meta: Meta; places: Map<string, Place> }

const key = (tracker: string, id: string): string => `${tracker}/${id}`;

/** The events of these trackers in one language, by date. */
function load(trackers: readonly TrackerConfig[], locale: EventLocale): LoadedTracker[] {
  const corpus: LoadedTracker[] = [];
  for (const config of trackers) {
    let data;
    try {
      data = loadTrackerData(config.slug, config.eraLabel, locale);
    } catch (err) {
      console.warn(`[event-pages] Skipping tracker "${config.slug}": ${err}`);
      continue;
    }
    const english = new Set(data.englishFallback?.eventIds ?? []);
    const allEvents = flattenTimelineEvents(data.timeline).sort((a, b) => a.resolvedDate.localeCompare(b.resolvedDate))
      .map((e): FlatEvent => (english.has(e.id) ? { ...e, lang: 'en' } : e));
    corpus.push({ config, allEvents, meta: data.meta, places: locale === 'en' ? placesOf(config, data) : new Map() });
  }
  return corpus;
}

/** Where each event happened, by id. Read in the English data: the places are found in its headlines. */
function placesOf(config: TrackerConfig, data: ReturnType<typeof loadTrackerData>): Map<string, Place> {
  const places = new Map<string, Place>();
  for (const p of eventPlacesFor(config, data)) places.set(p.id, { label: p.place, lat: p.lat, lon: p.lon });
  // A point the pipeline filed for the event itself (same id) says where better than its headline.
  for (const p of data.mapPoints) places.set(p.id, { label: p.label, lat: p.lat, lon: p.lon });
  return places;
}

/** `later|earlier` pairs a person rejected (ontology/relations/overrides.json). */
function rejectedRelations(): Set<string> {
  const raw = readRepoJson<{ reject?: { later: string; earlier: string }[] }>('ontology/relations/overrides.json');
  return new Set((raw?.reject ?? []).map((r) => `${r.later}|${r.earlier}`));
}

/** "Why it matters" of the editions, by event: the sentence the edition's rules let through. */
export function editionReasons(locale: EventLocale): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of loadEditions()) {
    for (const s of e.stories) {
      const why = s.why?.[locale];
      if (why && !out.has(key(s.tracker, s.eventId))) out.set(key(s.tracker, s.eventId), why);
    }
  }
  return out;
}

interface Corpus { loaded: LoadedTracker[]; pageDay: (tracker: string, id: string) => string | undefined; links: StoryLinks }
let corpus: Corpus | null = null;

/** Every built tracker in English: the pages there are and the steps of each story, read once per build. */
function englishCorpus(): Corpus {
  if (corpus) return corpus;
  const loaded = load(loadAllTrackers().filter((t) => t.status !== 'draft'), 'en');
  // Every tracker's events first, so "Also in" and the story steps link only
  // to pages this build creates.
  const pageDays = new Map<string, string>();
  for (const { config, allEvents } of loaded) for (const ev of allEvents) pageDays.set(key(config.slug, ev.id), ev.resolvedDate);
  // Relations are read in the English titles, whatever the page's language.
  const all = loaded.flatMap(({ config, allEvents }) => allEvents.map((e) => ({ tracker: config.slug, id: e.id, date: e.resolvedDate, title: e.title, detail: e.detail })));
  const links = buildStoryLinks({ events: all, relations: proposeRelations(all, { rejected: rejectedRelations() }).relations });
  corpus = { loaded, links, pageDay: (tracker, id) => pageDays.get(key(tracker, id)) };
  return corpus;
}

/** One path per event page: in Spanish, only the events whose text is. */
export function eventPagePaths(locale: EventLocale = 'en'): EventPagePath[] {
  const { loaded: english, pageDay, links } = englishCorpus();
  const spanish = getSeoIndex().spanishEvents ?? new Set<string>();
  const topics = new Set([...spanish].map((path) => path.split('/')[1]));
  const loaded = locale === 'en' ? english : load(english.map((x) => x.config).filter((c) => topics.has(c.slug)), locale);
  const placesBySlug = new Map(english.map((x) => [x.config.slug, x.places]));
  const graph = pageGraph();
  const reasons = editionReasons(locale);
  const placeOf = (tracker: string, id: string): Place | undefined => {
    const place = placesBySlug.get(tracker)?.get(id);
    return place && { ...place, ...placeName(graph, place.label, locale) };
  };

  const basePath = import.meta.env.BASE_URL || '/';
  const paths: EventPagePath[] = [];
  for (const { config, allEvents, meta } of loaded) {
    // Same input as the OG route's getStaticPaths, so both agree on which
    // events have their own card (src/lib/og-event-policy.ts).
    const ogCutoff = ogEventCutoff(allEvents, locale === 'es' ? OG_EVENT_WINDOW_DAYS_ES : undefined);
    allEvents.forEach((event, i) => {
      if (locale === 'es' && !spanish.has(eventPermalink(config.slug, event.resolvedDate, event.id))) return;
      const k = key(config.slug, event.id);
      const line = storylineOf(config.slug, event.id);
      paths.push({
        params: { tracker: config.slug, slug: eventToSlug(event.resolvedDate, event.id) },
        props: {
          config, event, allEvents, ogCutoff, meta,
          adjacentEvents: { prev: allEvents.slice(Math.max(0, i - 2), i), next: allEvents.slice(i + 1, i + 3) },
          alsoIn: onEventPages(alsoIn(graph, config.slug, event.id)?.entries ?? [], pageDay),
          story: line ? storylineNeighbours(line, config.slug) : { before: links.before(config.slug, event.id), after: links.after(config.slug, event.id) },
          ...(line ? { storyline: { title: line.story.title[locale], href: storylinePath(locale, basePath, line.story.id), n: line.n, of: line.story.steps.length } } : {}),
          place: placeOf(config.slug, event.id),
          why: event.whyItMatters ?? reasons.get(k),
        },
      });
    });
  }
  return paths;
}
