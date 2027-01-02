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
 *   graph/explorer/network.json                every name and topic and the links among them (network.ts), fetched with the first node
 *   graph/explorer/nodes/{e|t|h}/{id}.json     the node, its neighbours, its five latest events, events per month
 *   graph/explorer/rows/{e|t}/{id}.json        every event of the node as numbers: day, topic, type, which neighbours it names
 *   graph/explorer/events/{n}.json             the events those numbers stand for, EVENTS_PER_FILE each, newest first
 *   graph/explorer/arcs.json                   arcs (arcs.ts) with a typed relation or that cross trackers
 *
 * Pure: the graph, its input, the corpus's events and the arcs come in as
 * arguments. Nothing here is a model's output; every neighbour carries the
 * evidence it was ranked by (events in common, articles in common…).
 */
import { buildActivity, dailyNews, type ActivityMonth } from './activity';
import { eventToSlug } from '../event-slug';
import { addDays, buildArcs, type Arc, type ArcEvent, type ArcLinkKind } from './arcs';
import type { Graph, GraphInput, GraphRelationInput, Labels } from './graph';
import { laterOf, type EventRelation } from './relations';
import { asName } from './entity-pages';
import { entityDescription } from './entity-description';
import { groupOf, searchKey, typeGroup } from './explorer-view';
import { buildNetwork, type NetworkFile, type NetworkNode } from './network';
import { placeNetwork } from './network-layout';

export const EXPLORER_VERSION = 2;

/** What a topic that is no name is: a story, with a beginning and a course, or a field that has news. */
export function topicKind(t: { kind?: 'story' | 'field'; domain?: string }): 'story' | 'field' {
  return t.kind ?? (t.domain === 'science' ? 'field' : 'story');
}
/** Neighbours kept per node and per kind of neighbour, strongest evidence first. */
export const MAX_ENTITY_NEIGHBOURS = { person: 8, group: 6, place: 8 } as const;
export const MAX_TRACKER_NEIGHBOURS = 10;
export const MAX_HAPPENING_NEIGHBOURS = 8;
/** Latest events in the node's own file; the rest come through its rows file. */
export const MAX_NODE_EVENTS = 5;
/** Events per `events/{n}.json`, over the whole corpus. */
export const EVENTS_PER_FILE = 200;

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
  /** The title in Spanish, when it is translated. */
  titleEs?: string;
  /** The event has a page in Spanish. */
  esPage?: boolean;
  /** Its articles, normalised: two topics that cite one are linked by it. */
  urls?: string[];
  /** Best (lowest) tier among its sources; null without sources. */
  tier: number | null;
  /** Vocabulary type id (event-types.ts `resolveTypeId`). */
  typeId: string;
  unverified?: boolean;
  happening?: string;
}

/** An office in force, with its date (dated statements), in both languages. */
export interface OfficeLine {
  en: string;
  es: string;
  source?: { name: string; url: string };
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
  /** The neighbour has its own public page (entity page, dashboard). */
  page?: boolean;
}

export interface ExplorerEvent {
  tr: string;
  id: string;
  d: string | null;
  ti: string;
  /** Title in Spanish, when it is translated. */
  te?: string;
  /** Its page exists in Spanish. */
  es?: 1;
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
  /** Who or what it is, in one line (entity-description.ts). */
  desc?: { en?: string; es?: string };
  date?: string;
  counts: { events: number; facts?: number; trackers: number; happenings: number };
  page: boolean;
  /** The topic about it, when there is one: its page is that one. */
  topic?: string;
  offices?: OfficeLine[];
}

export interface ExplorerNodeFile {
  node: ExplorerNode;
  neighbours: ExplorerNeighbour[];
  events: ExplorerEvent[];
  /** YYYY-MM → events, every event of the node (not only the listed ones). */
  months: Record<string, number>;
  /** Topics and type groups of all its events: what its filters offer. */
  facets: { topics: string[]; types: string[] };
  /** Tracker slug → its name, for every tracker the file mentions. */
  trackers: Record<string, { n: string; es?: string }>;
  arcs: string[];
}

/** One event of a node: its number, day (days since 1970; null when undated), topic, type and the neighbours it ties the node to. */
export type ExplorerRow = [n: number, day: number | null, tr: number, ty: number, w: number[]];

