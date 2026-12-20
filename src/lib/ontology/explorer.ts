/**
 * ontology/explorer.ts — the data behind the graph explorer (/graph/,
 * /es/graph/): a small search index, one ego-network file per node (entity,
 * tracker, happening) and the story arcs that cross trackers.
 *
 * Written by scripts/generate-api.ts (through explorer-node.ts) under
 * public/api/v1/graph/explorer/, next to the ON-08 graph files, and fetched
 * by the island one node at a time, so the page never loads the corpus:
 *
 *   graph/explorer/index.json                  topics, type groups, tracker names, counts (fetched with the page)
 *   graph/explorer/search.json                 search entries: labels and aliases in en/es/fr/pt (fetched on the first search)
 *   graph/explorer/nodes/{e|t|h}/{id}.json     the node, its top neighbours by evidence, its latest events, events per month
 *   graph/explorer/arcs.json                   arcs (arcs.ts) with a typed relation or that cross trackers
 *
 * Pure: the graph, its input, the corpus's events and the arcs come in as
 * arguments. Nothing here is a model's output; every neighbour carries the
 * evidence it was ranked by (events in common, articles in common…).
 */
import { eventToSlug } from '../event-slug';
import { addDays, buildArcs, type Arc, type ArcEvent, type ArcLinkKind } from './arcs';
import type { Graph, GraphInput, GraphRelationInput, Labels } from './graph';
import { laterOf, type EventRelation } from './relations';
import { searchKey } from './explorer-view';

export const EXPLORER_VERSION = 1;
/** Neighbours kept per node and per kind of neighbour, strongest evidence first. */
export const MAX_ENTITY_NEIGHBOURS = 12;
export const MAX_TRACKER_NEIGHBOURS = 10;
export const MAX_HAPPENING_NEIGHBOURS = 8;
/** Latest events listed per node (the month counts cover all of them). */
export const MAX_NODE_EVENTS = 25;

export type NodeKind = 'e' | 't' | 'h';
export type OtherLocale = 'es' | 'fr' | 'pt';
export type LocalLabels = Partial<Record<OtherLocale, string>>;

/** One event of the corpus, as the explorer shows it. */
export interface ExplorerEventInput {
  tracker: string;
  id: string;
  /** YYYY-MM-DD the event page is built from; null when it has none (and so no page). */
  date: string | null;
  title: string;
  /** Best (lowest) tier among its sources; null without sources. */
  tier: number | null;
  /** Vocabulary type id (event-types.ts `resolveTypeId`). */
  typeId: string;
  unverified?: boolean;
  happening?: string;
}

/** A dated office or role (dated statements, W8); shown only when a provider exists. */
export interface CurrentRole {
  role: string;
  of?: string;
  since?: string;
  sourceUrl?: string;
}

export interface SearchEntry {
  k: NodeKind;
  id: string;
  /** English label (tracker: its name). */
  l: string;
  /** Labels in the other locales, where they differ from `l`. */
  L?: LocalLabels;
  /** Other names that find the node (aliases, full name), as search keys (`searchKey`). */
  n?: string[];
  /** Entity kind (person, state…); `d` for a happening's date. */
  s?: string;
  d?: string;
  /** Weight for ranking: facts (entity), events (tracker), member events (happening). */
  w: number;
}

export interface Evidence {
  /** Events that name both (entity ↔ entity) or the entity's events in the tracker (entity ↔ tracker). */
  events?: number;
  sharedArticles?: number | null;
  sharedHappenings?: number;
  /** tracker.json `related` relation. */
  relation?: string;
  /** Trackers that tell a happening. */
  trackers?: number;
  /** Relation type (causes/respondsTo) of a happening ↔ happening edge. */
  link?: string;
}

export interface ExplorerNeighbour {
  k: NodeKind;
  id: string;
  l: string;
  L?: LocalLabels;
  s?: string;
  /** Ranking weight within its kind (the evidence summed). */
  w: number;
  ev: Evidence;
  /** Newest date of the evidence; the period filter hides a neighbour with none in the period. */
  last?: string;
  /** Topic ids of an entity or happening (from its trackers); a tracker's are in the file's `trackers` map. */
  topics?: string[];
  /** The neighbour has its own public page (entity page, dashboard). */
  page?: boolean;
}

