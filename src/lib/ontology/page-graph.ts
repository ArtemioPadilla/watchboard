/**
 * ontology/page-graph.ts — what the event pages and tracker dashboards show
 * of the ontology graph (ontology plan ON-09, spec §7): "Also in" (the other
 * trackers' events of a shared happening), key actors (the catalog entities
 * an event or a tracker names), the evidence behind each related tracker, the
 * latest happenings a tracker shares, and the schema.org things for JSON-LD.
 *
 * The graph is built once per process (`pageGraph()` memoises it; ~0.15 s on
 * the corpus of 2026-12-16) from the same loader as /api/v1/graph/
 * (graph-node.ts) and every helper below is a map lookup, so thousands of
 * event pages add no file reads. The helpers take the graph as an argument
 * and are pure; tests build a small graph with buildPageGraph().
 *
 * Drafts never appear: buildGraph drops their events, links and happening
 * members before anything here sees them.
 */
import type { Graph, GraphEntityInput, GraphInput, Labels, SharedHappening, TrackerNeighbour } from './graph';
import { asName } from './entity-pages';
import { loadGraph } from './graph-node';

export type PageLocale = 'en' | 'es' | 'fr' | 'pt';

/** Entities shown per event and per tracker. */
export const KEY_ACTORS_LIMIT = 6;
/** Shared happenings listed on a dashboard, newest first. */
export const SHARED_HAPPENINGS_LIMIT = 5;

export interface PageGraph {
  graph: Graph;
  catalog: Map<string, GraphEntityInput>;
  /** Built (non-draft) trackers: slug → short name. */
  trackerNames: Map<string, string>;
  eventEntities: GraphInput['eventEntities'];
}

export function buildPageGraph(input: GraphInput, graph: Graph): PageGraph {
  return {
    graph,
    catalog: new Map(input.entities.map((e) => [e.id, e])),
    trackerNames: new Map(
      input.trackers.filter((t) => t.status !== 'draft').map((t) => [t.slug, t.shortName || t.name]),
    ),
    eventEntities: input.eventEntities,
  };
}

let memo: PageGraph | undefined;

/**
 * The graph of the repository at `root` (the project root during
 * `astro build`, as in static-page-data.ts), built on the first call only.
 */
export function pageGraph(root: string = process.cwd()): PageGraph {
  if (!memo) {
    const { input, graph } = loadGraph(root);
    memo = buildPageGraph(input, graph);
  }
  return memo;
}

// ── Entities ──

export interface Actor {
  id: string;
  kind: string;
  /** In the page locale, English when the catalog has no label in it. */
  label: string;
}

export function entityLabel(labels: Labels, locale: PageLocale): string {
  return asName(labels[locale] || labels.en);
}

/** A place's English name in the page locale when the catalog knows it ("Strait of Hormuz" → "Estrecho de Ormuz"), else as it is and marked. */
export function placeName(pg: PageGraph, name: string, locale: PageLocale): { label: string; lang?: 'en' } {
  if (locale === 'en') return { label: name };
  for (const e of pg.graph.entities.values()) {
    if ((e.kind === 'place' || e.kind === 'state') && e.labels.en === name && e.labels[locale]) return { label: e.labels[locale]! };
  }
  return { label: name, lang: 'en' };
}

/** `https://www.wikidata.org/wiki/Q…` for a Wikidata id; undefined for a local `x_…` id. */
export function wikidataUrl(id: string): string | undefined {
  return /^Q\d+$/.test(id) ? `https://www.wikidata.org/wiki/${id}` : undefined;
}

/**
 * The entities an event names, the agent (the entity that opens its title)
 * first and the rest in reading order, at most `limit`. Ids missing from the
 * catalog are skipped.
 */
export function eventActors(
  pg: PageGraph,
  tracker: string,
  eventId: string,
  locale: PageLocale,
  limit = KEY_ACTORS_LIMIT,
): Actor[] {
  if (!pg.trackerNames.has(tracker)) return [];
  const ev = pg.eventEntities[tracker]?.[eventId] as { entities?: string[]; agent?: string } | undefined;
  if (!ev || !Array.isArray(ev.entities)) return [];
  const ids = [...new Set([...(ev.agent ? [ev.agent] : []), ...ev.entities])];
  const out: Actor[] = [];
  for (const id of ids) {
    const e = pg.catalog.get(id);
    if (!e) continue;
    out.push({ id, kind: e.kind, label: entityLabel(e.labels, locale) });
    if (out.length >= limit) break;
  }
  return out;
}

/** The agent of an event, when the extractor found one in the catalog. */
export function eventAgent(pg: PageGraph, tracker: string, eventId: string): string | undefined {
  const ev = pg.eventEntities[tracker]?.[eventId] as { agent?: string } | undefined;
  return ev?.agent && pg.catalog.has(ev.agent) ? ev.agent : undefined;
}