/** graph/explorer/rows/{k}/{id}.json: fetched when the reader filters or opens a connection. */
export interface ExplorerRowsFile {
  /** What `tr`, `ty` and `w` index into: tracker slugs, type groups, neighbours as `e:Q30`. */
  trackers: string[];
  types: string[];
  neighbours: string[];
  rows: ExplorerRow[];
}

export interface ExplorerArcStep {
  tr: string;
  e: string;
  d: string;
  ti: string;
  h?: string;
  link?: { kind: ArcLinkKind; to: string };
  p?: string;
  te?: string;
  es?: 1;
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
  /** Tracker slug → short name (and Spanish name) and topics: labels, arcs and the topic filter. */
  trackers: Record<string, { n: string; es?: string; topics: string[] }>;
  /** News a day since activity.ts ACTIVITY_START, up to `asOf`. */
  daily: number[];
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
  offices?: (entityId: string) => OfficeLine[];
  /** A text in Spanish, when it is translated (titles of shared facts). */
  toSpanish?: (text: string) => string | undefined;
  asOf: string;
}

export interface ExplorerOutput {
  index: ExplorerIndex;
  search: ExplorerSearchFile;
  nodes: Array<{ kind: NodeKind; id: string; file: ExplorerNodeFile }>;
  rows: Array<{ kind: NodeKind; id: string; file: ExplorerRowsFile }>;
  /** Every event, newest first; a row's number is its place here. */
  events: ExplorerEvent[];
  arcs: ExplorerArc[];
  network: NetworkFile;
  activity: Array<{ month: string; file: ActivityMonth }>;
}

