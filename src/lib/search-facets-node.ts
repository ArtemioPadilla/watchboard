/**
 * search-facets-node.ts — the search facets (search-facets.ts) of an event
 * page, a tracker dashboard and an entity page, looked up in the ontology
 * graph. Build-time only: pageGraph() reads the repository with node:fs, so
 * never import this file from a React island.
 */
import type { Locale } from '../i18n/translations';
import { topicName } from './local-text';
import type { TrackerConfig } from './tracker-config';
import type { EntityPage } from './ontology/entity-pages';
import { entityLabel, eventActors, pageGraph, trackerActors, type PageGraph } from './ontology/page-graph';
import {
  ENTITY_FACETS_PER_PAGE,
  TRACKER_FACETS_PER_ENTITY,
  buildFacets,
  eventTypeValue,
  periodOf,
  periodsBetween,
  topFacetEntities,
  topicValues,
  yearOf,
  type Facet,
} from './search-facets';

const topMemo = new WeakMap<PageGraph, Set<string>>();

/** The entities allowed as filter values, computed once per graph. */
export function facetEntityIds(pg: PageGraph = pageGraph()): Set<string> {
  let top = topMemo.get(pg);
  if (!top) topMemo.set(pg, (top = topFacetEntities(pg.graph.entities.values())));
  return top;
}

type TrackerFacetInput = Pick<TrackerConfig, 'slug' | 'name' | 'shortName' | 'topics' | 'startDate' | 'endDate'>;

const trackerValue = (config: TrackerFacetInput, locale: Locale): string => topicName(config.slug, config.shortName || config.name, locale);

/** An event page: the tracker's topics, the event's type group, its top actors, tracker and period. */
export function eventPageFacets(
  config: TrackerFacetInput,
  event: { id: string; type?: string; resolvedDate: string },
  locale: Locale = 'en',
  pg: PageGraph = pageGraph(),
): Facet[] {
  const allowed = facetEntityIds(pg);
  // Every actor the event names, then the allowed ones: the per-page cap
  // applies after the filter, so a minor first actor does not push out a top one.
  const actors = eventActors(pg, config.slug, event.id, locale, Number.POSITIVE_INFINITY)
    .filter((a) => allowed.has(a.id))
    .slice(0, ENTITY_FACETS_PER_PAGE);
  const year = yearOf(event.resolvedDate);
  return buildFacets(
    {
      topic: topicValues(config.topics, locale),
      type: [eventTypeValue(event.type, locale)],
      entity: actors.map((a) => a.label),
      tracker: [trackerValue(config, locale)],
      period: year === undefined ? [] : [periodOf(year, locale)],
    },
    locale,
  );
}

/**
 * A tracker dashboard: its topics, its top actors, its own name and every
 * period from its start to its end (today for an open tracker). No event
 * type: a dashboard is not one event.
 */
export function trackerPageFacets(
  config: TrackerFacetInput,
  locale: Locale,
  now: Date = new Date(),
  pg: PageGraph = pageGraph(),
): Facet[] {
  const allowed = facetEntityIds(pg);
  const actors = trackerActors(pg, config.slug, locale, Number.POSITIVE_INFINITY)
    .filter((a) => allowed.has(a.id))
    .slice(0, ENTITY_FACETS_PER_PAGE);
  const from = yearOf(config.startDate);
  const to = Math.min(yearOf(config.endDate) ?? now.getUTCFullYear(), now.getUTCFullYear());
  return buildFacets(
    {
      topic: topicValues(config.topics, locale),
      entity: actors.map((a) => a.label),
      tracker: [trackerValue(config, locale)],
      period: from === undefined ? [] : periodsBetween(from, to, locale),
    },
    locale,
  );
}

/**
 * An entity page: the entity itself when it is a top entity, the trackers
 * that name it most, and the periods of the facts it lists. No topic: an
 * entity has none of its own, and borrowing every tracker's would tag
 * "United States" with half the vocabulary.
 */
export function entityPageFacets(page: EntityPage, locale: Locale, pg: PageGraph = pageGraph()): Facet[] {
  const allowed = facetEntityIds(pg);
  const trackers = [...page.trackers]
    .sort((a, b) => b.events - a.events || a.slug.localeCompare(b.slug))
    .slice(0, TRACKER_FACETS_PER_ENTITY);
  return buildFacets(
    {
      entity: allowed.has(page.id) ? [entityLabel(page.labels, locale)] : [],
      tracker: trackers.map((tr) => topicName(tr.slug, tr.name, locale)),
      period: page.items.flatMap((item) => {
        const y = yearOf(item.date);
        return y === undefined ? [] : [periodOf(y, locale)];
      }),
    },
    locale,
  );
}