/** A tracker's most-named entities (graph topEntities), in the page locale. */
export function trackerActors(
  pg: PageGraph,
  slug: string,
  locale: PageLocale,
  limit = KEY_ACTORS_LIMIT,
  /** The name the topic is about: nobody is their own key actor. */
  except?: string,
): Array<Actor & { events: number }> {
  const t = pg.graph.trackers.get(slug);
  if (!t) return [];
  return t.topEntities.filter((e) => e.id !== except).slice(0, limit).map((e) => {
    const labels = pg.catalog.get(e.id)?.labels;
    return { id: e.id, kind: e.kind, label: labels ? entityLabel(labels, locale) : e.label, events: e.events };
  });
}

// ── Happenings ──

export interface AlsoInEntry {
  tracker: string;
  trackerName: string;
  event: string;
  date: string;
  title: string;
  /** False when that event has no page of its own (no day-precise date). */
  hasPage: boolean;
}

/**
 * The other trackers' events of the happening this event belongs to, in the
 * happening's order. `hasPage(tracker, eventId)` says whether an event page
 * exists; the caller knows which pages it builds.
 */
export function alsoIn(
  pg: PageGraph,
  tracker: string,
  eventId: string,
  hasPage: (tracker: string, eventId: string) => boolean = () => true,
): { happening: string; entries: AlsoInEntry[] } | null {
  const hp = pg.graph.happeningOfEvent.get(`${tracker}/${eventId}`);
  if (!hp) return null;
  const h = pg.graph.happenings.get(hp);
  if (!h) return null;
  const entries = h.events
    .filter((m) => m.tracker !== tracker && pg.trackerNames.has(m.tracker))
    .map((m) => ({
      tracker: m.tracker,
      trackerName: pg.trackerNames.get(m.tracker)!,
      event: m.event,
      date: m.date,
      title: m.title,
      hasPage: hasPage(m.tracker, m.event),
    }));
  return entries.length > 0 ? { happening: hp, entries } : null;
}

/**
 * Point "Also in" entries at the event pages the build creates: the date
 * becomes the page's day (`pageDay`: the event's `year` as the loader
 * resolves it), and an entry with no page keeps its date and gets
 * `hasPage: false`. The happening records the day it was grouped on, which
 * is not always the page's ("Apr 29" filed in 2026-04-30.json), and an event
 * whose `year` does not resolve has no page; links from the recorded date
 * were 404s in both cases.
 */
export function onEventPages<E extends AlsoInEntry>(
  entries: readonly E[],
  pageDay: (tracker: string, event: string) => string | undefined,
): E[] {
  return entries.map((e) => {
    const day = pageDay(e.tracker, e.event);
    return day ? { ...e, date: day, hasPage: true } : { ...e, hasPage: false };
  });
}

export interface SharedHappeningView extends SharedHappening {
  others: Array<{ slug: string; name: string }>;
}

/** The latest happenings a tracker shares with others, newest first. */
export function trackerSharedHappenings(
  pg: PageGraph,
  slug: string,
  limit = SHARED_HAPPENINGS_LIMIT,
): SharedHappeningView[] {
  const t = pg.graph.trackers.get(slug);
  if (!t) return [];
  return t.happenings.slice(0, limit).map((h) => ({
    ...h,
    others: h.trackers
      .filter((s) => pg.trackerNames.has(s))
      .map((s) => ({ slug: s, name: pg.trackerNames.get(s)! })),
  }));
}

/** Evidence behind each typed related tracker: slug → counts. */
export function neighbourEvidence(pg: PageGraph, slug: string): Map<string, TrackerNeighbour['evidence']> {
  const t = pg.graph.trackers.get(slug);
  return new Map((t?.neighbours ?? []).map((n) => [n.slug, n.evidence]));
}

// ── JSON-LD ──

const SCHEMA_TYPE: Record<string, string> = {
  person: 'Person',
  organization: 'Organization',
  armed_group: 'Organization',
  state: 'Country',
  place: 'Place',
};

/** A schema.org thing for an entity: type by kind, English name, Wikidata as sameAs. */
export function entityThing(pg: PageGraph, id: string): Record<string, string> | undefined {
  const e = pg.catalog.get(id);
  if (!e) return undefined;
  const sameAs = wikidataUrl(id);
  return {
    '@type': SCHEMA_TYPE[e.kind] ?? 'Thing',
    name: e.labels.en,
    ...(sameAs ? { sameAs } : {}),
  };
}

/**
 * `about` (the event's agent) and `mentions` (the other entities shown) for
 * a NewsArticle. Empty object when the event names no catalog entity.
 */
export function eventEntitiesJsonLd(
  pg: PageGraph,
  tracker: string,
  eventId: string,
  limit = KEY_ACTORS_LIMIT,
): { about?: Record<string, string>[]; mentions?: Record<string, string>[] } {
  const actors = eventActors(pg, tracker, eventId, 'en', limit);
  if (actors.length === 0) return {};
  const agent = eventAgent(pg, tracker, eventId);
  const about = agent ? [entityThing(pg, agent)!] : [];
  const mentions = actors.filter((a) => a.id !== agent).map((a) => entityThing(pg, a.id)!);
  return {
    ...(about.length > 0 ? { about } : {}),
    ...(mentions.length > 0 ? { mentions } : {}),
  };
}