const OTHER_LOCALES: OtherLocale[] = ['es', 'fr', 'pt'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Labels in es/fr/pt that differ from the English one. */
export function localLabels(labels: Labels): LocalLabels | undefined {
  const out: LocalLabels = {};
  for (const l of OTHER_LOCALES) {
    const v = labels[l];
    if (typeof v === 'string' && v.trim() && v !== labels.en) out[l] = asName(v);
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The labels a search entry carries: a French or Portuguese one that is typed as
 * the English or the Spanish ("Estados Unidos") finds nothing more, and the
 * pages of the graph are in English and Spanish only.
 */
export function searchLabels(primary: string, local: LocalLabels | undefined): LocalLabels | undefined {
  const typed = new Set([primary, local?.es ?? ''].map(searchKey));
  const out: LocalLabels = { ...(local?.es ? { es: local.es } : {}) };
  for (const l of ['fr', 'pt'] as const) {
    const key = searchKey(local?.[l] ?? '');
    if (key && !typed.has(key)) { typed.add(key); out[l] = local![l]; }
  }
  return Object.keys(out).length ? out : undefined;
}

/** Aliases kept per node in the search index (the catalog has up to ~40 for a country). */
export const MAX_SEARCH_NAMES = 12;

/**
 * Extra search keys for a node: `extra` names as search keys, without the
 * ones its labels already give, keys under three characters ("ca", "ge" find
 * everything and mean nothing), the ones inside a longer one, and at most
 * MAX_SEARCH_NAMES.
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
  // "trump presidencies" finds nothing that "donald trump presidencies" does not (explorer-view.ts
  // `searchNodes` reads from the start of any word). One word stays: "bibi" is the whole name he goes by.
  const all = [...seen];
  const kept = out.filter((k) => !k.includes(' ') || !all.some((o) => o !== k && ` ${o} `.includes(` ${k} `)));
  return kept.length ? kept : undefined;
}

const monthOf = (d: string | null): string | null => (d && DAY.test(d) ? d.slice(0, 7) : null);
const dayNumber = (d: string | null): number | null => (d && DAY.test(d) ? Date.parse(`${d}T00:00:00Z`) / 864e5 : null);

function toExplorerEvent(e: ExplorerEventInput, arcOf: ReadonlyMap<string, string>): ExplorerEvent {
  const key = `${e.tracker}/${e.id}`;
  const arc = arcOf.get(key);
  return {
    tr: e.tracker,
    id: e.id,
    d: e.date,
    ti: e.title,
    ...(e.titleEs ? { te: e.titleEs } : {}),
    ...(e.esPage ? { es: 1 as const } : {}),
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

/**
 * Whether an entity is what a topic is named after: Bad Bunny in "Bad Bunny",
 * Mexico in "Mexico", Claudia Sheinbaum in "Sheinbaum presidency". Its link to
 * the topic says nothing, and it was the strongest one of its network.
 */
export function namesTopic(entity: { kind: string; labels: Labels; aliases?: Partial<Record<string, string[]>> }, topic: { slug: string; name: string; shortName?: string }): boolean {
  const names = [...Object.values(entity.labels), ...Object.values(entity.aliases ?? {}).flat()].filter((x): x is string => typeof x === 'string').map(searchKey);
  const titles = new Set([topic.slug, topic.name, topic.shortName ?? ''].map(searchKey));
  if (names.some((n) => n && titles.has(n))) return true;
  if (entity.kind !== 'person') return false;
  // "Trump 45 & 47" has the slug trump-presidencies; an alias of one word is a name too (AMLO).
  const words = searchKey(topic.slug).split(' ');
  const surname = searchKey(entity.labels.en).split(' ').at(-1)!;
  return [surname, ...names.filter((n) => !n.includes(' '))].some((n) => n.length >= 3 && words.some((w) => w === n || w === `${n}s`));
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
export function toExplorerArcs(arcs: Arc[], events: ReadonlyMap<string, ExplorerEventInput>): ExplorerArc[] {
  return arcs.map((a) => ({
    id: a.id,
    trackers: a.trackers,
    start: a.start,
    end: a.end,
    steps: a.steps.map((s) => {
      const e = events.get(`${s.tracker}/${s.event}`);
      return {
      tr: s.tracker,
      e: s.event,
      d: s.date,
      ti: s.title,
      ...(e?.titleEs ? { te: e.titleEs } : {}),
      ...(e?.esPage ? { es: 1 as const } : {}),
      ...(s.happening ? { h: s.happening } : {}),
      ...(s.link ? { link: s.link } : {}),
      ...(e?.date ? { p: eventToSlug(s.date, s.event) } : {}),
      };
    }),
  }));
}

/** Each node with its region and its place. */
function placed(net: NetworkFile): NetworkFile {
  const at = placeNetwork(net);
  return { ...net, nodes: net.nodes.map((n, i): NetworkNode => [n[0], n[1], n[2], n[3], n[4], n[5], at.region[i], at.x[i], at.y[i]]) };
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
  const spanish = (slug: string): { es?: string } => {
    const es = b.trackerNamesEs?.[slug];
    return es && es !== trackerName(slug) ? { es } : {};
  };

  const arcOf = new Map<string, string>();
  for (const a of b.arcs) for (const s of a.steps) arcOf.set(`${s.tr}/${s.e}`, a.id);

  // Every event once, newest first: a row's number is its place here.
  const all = [...events.values()].filter((e) => graph.trackers.has(e.tracker)).sort(byDateDesc);
  const numberOf = new Map(all.map((e, i) => [`${e.tracker}/${e.id}`, i]));
  const eventsByTracker = new Map<string, string[]>();
  const trackersOfUrl = new Map<string, Set<string>>();
  for (const e of all) {
    const list = eventsByTracker.get(e.tracker) ?? [];
    list.push(`${e.tracker}/${e.id}`);
    eventsByTracker.set(e.tracker, list);
    for (const u of e.urls ?? []) {
      const set = trackersOfUrl.get(u) ?? new Set();
      trackersOfUrl.set(u, set.add(e.tracker));
    }
  }

  // Which entities each event names, and the other way round.
  const entitiesOf = new Map<string, string[]>();
  const entityEvents = new Map<string, string[]>();
  for (const slug of [...graph.trackers.keys()].sort()) {
    for (const [eventId, ev] of Object.entries(input.eventEntities[slug] ?? {})) {
      const key = `${slug}/${eventId}`;
      const ids = [...new Set(ev.entities)].filter((id) => graph.entities.has(id));
      entitiesOf.set(key, ids);
      for (const id of ids) {
        const list = entityEvents.get(id) ?? [];
        list.push(key);
        entityEvents.set(id, list);
      }
    }
  }

  // A topic about one name is that name (tracker.json `subject`): one node, with
  // the news of the topic and all the others that name it.
  const subjectOf = new Map(input.trackers.flatMap((t) => (t.subject && graph.trackers.has(t.slug) && graph.entities.has(t.subject) ? [[t.slug, t.subject] as const] : [])));
  const topicOf = new Map([...subjectOf].map(([slug, id]) => [id, slug]));
  const refOfTopic = (slug: string): string => (subjectOf.has(slug) ? `e:${subjectOf.get(slug)}` : `t:${slug}`);
  for (const [slug, id] of subjectOf) for (const key of eventsByTracker.get(slug) ?? []) {
    const ids = entitiesOf.get(key) ?? [];
    if (ids.includes(id)) continue;
    entitiesOf.set(key, [...ids, id]);
    entityEvents.set(id, [...(entityEvents.get(id) ?? []), key]);
  }

  const entityNeighbour = (id: string, ev: Evidence, w: number): ExplorerNeighbour => {
    const e = graph.entities.get(id)!;
    const L = localLabels(e.labels);
    return { k: 'e', id, l: e.labels.en, ...(L ? { L } : {}), s: e.kind, w, ev, page: topicOf.has(id) || b.entityPages.has(id) };
  };
  const trackerNeighbour = (slug: string, ev: Evidence, w: number): ExplorerNeighbour => {
    if (subjectOf.has(slug)) return entityNeighbour(subjectOf.get(slug)!, ev, w);
    const { es } = spanish(slug);
    return { k: 't', id: slug, l: trackerName(slug), ...(es ? { L: { es } } : {}), w, ev, page: true };
  };
  const factLabel = (title: string): { l: string; L?: LocalLabels } => {
    const es = b.toSpanish?.(title);
    return { l: title, ...(es ? { L: { es } } : {}) };
  };
  const happeningNeighbour = (id: string, ev: Evidence = {}): ExplorerNeighbour => {
    const h = graph.happenings.get(id)!;
    return { k: 'h', id, ...factLabel(h.title), w: h.events.length, ev: { trackers: new Set(h.events.map((m) => m.tracker)).size, ...ev } };
  };
  /** The strongest of each kind: ranked together, the countries left no person in. */
  const strongestEntities = (counts: Iterable<[string, number]>): ExplorerNeighbour[] => {
    const left = { ...MAX_ENTITY_NEIGHBOURS } as Record<keyof typeof MAX_ENTITY_NEIGHBOURS, number>;
    return [...counts]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .filter(([id]) => left[groupOf({ k: 'e', s: graph.entities.get(id)!.kind }) as keyof typeof left]-- > 0)
      .map(([id, n]) => entityNeighbour(id, { events: n }, n));
  };

  /** Each node once, with what every list says of its tie; never the node itself. */
  const once = (list: ExplorerNeighbour[], self: string): ExplorerNeighbour[] => {
    const out = new Map<string, ExplorerNeighbour>();
    for (const n of list) {
      const ref = `${n.k}:${n.id}`;
      const had = out.get(ref);
      if (ref !== self) out.set(ref, had ? { ...n, ...had, w: Math.max(had.w, n.w), ev: { ...n.ev, ...had.ev } } : n);
    }
    return [...out.values()];
  };

  const fileTrackers = (slugs: Iterable<string>): ExplorerNodeFile['trackers'] => {
    const out: ExplorerNodeFile['trackers'] = {};
    for (const s of [...new Set(slugs)].sort()) if (graph.trackers.has(s)) out[s] = { n: trackerName(s), ...spanish(s) };
    return out;
  };
  const latest = (keys: string[], max: number): { list: ExplorerEvent[]; months: Record<string, number> } => {
    const evs = keys.map((k) => events.get(k)).filter((e): e is ExplorerEventInput => !!e).sort(byDateDesc);
    return { list: evs.slice(0, max).map((e) => toExplorerEvent(e, arcOf)), months: monthCounts(evs.map((e) => e.date)) };
  };
  const arcsOfEvents = (keys: string[]): string[] => [...new Set(keys.map((k) => arcOf.get(k)).filter((a): a is string => !!a))].sort();

  /** Every event of a node as numbers, with the neighbours each one ties it to. */
  const rowsOf = (kind: 'e' | 't', keys: string[], neighbours: ExplorerNeighbour[], about?: string): ExplorerRowsFile => {
    const at = new Map(neighbours.map((n, i) => [`${n.k}:${n.id}`, i]));
    const trackers: string[] = [];
    const types: string[] = [];
    const place = (list: string[], x: string): number => (list.includes(x) ? list.indexOf(x) : list.push(x) - 1);
    const rows = keys
      .filter((k) => numberOf.has(k))
      .sort((x, y) => numberOf.get(x)! - numberOf.get(y)!)
      .map((key): ExplorerRow => {
        const e = events.get(key)!;
        // A name is tied to the topic its news is in; a topic, to the ones that tell the same fact or cite the same article.
        const own = kind === 't' || !!about && e.tracker === about;
        const told = own && e.happening ? graph.happenings.get(e.happening)?.events.map((m) => m.tracker) ?? [] : [];
        const cited = own ? (e.urls ?? []).flatMap((u) => [...trackersOfUrl.get(u)!]) : [];
        const ends = [e.tracker, ...told, ...cited].map(refOfTopic).concat((entitiesOf.get(key) ?? []).map((id) => `e:${id}`), e.happening ? [`h:${e.happening}`] : []);
        const w = [...new Set(ends)].map((x) => at.get(x)).filter((i): i is number => i !== undefined).sort((x, y) => x - y);
        return [numberOf.get(key)!, dayNumber(e.date), place(trackers, e.tracker), place(types, typeGroup(e.typeId)), w];
      });
    return { trackers, types, neighbours: [...at.keys()], rows };
  };
  const facetsOf = (r: ExplorerRowsFile): ExplorerNodeFile['facets'] => ({ topics: [...new Set(r.trackers.flatMap(topicsOf))].sort(), types: [...r.types].sort() });

  const nodes: ExplorerOutput['nodes'] = [];
  const rowFiles: ExplorerOutput['rows'] = [];
  const searchEntries: SearchEntry[] = [];

  /** The topics a topic is tied to, by its own links and by the facts both tell. */
  const relatedTopics = (slug: string): ExplorerNeighbour[] => {
    const t = graph.trackers.get(slug)!;
    const related = t.neighbours
      .map((nb) => {
        const w = (nb.evidence.sharedArticles ?? 0) + nb.evidence.sharedHappenings * 3 + 1;
        return trackerNeighbour(nb.slug, { relation: nb.relation, sharedArticles: nb.evidence.sharedArticles, sharedHappenings: nb.evidence.sharedHappenings }, w);
      })
      .sort((x, y) => y.w - x.w || x.id.localeCompare(y.id))
      .slice(0, MAX_TRACKER_NEIGHBOURS);
    // Trackers this one shares happenings with but has no `related` link to.
    const sharedWith = new Map<string, number>();
    for (const h of t.happenings) for (const other of h.trackers) sharedWith.set(other, (sharedWith.get(other) ?? 0) + 1);
    const linked = new Set(related.map((r) => r.id));
    const extra = [...sharedWith.entries()]
      .filter(([slug]) => !linked.has(slug) && graph.trackers.has(slug))
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, Math.max(0, MAX_TRACKER_NEIGHBOURS - related.length))
      .map(([slug, c]) => trackerNeighbour(slug, { sharedHappenings: c }, c * 3));
    return [...related, ...extra];
  };

  // ── Entities ──
  for (const e of graph.entities.values()) {
    const cat = catalog.get(e.id);
    const L = localLabels(e.labels);
    const aliases = Object.values(cat?.aliases ?? {}).flatMap((x) => x ?? []);
    const about = topicOf.get(e.id);
    const n = searchNames(e.labels.en, L, [...(about ? [trackerName(about), spanish(about).es, trackerCfg.get(about)!.name, about.replace(/-/g, ' ')] : []), ...aliases]);
    const S = searchLabels(e.labels.en, L);
    searchEntries.push({ k: 'e', id: e.id, l: e.labels.en, ...(S ? { L: S } : {}), ...(n ? { n } : {}), s: e.kind, w: Math.max(e.facts, (entityEvents.get(e.id) ?? []).length * (about ? 1 : 0)) });

    const keys = entityEvents.get(e.id) ?? [];
    const { list, months } = latest(keys, MAX_NODE_EVENTS);
    const trackers = e.trackers.filter((t) => !subjectOf.has(t.slug) && !trackerCfg.get(t.slug)?.catchAll).slice(0, MAX_TRACKER_NEIGHBOURS).map((t) => trackerNeighbour(t.slug, { events: t.events }, t.events));
    const together = new Map<string, number>();
    for (const k of keys) for (const id of entitiesOf.get(k)!) if (id !== e.id) together.set(id, (together.get(id) ?? 0) + 1);
    const hps = e.happenings.slice(0, MAX_HAPPENING_NEIGHBOURS).map((h) => happeningNeighbour(h.id));
    const neighbours = once([...trackers, ...(about ? relatedTopics(about) : []), ...strongestEntities(together), ...hps], `e:${e.id}`);
    const rows = rowsOf('e', keys, neighbours, about);
    rowFiles.push({ kind: 'e', id: e.id, file: rows });
    const offices = b.offices?.(e.id) ?? [];
    const desc = { en: entityDescription(e, 'en'), es: entityDescription(e, 'es') };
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
          ...(desc.en || desc.es ? { desc: { ...(desc.en ? { en: desc.en } : {}), ...(desc.es ? { es: desc.es } : {}) } } : {}),
          counts: { events: keys.length, facts: e.facts, trackers: e.trackers.length, happenings: e.happenings.length },
          page: !!about || b.entityPages.has(e.id),
          ...(about ? { topic: about } : {}),
          ...(offices.length ? { offices } : {}),
        },
        neighbours,
        events: list,
        months,
        facets: facetsOf(rows),
        trackers: fileTrackers(list.map((x) => x.tr)),
        arcs: arcsOfEvents(keys),
      },
    });
  }

  // ── Trackers ──
  for (const t of graph.trackers.values()) {
    if (subjectOf.has(t.slug) || trackerCfg.get(t.slug)?.catchAll) continue;
    const own = eventsByTracker.get(t.slug) ?? [];
    const { list, months } = latest(own, MAX_NODE_EVENTS);
    const cfg = trackerCfg.get(t.slug);
    const { es } = spanish(t.slug);
    const L: LocalLabels | undefined = es ? { es } : undefined;
    const n = searchNames(trackerName(t.slug), L, [t.name, cfg?.shortName, t.slug.replace(/-/g, ' ')]);
    const S = searchLabels(trackerName(t.slug), L);
    searchEntries.push({ k: 't', id: t.slug, l: trackerName(t.slug), ...(S ? { L: S } : {}), ...(n ? { n } : {}), s: topicKind(cfg ?? {}), w: own.length });

    const named = new Map<string, number>();
    for (const k of own) for (const id of entitiesOf.get(k) ?? []) named.set(id, (named.get(id) ?? 0) + 1);
    if (cfg) for (const id of named.keys()) if (namesTopic(catalog.get(id)!, cfg)) named.delete(id);
    const hps = t.happenings.slice(0, MAX_HAPPENING_NEIGHBOURS).map((h) => happeningNeighbour(h.id));
    const neighbours = once([...relatedTopics(t.slug), ...strongestEntities(named), ...hps], `t:${t.slug}`);
    const rows = rowsOf('t', own, neighbours);
    rowFiles.push({ kind: 't', id: t.slug, file: rows });
    nodes.push({
      kind: 't',
      id: t.slug,
      file: {
        node: {
          k: 't',
          id: t.slug,
          l: trackerName(t.slug),
          ...(L ? { L } : {}),
          s: topicKind(cfg ?? {}),
          counts: { events: own.length, trackers: t.neighbours.length, happenings: t.happenings.length },
          page: true,
        },
        neighbours,
        events: list,
        months,
        facets: facetsOf(rows),
        trackers: fileTrackers([t.slug]),
        arcs: arcsOfEvents(own),
      },
    });
  }

  // ── Happenings ──
  for (const h of graph.happenings.values()) {
    const keys = h.events.map((m) => `${m.tracker}/${m.event}`);
    const { list, months } = latest(keys, keys.length);
    const counts = new Map<string, number>();
    for (const m of h.events) counts.set(m.tracker, (counts.get(m.tracker) ?? 0) + 1);
    const trackers = [...counts.entries()].map(([slug, c]) => trackerNeighbour(slug, { events: c }, c));
    const entities = h.entities.filter((x) => graph.entities.has(x.id)).slice(0, 12).map((x) => entityNeighbour(x.id, {}, 1));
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
        node: { k: 'h', id: h.id, ...factLabel(h.title), date: h.date, counts: { events: h.events.length, trackers: counts.size, happenings: 0 }, page: false },
        neighbours: once([...trackers, ...entities, ...[...related.values()].slice(0, MAX_HAPPENING_NEIGHBOURS)], `h:${h.id}`),
        events: list,
        months,
        // A shared fact is a handful of reports: nothing to filter.
        facets: { topics: [], types: [] },
        trackers: fileTrackers(h.events.map((m) => m.tracker)),
        arcs: arcsOfEvents(keys),
      },
    });
  }

  // ── The whole network ──
  const together = new Map<string, number>();
  const tie = (a: string, b: string, n = 1): void => void together.set(`${a}|${b}`, (together.get(`${a}|${b}`) ?? 0) + n);
  const isItsTopic = new Map<string, boolean>();
  const namesOwn = (id: string, slug: string): boolean => {
    const key = `${id}|${slug}`;
    if (!isItsTopic.has(key)) isItsTopic.set(key, namesTopic(catalog.get(id)!, trackerCfg.get(slug)!));
    return isItsTopic.get(key)!;
  };
  for (const [key, ids] of entitiesOf) {
    const slug = events.get(key)?.tracker;
    if (!slug || !numberOf.has(key)) continue;
    const sorted = [...ids].sort();
    sorted.forEach((a, i) => {
      // A name and the topic about it are the same thing told twice.
      if (!subjectOf.has(slug) && !trackerCfg.get(slug)?.catchAll && !namesOwn(a, slug)) tie(`e:${a}`, `t:${slug}`);
      for (const b of sorted.slice(i + 1)) tie(`e:${a}`, `e:${b}`);
    });
  }
  // Two topics, by the news of the first that the second also tells or cites: what its rows file lists.
  for (const r of rowFiles) if (r.kind === 't') {
    const counts = new Map<number, number>();
    for (const [, , , , w] of r.file.rows) for (const i of w) counts.set(i, (counts.get(i) ?? 0) + 1);
    r.file.neighbours.forEach((nb, i) => {
      if (nb[0] !== 't' || nb === `t:${r.id}` || together.has(`${nb}|t:${r.id}`)) return;
      if (counts.get(i)) tie(`t:${r.id}`, nb, counts.get(i));
    });
  }
  const netNodes = nodes.filter((n) => n.kind !== 'h').map(({ file: { node } }): NetworkNode => [`${node.k}:${node.id}`, node.l, node.L?.es ?? 0, node.k === 'e' ? node.s ?? 0 : 0, node.counts.events, node.topic ?? (node.page ? 1 : 0)]);

  // ── Day by day ──
  const dated = all.map((e) => {
    const key = `${e.tracker}/${e.id}`;
    return { event: toExplorerEvent(e, arcOf), names: [...new Set([...(trackerCfg.get(e.tracker)?.catchAll ? [] : [refOfTopic(e.tracker)]), ...(entitiesOf.get(key) ?? []).map((id) => `e:${id}`)])] };
  });
  const labelsOf = new Map(netNodes.map((n) => [n[0], [n[1], ...(n[2] ? [n[2]] : [])]]));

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
      trackers: Object.fromEntries([...graph.trackers.keys()].sort().map((s) => [s, { n: trackerName(s), ...spanish(s), topics: topicsOf(s) }])),
      daily: dailyNews(dated, b.asOf),
    },
    search: { nodes: searchEntries },
    nodes,
    rows: rowFiles,
    events: dated.map((e) => e.event),
    network: placed(buildNetwork(netNodes, together)),
    activity: buildActivity({ events: dated, labels: (ref) => labelsOf.get(ref) ?? [], asOf: b.asOf }),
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
  const drawer = new Set(input.trackers.filter((t) => t.catchAll).map((t) => t.slug));
  const trackers = [...graph.trackers.values()]
    .filter((t) => !drawer.has(t.slug))
    .sort((a, b) => b.happenings.length - a.happenings.length || b.neighbours.length - a.neighbours.length || a.slug.localeCompare(b.slug))
    .slice(0, STARTER_TRACKERS);
  for (const t of trackers) if (!input.trackers.find((x) => x.slug === t.slug)?.subject) out.push({ k: 't', id: t.slug, l: names.get(t.slug) ?? t.name, s: topicKind(input.trackers.find((x) => x.slug === t.slug) ?? {}) });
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