export interface ExplorerEvent {
  tr: string;
  id: string;
  d: string | null;
  ti: string;
  tier: number | null;
  ty: string;
  u?: 1;
  h?: string;
  /** Event page slug (`/{tr}/events/{p}/`); absent when the event has no page. */
  p?: string;
  /** Id of the story arc the event belongs to. */
  a?: string;
}

export interface ExplorerNode {
  k: NodeKind;
  id: string;
  l: string;
  L?: LocalLabels;
  s?: string;
  desc?: string;
  date?: string;
  topics: string[];
  counts: { events: number; facts?: number; trackers: number; happenings: number };
  page: boolean;
  roles?: CurrentRole[];
}

export interface ExplorerNodeFile {
  node: ExplorerNode;
  neighbours: ExplorerNeighbour[];
  events: ExplorerEvent[];
  /** YYYY-MM → events, every event of the node (not only the listed ones). */
  months: Record<string, number>;
  /** Tracker slug → its name and topics, for every tracker the file mentions. */
  trackers: Record<string, { n: string; es?: string; topics: string[] }>;
  arcs: string[];
}

export interface ExplorerArcStep {
  tr: string;
  e: string;
  d: string;
  ti: string;
  h?: string;
  link?: { kind: ArcLinkKind; to: string };
  p?: string;
}

export interface ExplorerArc {
  id: string;
  trackers: string[];
  start: string;
  end: string;
  steps: ExplorerArcStep[];
}

export interface ExplorerIndex {
  version: number;
  asOf: string;
  counts: { entities: number; trackers: number; happenings: number; arcs: number };
  topics: Array<{ id: string; label: Labels }>;
  types: Array<{ id: string; label: Labels }>;
  /** Tracker slug → short name (and Spanish name), for arcs and labels. */
  trackers: Record<string, { n: string; es?: string }>;
}

/** graph/explorer/search.json: fetched when the reader starts searching, not with the page. */
export interface ExplorerSearchFile {
  nodes: SearchEntry[];
}

export interface ExplorerBuildInput {
  input: GraphInput;
  graph: Graph;
  /** `${tracker}/${id}` → the event. */
  events: ReadonlyMap<string, ExplorerEventInput>;
  /** Entities that have a public page (entity-pages.ts). */
  entityPages: ReadonlySet<string>;
  arcs: ExplorerArc[];
  /** Type groups of the vocabulary, for the type filter. */
  typeGroups: Array<{ id: string; label: Labels }>;
  trackerNamesEs?: Readonly<Record<string, string>>;
  roles?: (entityId: string) => CurrentRole[];
  asOf: string;
}

export interface ExplorerOutput {
  index: ExplorerIndex;
  search: ExplorerSearchFile;
  nodes: Array<{ kind: NodeKind; id: string; file: ExplorerNodeFile }>;
  arcs: ExplorerArc[];
}

