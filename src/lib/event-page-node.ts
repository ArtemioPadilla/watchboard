/**
 * event-page-node.ts — the data of every event page, read once per build
 * (plan 3.1). The page's frontmatter has no type gate, so what used to live
 * in its getStaticPaths is here; EventPage.astro only draws it.
 *
 * Apart from event-view.ts because data.ts needs Vite.
 */
import { loadTrackerData } from './data';
import { loadEditions } from './edition-node';
import { eventPlacesFor } from './event-places-build';
import { eventToSlug } from './event-slug';
import type { EventLocale, Place } from './event-view';
import { ogEventCutoff } from './og-event-policy';
import { alsoIn, onEventPages, pageGraph, type AlsoInEntry } from './ontology/page-graph';
import { proposeRelations } from './ontology/relations';
import { buildStoryLinks, type StoryStep } from './ontology/story-links';
import type { Meta } from './schemas';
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

let corpus: LoadedTracker[] | null = null;

/** Every built tracker's events in English, by date, with the places known. */
function loadCorpus(): LoadedTracker[] {
  if (corpus) return corpus;
  corpus = [];
  for (const config of loadAllTrackers().filter((t) => t.status !== 'draft')) {
    let data;
    try {
      data = loadTrackerData(config.slug, config.eraLabel);
    } catch (err) {
      console.warn(`[event-pages] Skipping tracker "${config.slug}": ${err}`);
      continue;
    }
    const allEvents = flattenTimelineEvents(data.timeline).sort((a, b) => a.resolvedDate.localeCompare(b.resolvedDate));
    const places = new Map<string, Place>();
    for (const p of eventPlacesFor(config, data)) places.set(p.id, { label: p.place, lat: p.lat, lon: p.lon });
    // A point the pipeline filed for the event itself (same id) says where better than its headline.
    for (const p of data.mapPoints) places.set(p.id, { label: p.label, lat: p.lat, lon: p.lon });
    corpus.push({ config, allEvents, meta: data.meta, places });
  }
  return corpus;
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

/** One path per event page. */
export function eventPagePaths(): EventPagePath[] {
  const loaded = loadCorpus();
  // Every tracker's events first, so "Also in" and the story steps link only
  // to pages this build creates.
  const pageDays = new Map<string, string>();
  for (const { config, allEvents } of loaded) for (const ev of allEvents) pageDays.set(key(config.slug, ev.id), ev.resolvedDate);
  const pageDay = (tracker: string, id: string): string | undefined => pageDays.get(key(tracker, id));

  const graph = pageGraph();
  const all = loaded.flatMap(({ config, allEvents }) => allEvents.map((e) => ({ tracker: config.slug, id: e.id, date: e.resolvedDate, title: e.title, detail: e.detail })));
  const links = buildStoryLinks({ events: all, relations: proposeRelations(all, { rejected: rejectedRelations() }).relations });
  const reasons = editionReasons('en');

  const paths: EventPagePath[] = [];
  for (const { config, allEvents, meta, places } of loaded) {
    // Same input as the OG route's getStaticPaths, so both agree on which
    // events have their own card (src/lib/og-event-policy.ts).
    const ogCutoff = ogEventCutoff(allEvents);
    allEvents.forEach((event, i) => {
      const k = key(config.slug, event.id);
      paths.push({
        params: { tracker: config.slug, slug: eventToSlug(event.resolvedDate, event.id) },
        props: {
          config, event, allEvents, ogCutoff, meta,
          adjacentEvents: { prev: allEvents.slice(Math.max(0, i - 2), i), next: allEvents.slice(i + 1, i + 3) },
          alsoIn: onEventPages(alsoIn(graph, config.slug, event.id)?.entries ?? [], pageDay),
          story: { before: links.before(config.slug, event.id), after: links.after(config.slug, event.id) },
          place: places.get(event.id),
          why: event.whyItMatters ?? reasons.get(k),
        },
      });
    });
  }
  return paths;
}