const OTHER_LOCALES: OtherLocale[] = ['es', 'fr', 'pt'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Labels in es/fr/pt that differ from the English one. */
export function localLabels(labels: Labels): LocalLabels | undefined {
  const out: LocalLabels = {};
  for (const l of OTHER_LOCALES) {
    const v = labels[l];
    if (typeof v === 'string' && v.trim() && v !== labels.en) out[l] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Aliases kept per node in the search index (the catalog has up to ~40 for a country). */
export const MAX_SEARCH_NAMES = 12;

/**
 * Extra search keys for a node: `extra` names as search keys, without the
 * ones its labels already give, keys under three characters ("ca", "ge" find
 * everything and mean nothing) and at most MAX_SEARCH_NAMES.
 */
export function searchNames(primary: string, local: LocalLabels | undefined, extra: Array<string | undefined>): string[] | undefined {
  const seen = new Set([primary, ...Object.values(local ?? {})].map(searchKey));
  const out: string[] = [];
  for (const n of extra) {
    if (typeof n !== 'string') continue;
    const k = searchKey(n);
    if (k.length < 3 || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= MAX_SEARCH_NAMES) break;
  }
  return out.length ? out : undefined;
}

const monthOf = (d: string | null): string | null => (d && DAY.test(d) ? d.slice(0, 7) : null);
const newer = (a: string | undefined, b: string | null | undefined): string | undefined =>
  b && DAY.test(b) && (!a || b > a) ? b : a;

function toExplorerEvent(e: ExplorerEventInput, arcOf: ReadonlyMap<string, string>): ExplorerEvent {
  const key = `${e.tracker}/${e.id}`;
  const arc = arcOf.get(key);
  return {
    tr: e.tracker,
    id: e.id,
    d: e.date,
    ti: e.title,
    tier: e.tier,
    ty: e.typeId,
    ...(e.unverified ? { u: 1 as const } : {}),
    ...(e.happening ? { h: e.happening } : {}),
    ...(e.date && DAY.test(e.date) ? { p: eventToSlug(e.date, e.id) } : {}),
    ...(arc ? { a: arc } : {}),
  };
}

/** Newest first, undated last; ties by tracker and id so output is stable. */
export function byDateDesc(a: { date: string | null; tracker: string; id: string }, b: { date: string | null; tracker: string; id: string }): number {
  const da = a.date ?? '';
  const db = b.date ?? '';
  return db.localeCompare(da) || a.tracker.localeCompare(b.tracker) || a.id.localeCompare(b.id);
}

/** Events per YYYY-MM. */
export function monthCounts(dates: Iterable<string | null>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of dates) {
    const m = monthOf(d);
    if (m) out[m] = (out[m] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** The topics most of `trackers` (slug → weight) carry, at most `max`. */
export function topicsFromTrackers(weights: ReadonlyMap<string, number>, topicsOf: (slug: string) => string[], max = 4): string[] {
  const score = new Map<string, number>();
  for (const [slug, w] of weights) for (const t of topicsOf(slug)) score.set(t, (score.get(t) ?? 0) + w);
  return [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([t]) => t);
}

/**
 * Story arcs worth a view: arcs.ts arcs that hold a typed relation
 * (causes/respondsTo) or a happening link across trackers. Arcs are computed
 * as of every date a stored relation ends on, plus `asOf` (arcs.ts only looks
 * LOOKBACK_DAYS back), and an arc seen from two dates is kept once, in its
 * longest form.
 */
export function explorerArcs(events: ArcEvent[], relations: GraphRelationInput[], asOf: string): Arc[] {
  const rels = relations.filter((r): r is GraphRelationInput & { type: 'causes' | 'respondsTo' } => r.type === 'causes' || r.type === 'respondsTo') as unknown as EventRelation[];
  const anchors = new Set<string>([asOf]);
  for (const r of rels) {
    const d = laterOf(r).date;
    if (DAY.test(d) && d <= asOf) anchors.add(d);
  }
  const byTracker = new Map<string, ArcEvent[]>();
  for (const e of events) {
    const list = byTracker.get(e.tracker) ?? [];
    list.push(e);
    byTracker.set(e.tracker, list);
  }
  const candidates: Arc[] = [];
  for (const anchor of [...anchors].sort()) {
    const from = addDays(anchor, -30);
    // Only the trackers a relation or a happening of the window touches: the thread
    // links of the rest cannot join a kept arc to anything that makes it kept.
    const touched = new Set<string>();
    for (const r of rels) {
      const d = laterOf(r).date;
      if (d >= from && d <= anchor) {
        touched.add(r.from.tracker);
        touched.add(r.to.tracker);
      }
    }
    for (const e of events) if (e.happening && e.date && e.date >= from && e.date <= anchor) touched.add(e.tracker);
    if (touched.size === 0) continue;
    const input = [...touched].sort().flatMap((t) => byTracker.get(t) ?? []);
    for (const arc of buildArcs({ events: input, relations: rels }, anchor)) {
      if (arcWorthShowing(arc)) candidates.push(arc);
    }
  }
  // Same story seen from several anchors: keep the longest, then the newest.
  candidates.sort((a, b) => b.steps.length - a.steps.length || b.end.localeCompare(a.end) || a.id.localeCompare(b.id));
  const claimed = new Set<string>();
  const kept: Arc[] = [];
  for (const arc of candidates) {
    const keys = arc.steps.map((s) => `${s.tracker}/${s.event}`);
    if (keys.some((k) => claimed.has(k))) continue;
    for (const k of keys) claimed.add(k);
    kept.push(arc);
  }
  return kept.sort((a, b) => b.end.localeCompare(a.end) || a.id.localeCompare(b.id));
}

/**
 * An arc the explorer lists: one holding a typed relation, or a shared
 * happening that the story then follows (a thread). A happening alone is one
 * fact told twice, not a story: its node already shows it.
 */
export function arcWorthShowing(arc: Pick<Arc, 'steps'>): boolean {
  const kinds = new Set(arc.steps.map((s) => s.link?.kind));
  return kinds.has('causes') || kinds.has('respondsTo') || (kinds.has('happening') && kinds.has('thread'));
}

/** arcs.ts arcs with event page slugs, as arcs.json stores them. */
export function toExplorerArcs(arcs: Arc[], hasPage: (tracker: string, id: string) => boolean): ExplorerArc[] {
  return arcs.map((a) => ({
    id: a.id,
    trackers: a.trackers,
    start: a.start,
    end: a.end,
    steps: a.steps.map((s) => ({
      tr: s.tracker,
      e: s.event,
      d: s.date,
      ti: s.title,
      ...(s.happening ? { h: s.happening } : {}),
      ...(s.link ? { link: s.link } : {}),
      ...(hasPage(s.tracker, s.event) ? { p: eventToSlug(s.date, s.event) } : {}),
    })),
  }));
}

export function buildExplorer(b: ExplorerBuildInput): ExplorerOutput {
  const { input, graph, events } = b;
  const catalog = new Map(input.entities.map((e) => [e.id, e]));
  const trackerCfg = new Map(input.trackers.map((t) => [t.slug, t]));
  const topicsOf = (slug: string): string[] => graph.trackers.get(slug)?.topics.map((t) => t.id) ?? [];
  const trackerName = (slug: string): string => {
    const t = trackerCfg.get(slug);
    return t ? t.shortName || t.name : slug;
  };
  const trackerInfo = (slug: string) => {
    const es = b.trackerNamesEs?.[slug];
    return { n: trackerName(slug), ...(es && es !== trackerName(slug) ? { es } : {}), topics: topicsOf(slug) };
  };

  const arcOf = new Map<string, string>();
  for (const a of b.arcs) for (const s of a.steps) arcOf.set(`${s.tr}/${s.e}`, a.id);

  // Entity ↔ event index, over the trackers the graph shows.
  const entityEvents = new Map<string, string[]>();
  const eventsByTracker = new Map<string, ExplorerEventInput[]>();
  for (const e of events.values()) {
    if (!graph.trackers.has(e.tracker)) continue;
    const list = eventsByTracker.get(e.tracker) ?? [];
    list.push(e);
    eventsByTracker.set(e.tracker, list);
  }
  const coMentions = new Map<string, Map<string, { n: number; last?: string }>>();
  const entityTrackerLast = new Map<string, Map<string, string | undefined>>();
  for (const slug of [...graph.trackers.keys()].sort()) {
    for (const [eventId, ev] of Object.entries(input.eventEntities[slug] ?? {})) {
      const key = `${slug}/${eventId}`;
      const date = events.get(key)?.date ?? null;
      const ids = [...new Set(ev.entities)].filter((id) => graph.entities.has(id));
      for (const id of ids) {
        const list = entityEvents.get(id) ?? [];
        list.push(key);
        entityEvents.set(id, list);
        let lastByTracker = entityTrackerLast.get(id);
        if (!lastByTracker) entityTrackerLast.set(id, (lastByTracker = new Map()));
        lastByTracker.set(slug, newer(lastByTracker.get(slug), date));
      }
      for (let i = 0; i < ids.length; i++) {
        for (let j = 0; j < ids.length; j++) {
          if (i === j) continue;
          let m = coMentions.get(ids[i]);
          if (!m) coMentions.set(ids[i], (m = new Map()));
          const c = m.get(ids[j]) ?? { n: 0 };
          c.n++;
          c.last = newer(c.last, date);
          m.set(ids[j], c);
        }
      }
    }
  }

  const entityTopics = new Map<string, string[]>();
  for (const e of graph.entities.values()) {
    entityTopics.set(e.id, topicsFromTrackers(new Map(e.trackers.slice(0, 5).map((t) => [t.slug, t.events])), topicsOf, 4));
  }
  const happeningTopics = (id: string): string[] => {
    const h = graph.happenings.get(id);
    return h ? topicsFromTrackers(new Map(h.events.map((m) => [m.tracker, 1])), topicsOf, 4) : [];
  };

  const entityNeighbour = (id: string, ev: Evidence, w: number, last?: string): ExplorerNeighbour => {
    const e = graph.entities.get(id)!;
    const L = localLabels(e.labels);
    return { k: 'e', id, l: e.labels.en, ...(L ? { L } : {}), s: e.kind, w, ev, ...(last ? { last } : {}), topics: entityTopics.get(id) ?? [], page: b.entityPages.has(id) };
  };
  const trackerNeighbour = (slug: string, ev: Evidence, w: number, last?: string): ExplorerNeighbour => {
    const es = b.trackerNamesEs?.[slug];
    // A tracker's topics ride once in the file's `trackers` map, not on every edge.
    return { k: 't', id: slug, l: trackerName(slug), ...(es && es !== trackerName(slug) ? { L: { es } } : {}), w, ev, ...(last ? { last } : {}), page: true };
  };
  const happeningNeighbour = (id: string, ev: Evidence = {}): ExplorerNeighbour => {
    const h = graph.happenings.get(id)!;
    return { k: 'h', id, l: h.title, w: h.events.length, ev: { trackers: new Set(h.events.map((m) => m.tracker)).size, ...ev }, last: h.date, topics: happeningTopics(id) };
  };

  const fileTrackers = (slugs: Iterable<string>): ExplorerNodeFile['trackers'] => {
    const out: ExplorerNodeFile['trackers'] = {};
    for (const s of [...new Set(slugs)].sort()) if (graph.trackers.has(s)) out[s] = trackerInfo(s);
    return out;
  };
  const latest = (keys: string[]): { list: ExplorerEvent[]; months: Record<string, number> } => {
    const evs = keys.map((k) => events.get(k)).filter((e): e is ExplorerEventInput => !!e).sort(byDateDesc);
    return { list: evs.slice(0, MAX_NODE_EVENTS).map((e) => toExplorerEvent(e, arcOf)), months: monthCounts(evs.map((e) => e.date)) };
  };
  const arcsOfEvents = (list: ExplorerEvent[], keys: string[]): string[] => {
    const set = new Set<string>();
    for (const e of list) if (e.a) set.add(e.a);
    for (const k of keys) {
      const a = arcOf.get(k);
      if (a) set.add(a);
    }
    return [...set].sort();
  };

  const nodes: ExplorerOutput['nodes'] = [];
  const searchEntries: SearchEntry[] = [];

  // ── Entities ──
  for (const e of graph.entities.values()) {
    const cat = catalog.get(e.id);
    const L = localLabels(e.labels);
    const aliases = Object.values(cat?.aliases ?? {}).flatMap((x) => x ?? []);
    const n = searchNames(e.labels.en, L, aliases);
    searchEntries.push({ k: 'e', id: e.id, l: e.labels.en, ...(L ? { L } : {}), ...(n ? { n } : {}), s: e.kind, w: e.facts });

    const keys = entityEvents.get(e.id) ?? [];
    const { list, months } = latest(keys);
    const lastByTracker = entityTrackerLast.get(e.id) ?? new Map();
    const trackers = e.trackers.slice(0, MAX_TRACKER_NEIGHBOURS).map((t) => trackerNeighbour(t.slug, { events: t.events }, t.events, lastByTracker.get(t.slug)));
    const co = [...(coMentions.get(e.id) ?? new Map()).entries()]
      .sort((x, y) => y[1].n - x[1].n || x[0].localeCompare(y[0]))
      .slice(0, MAX_ENTITY_NEIGHBOURS)
      .map(([id, c]) => entityNeighbour(id, { events: c.n }, c.n, c.last));
    const hps = e.happenings.slice(0, MAX_HAPPENING_NEIGHBOURS).map((h) => happeningNeighbour(h.id));
    const roles = b.roles?.(e.id) ?? [];
    nodes.push({
      kind: 'e',
      id: e.id,
      file: {
        node: {
          k: 'e',
          id: e.id,
          l: e.labels.en,
          ...(L ? { L } : {}),
          s: e.kind,
          ...(e.description ? { desc: e.description } : {}),
          topics: entityTopics.get(e.id) ?? [],
          counts: { events: e.events, facts: e.facts, trackers: e.trackers.length, happenings: e.happenings.length },
          page: b.entityPages.has(e.id),
          ...(roles.length ? { roles } : {}),
        },
        neighbours: [...trackers, ...co, ...hps],
        events: list,
        months,
        trackers: fileTrackers([...trackers.map((t) => t.id), ...list.map((x) => x.tr)]),
        arcs: arcsOfEvents(list, keys),
      },
    });
  }

  // ── Trackers ──
  for (const t of graph.trackers.values()) {
    const own = (eventsByTracker.get(t.slug) ?? []).map((e) => `${e.tracker}/${e.id}`);
    const { list, months } = latest(own);
    const cfg = trackerCfg.get(t.slug);
    const es = b.trackerNamesEs?.[t.slug];
    const L: LocalLabels | undefined = es && es !== trackerName(t.slug) ? { es } : undefined;
    const n = searchNames(trackerName(t.slug), L, [t.name, cfg?.shortName, t.slug.replace(/-/g, ' ')]);
    searchEntries.push({ k: 't', id: t.slug, l: trackerName(t.slug), ...(L ? { L } : {}), ...(n ? { n } : {}), w: own.length });

    const related = t.neighbours
      .map((nb) => {
        const w = (nb.evidence.sharedArticles ?? 0) + nb.evidence.sharedHappenings * 3 + 1;
        return trackerNeighbour(nb.slug, { relation: nb.relation, sharedArticles: nb.evidence.sharedArticles, sharedHappenings: nb.evidence.sharedHappenings }, w);
      })
      .sort((x, y) => y.w - x.w || x.id.localeCompare(y.id))
      .slice(0, MAX_TRACKER_NEIGHBOURS);
    // Trackers this one shares happenings with but has no `related` link to.
    const sharedWith = new Map<string, { n: number; last: string }>();
    for (const h of t.happenings) {
      for (const other of h.trackers) {
        const c = sharedWith.get(other) ?? { n: 0, last: h.date };
        c.n++;
        if (h.date > c.last) c.last = h.date;
        sharedWith.set(other, c);
      }
    }
    const linked = new Set(related.map((r) => r.id));
    const extra = [...sharedWith.entries()]
      .filter(([slug]) => !linked.has(slug) && graph.trackers.has(slug))
      .sort((x, y) => y[1].n - x[1].n || x[0].localeCompare(y[0]))
      .slice(0, Math.max(0, MAX_TRACKER_NEIGHBOURS - related.length))
      .map(([slug, c]) => trackerNeighbour(slug, { sharedHappenings: c.n }, c.n * 3, c.last));
    for (const r of related) {
      const c = sharedWith.get(r.id);
      if (c) r.last = c.last;
    }
    const entities = t.topEntities.slice(0, MAX_ENTITY_NEIGHBOURS).map((x) => {
      const last = entityTrackerLast.get(x.id)?.get(t.slug);
      return entityNeighbour(x.id, { events: x.events }, x.events, last);
    });
    const hps = t.happenings.slice(0, MAX_HAPPENING_NEIGHBOURS).map((h) => happeningNeighbour(h.id));
    nodes.push({
      kind: 't',
      id: t.slug,
      file: {
        node: {
          k: 't',
          id: t.slug,
          l: trackerName(t.slug),
          ...(L ? { L } : {}),
          topics: t.topics.map((x) => x.id),
          counts: { events: own.length, trackers: t.neighbours.length, happenings: t.happenings.length },
          page: true,
        },
        neighbours: [...related, ...extra, ...entities, ...hps],
        events: list,
        months,
        trackers: fileTrackers([t.slug, ...related.map((r) => r.id), ...extra.map((r) => r.id), ...list.map((x) => x.tr)]),
        arcs: arcsOfEvents(list, own),
      },
    });
  }

  // ── Happenings ──
  for (const h of graph.happenings.values()) {
    const keys = h.events.map((m) => `${m.tracker}/${m.event}`);
    const { list, months } = latest(keys);
    const counts = new Map<string, number>();
    for (const m of h.events) counts.set(m.tracker, (counts.get(m.tracker) ?? 0) + 1);
    const trackers = [...counts.entries()].map(([slug, c]) => trackerNeighbour(slug, { events: c }, c, h.date));
    const entities = h.entities.slice(0, MAX_ENTITY_NEIGHBOURS).filter((x) => graph.entities.has(x.id)).map((x) => entityNeighbour(x.id, {}, 1, h.date));
    const related = new Map<string, ExplorerNeighbour>();
    for (const r of h.relations) {
      const other = r.other.happening;
      if (!other || other === h.id || related.has(other) || !graph.happenings.has(other)) continue;
      related.set(other, happeningNeighbour(other, { link: r.type }));
    }
    nodes.push({
      kind: 'h',
      id: h.id,
      file: {
        node: {
          k: 'h',
          id: h.id,
          l: h.title,
          date: h.date,
          topics: happeningTopics(h.id),
          counts: { events: h.events.length, trackers: counts.size, happenings: 0 },
          page: false,
        },
        neighbours: [...trackers, ...entities, ...[...related.values()].slice(0, MAX_HAPPENING_NEIGHBOURS)],
        events: list,
        months,
        trackers: fileTrackers(h.events.map((m) => m.tracker)),
        arcs: arcsOfEvents(list, keys),
      },
    });
  }

  searchEntries.sort((a, b) => b.w - a.w || a.k.localeCompare(b.k) || a.id.localeCompare(b.id));
  const topicIds = new Set([...graph.trackers.values()].flatMap((t) => t.topics.map((x) => x.id)));
  const topics = input.topics.filter((t) => topicIds.has(t.id)).map((t) => ({ id: t.id, label: t.label }));
  return {
    index: {
      version: EXPLORER_VERSION,
      asOf: b.asOf,
      counts: { entities: graph.entities.size, trackers: graph.trackers.size, happenings: graph.happenings.size, arcs: b.arcs.length },
      topics,
      types: b.typeGroups,
      trackers: Object.fromEntries([...graph.trackers.keys()].sort().map((s) => {
        const { n, es } = trackerInfo(s);
        return [s, { n, ...(es ? { es } : {}) }];
      })),
    },
    search: { nodes: searchEntries },
    nodes,
    arcs: b.arcs,
  };
}

/** A starting point offered before anything is searched. */
export interface Starter {
  k: NodeKind;
  id: string;
  l: string;
  L?: LocalLabels;
  s?: string;
}

/** How many starting points of each entity kind, then trackers. */
export const STARTER_QUOTA: Record<string, number> = { person: 4, state: 3, organization: 2, armed_group: 1, place: 1 };
export const STARTER_TRACKERS = 6;

/**
 * Starting points for an empty explorer: the entities with a public page and
 * the most facts, a few of each kind, and the trackers most connected to
 * others (shared events, then related links).
 */
export function explorerStarters(graph: Graph, input: Pick<GraphInput, 'trackers'>, entityPages: ReadonlySet<string>): Starter[] {
  const out: Starter[] = [];
  const used: Record<string, number> = {};
  // graph.entities is already most facts first.
  for (const e of graph.entities.values()) {
    const quota = STARTER_QUOTA[e.kind] ?? 0;
    if (!entityPages.has(e.id) || (used[e.kind] ?? 0) >= quota) continue;
    used[e.kind] = (used[e.kind] ?? 0) + 1;
    const L = localLabels(e.labels);
    out.push({ k: 'e', id: e.id, l: e.labels.en, ...(L ? { L } : {}), s: e.kind });
  }
  const names = new Map(input.trackers.map((t) => [t.slug, t.shortName || t.name]));
  const trackers = [...graph.trackers.values()]
    .sort((a, b) => b.happenings.length - a.happenings.length || b.neighbours.length - a.neighbours.length || a.slug.localeCompare(b.slug))
    .slice(0, STARTER_TRACKERS);
  for (const t of trackers) out.push({ k: 't', id: t.slug, l: names.get(t.slug) ?? t.name });
  return out;
}

/**
 * The explorer node an event page's "Explore connections" opens: the shared
 * happening the event belongs to, else the first entity it names, else its
 * tracker.
 */
export function eventExploreNode(graph: Pick<Graph, 'happeningOfEvent'>, tracker: string, eventId: string, actorIds: string[] = []): { k: NodeKind; id: string } {
  const hp = graph.happeningOfEvent.get(`${tracker}/${eventId}`);
  if (hp) return { k: 'h', id: hp };
  if (actorIds[0]) return { k: 'e', id: actorIds[0] };
  return { k: 't', id: tracker };
}
