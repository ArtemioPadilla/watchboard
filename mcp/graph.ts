/**
 * ontology/graph.ts — the tracker/entity/happening graph (ontology plan ON-08,
 * docs/specs/2026-12-ontologia-trackers-eventos.md §5 and §7).
 *
 * Built from the files under `ontology/` and each tracker.json, never from a
 * model: typed `related` links (ON-02) with the shared-article evidence of
 * ontology/related-audit.json, topics (ON-03), the entity catalog (ON-04),
 * the entities of each event (ON-05), the happenings (ON-06) and the typed
 * relations between events, `causes` / `respondsTo` (ON-12). Read by
 * scripts/generate-api.ts, which writes /api/v1/graph/…, and by the MCP
 * server's graph tools.
 *
 * THIS FILE IS COPIED VERBATIM TO mcp/graph.ts. The MCP server is a separate
 * package compiled on its own (rootDir "."), so it cannot import from src/;
 * tests/ontology-graph.test.ts fails when the two copies differ. Keep it free
 * of imports: file access comes in through `GraphIO`.
 *
 * Drafts never appear: a draft tracker's events, links and happening members
 * are dropped before anything is counted.
 */

// ── SEO guard for entity pages (owner decision O4, spec §7) ──

/** An entity page is indexable with at least this many distinct facts… */
export const ENTITY_PAGE_MIN_FACTS = 10;
/** …told by at least this many trackers. */
export const ENTITY_PAGE_MIN_TRACKERS = 2;

/**
 * O4: "≥ 10 sucesos en ≥ 2 trackers". A fact is a happening, or an event no
 * happening groups (ON-06 only stores facts that several trackers tell, so an
 * event of one tracker is a fact of its own). Counting only stored happenings
 * would leave every entity page a handful of cross-tracker duplicates.
 */
export function entityPageIndexable(counts: { facts: number; trackers: number }): boolean {
  return counts.facts >= ENTITY_PAGE_MIN_FACTS && counts.trackers >= ENTITY_PAGE_MIN_TRACKERS;
}

/** Entities listed on a tracker's graph, most events first. */
export const TRACKER_TOP_ENTITIES = 20;

// ── Inputs ──

export type Labels = { en: string; es?: string; fr?: string; pt?: string };

export interface GraphTrackerInput {
  slug: string;
  name: string;
  shortName?: string;
  /** The entity the topic is about, when it is one name (tracker.json `subject`). */
  subject?: string;
  /** The drawer for news without a topic (tracker.json `catchAll`): its news count for the names, and it is no node. */
  catchAll?: boolean;
  /** `story` or `field` when the rule of explorer.ts `topicKind` does not fit. */
  kind?: 'story' | 'field';
  domain?: string;
  status: string;
  topics?: string[];
  related?: Array<{ slug: string; relation: string }>;
}

export interface GraphTopicInput {
  id: string;
  label: Labels;
}

export interface GraphEntityInput {
  id: string;
  kind: string;
  labels: Labels;
  aliases?: Partial<Record<'en' | 'es' | 'fr' | 'pt', string[]>>;
  demonyms?: Partial<Record<'en' | 'es' | 'fr' | 'pt', string[]>>;
  description?: string;
  descriptionEs?: string;
}

export interface GraphHappeningInput {
  id: string;
  date: string;
  title: string;
  members: Array<{ tracker: string; event: string; date: string; title: string }>;
  sources?: Array<{ url: string; name?: string; tier?: number }>;
}

/**
 * One relation of ontology/relations/{YYYY-MM}.json (ON-12): "from {type} to".
 * `causes`: from = the cause, to = what it led to; `respondsTo`: from = the
 * reaction, to = what it reacts to. Ends are local events.
 */
export interface GraphRelationInput {
  type: string;
  from: { tracker: string; event: string; date: string; title: string };
  to: { tracker: string; event: string; date: string; title: string };
  source?: string;
}

export interface GraphInput {
  trackers: GraphTrackerInput[];
  topics: GraphTopicInput[];
  entities: GraphEntityInput[];
  /** tracker slug → event id → the catalog entities the event names (ontology/event-entities). */
  eventEntities: Record<string, Record<string, { entities: string[] }>>;
  happenings: GraphHappeningInput[];
  /** Pairs from ontology/related-audit.json: distinct articles both trackers cite. */
  relatedEvidence: Array<{ a: string; b: string; shared: number }>;
  /** Relations between events (ontology/relations/, ON-12). */
  relations?: GraphRelationInput[];
}

// ── Outputs ──

export interface EntityRef {
  id: string;
  kind: string;
  label: string;
}

export interface TrackerNeighbour {
  slug: string;
  name: string;
  /** "{slug} is the {relation} of this tracker" (tracker.json `related`). */
  relation: string;
  evidence: {
    /** Articles both trackers cite (ontology/related-audit.json); null for a link nobody measured. */
    sharedArticles: number | null;
    /** Happenings both trackers tell. */
    sharedHappenings: number;
  };
}

/** A relation seen from one of its ends. */
export interface EventRelationEdge {
  type: string;
  /** `out`: this event is `from` ("this causes / responds to the other"); `in`: it is `to`. */
  direction: 'out' | 'in';
  /** This end. */
  event: { tracker: string; event: string };
  other: { tracker: string; event: string; date: string; title: string; happening?: string };
}

export interface SharedHappening {
  id: string;
  date: string;
  title: string;
  /** This tracker's event in the happening. */
  event: string;
  /** The other trackers that tell it. */
  trackers: string[];
}

export interface TrackerGraph {
  slug: string;
  name: string;
  status: string;
  topics: Array<{ id: string; label: Labels }>;
  neighbours: TrackerNeighbour[];
  /** Events of this tracker that name at least one catalog entity. */
  eventsWithEntities: number;
  entityCount: number;
  topEntities: Array<EntityRef & { events: number }>;
  happenings: SharedHappening[];
  /** Relations with at least one end among this tracker's events, newest first. */
  relations: EventRelationEdge[];
}

export interface EntityGraph {
  id: string;
  kind: string;
  labels: Labels;
  description?: string;
  descriptionEs?: string;
  /** Events (all trackers) that name the entity. */
  events: number;
  /** Distinct facts: happenings plus events no happening groups (see entityPageIndexable). */
  facts: number;
  trackers: Array<{ slug: string; name: string; events: number }>;
  happenings: Array<{ id: string; date: string; title: string; trackers: string[] }>;
  page: { indexable: boolean; minFacts: number; minTrackers: number };
}

export interface HappeningGraph {
  id: string;
  date: string;
  title: string;
  events: Array<{ tracker: string; event: string; date: string; title: string }>;
  /** Entities named by any member event, most member events first. */
  entities: EntityRef[];
  sources: Array<{ url: string; name?: string; tier?: number }>;
  /** Relations of the member events with other events (ON-12), newest first. */
  relations: EventRelationEdge[];
}

export interface Graph {
  trackers: Map<string, TrackerGraph>;
  entities: Map<string, EntityGraph>;
  happenings: Map<string, HappeningGraph>;
  /** `${tracker}/${event}` → happening id. */
  happeningOfEvent: Map<string, string>;
  /** Relations kept (both ends in published trackers), newest first. */
  relations: GraphRelationInput[];
}

// ── Build ──

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function buildGraph(input: GraphInput): Graph {
  const visible = new Map(input.trackers.filter((t) => t.status !== 'draft').map((t) => [t.slug, t]));
  const catalog = new Map(input.entities.map((e) => [e.id, e]));
  const topics = new Map(input.topics.map((t) => [t.id, t]));
  const ref = (e: GraphEntityInput): EntityRef => ({ id: e.id, kind: e.kind, label: e.labels.en });
  const trackerName = (slug: string): string => {
    const t = visible.get(slug);
    return t ? t.shortName || t.name : slug;
  };

  // Happenings, without draft members; one left is no longer a shared fact.
  const happenings = new Map<string, HappeningGraph>();
  const happeningOfEvent = new Map<string, string>();
  const sharedHappenings = new Map<string, number>();
  for (const h of [...input.happenings].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))) {
    const events = h.members.filter((m) => visible.has(m.tracker));
    if (events.length < 2) continue;
    happenings.set(h.id, { id: h.id, date: h.date, title: h.title, events, entities: [], sources: h.sources ?? [], relations: [] });
    for (const m of events) happeningOfEvent.set(`${m.tracker}/${m.event}`, h.id);
    for (let i = 0; i < events.length; i++) {
      for (let j = i + 1; j < events.length; j++) {
        const k = pairKey(events[i].tracker, events[j].tracker);
        sharedHappenings.set(k, (sharedHappenings.get(k) ?? 0) + 1);
      }
    }
  }

  // Entity mentions over the events of visible trackers.
  const entityEvents = new Map<string, number>();
  const entityTrackerEvents = new Map<string, Map<string, number>>();
  const entityFacts = new Map<string, Set<string>>();
  const entityHappenings = new Map<string, Set<string>>();
  const trackerEntityEvents = new Map<string, Map<string, number>>();
  const trackerEventsWithEntities = new Map<string, number>();
  const happeningEntityCounts = new Map<string, Map<string, number>>();
  for (const slug of [...visible.keys()].sort()) {
    const events = input.eventEntities[slug] ?? {};
    const perTracker = new Map<string, number>();
    let withEntities = 0;
    for (const [eventId, ev] of Object.entries(events)) {
      const ids = [...new Set(ev.entities)].filter((id) => catalog.has(id));
      if (ids.length === 0) continue;
      withEntities++;
      const key = `${slug}/${eventId}`;
      const hp = happeningOfEvent.get(key);
      for (const id of ids) {
        entityEvents.set(id, (entityEvents.get(id) ?? 0) + 1);
        perTracker.set(id, (perTracker.get(id) ?? 0) + 1);
        let byTracker = entityTrackerEvents.get(id);
        if (!byTracker) entityTrackerEvents.set(id, (byTracker = new Map()));
        byTracker.set(slug, (byTracker.get(slug) ?? 0) + 1);
        let facts = entityFacts.get(id);
        if (!facts) entityFacts.set(id, (facts = new Set()));
        facts.add(hp ?? key);
        if (hp) {
          let hps = entityHappenings.get(id);
          if (!hps) entityHappenings.set(id, (hps = new Set()));
          hps.add(hp);
          let counts = happeningEntityCounts.get(hp);
          if (!counts) happeningEntityCounts.set(hp, (counts = new Map()));
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
    }
    trackerEntityEvents.set(slug, perTracker);
    trackerEventsWithEntities.set(slug, withEntities);
  }

  for (const h of happenings.values()) {
    const counts = happeningEntityCounts.get(h.id) ?? new Map<string, number>();
    // Map iteration keeps first-mention order, so ties stay in reading order.
    h.entities = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => ref(catalog.get(id)!));
  }

  // Relations between events of published trackers, newest first.
  const relations = (input.relations ?? [])
    .filter((r) => visible.has(r.from.tracker) && visible.has(r.to.tracker))
    .sort((a, b) => laterDate(b).localeCompare(laterDate(a)) || relKey(a).localeCompare(relKey(b)));
  const edge = (r: GraphRelationInput, direction: 'out' | 'in'): EventRelationEdge => {
    const [self, other] = direction === 'out' ? [r.from, r.to] : [r.to, r.from];
    const hp = happeningOfEvent.get(`${other.tracker}/${other.event}`);
    return {
      type: r.type,
      direction,
      event: { tracker: self.tracker, event: self.event },
      other: { tracker: other.tracker, event: other.event, date: other.date, title: other.title, ...(hp ? { happening: hp } : {}) },
    };
  };
  const edgesOf = new Map<string, EventRelationEdge[]>();
  for (const r of relations) {
    for (const direction of ['out', 'in'] as const) {
      const self = direction === 'out' ? r.from : r.to;
      const k = `${self.tracker}/${self.event}`;
      edgesOf.set(k, [...(edgesOf.get(k) ?? []), edge(r, direction)]);
    }
  }
  for (const h of happenings.values()) {
    // A relation between two members of one happening would be a loop: there is none, members tell one fact.
    h.relations = h.events.flatMap((m) => edgesOf.get(`${m.tracker}/${m.event}`) ?? []);
  }

  const evidence = new Map(input.relatedEvidence.map((p) => [pairKey(p.a, p.b), p.shared]));

  const trackers = new Map<string, TrackerGraph>();
  for (const t of [...visible.values()].sort((a, b) => a.slug.localeCompare(b.slug))) {
    const seen = new Set<string>();
    const neighbours: TrackerNeighbour[] = [];
    for (const r of t.related ?? []) {
      if (!visible.has(r.slug) || r.slug === t.slug || seen.has(r.slug)) continue;
      seen.add(r.slug);
      const k = pairKey(t.slug, r.slug);
      neighbours.push({
        slug: r.slug,
        name: trackerName(r.slug),
        relation: r.relation,
        evidence: { sharedArticles: evidence.get(k) ?? null, sharedHappenings: sharedHappenings.get(k) ?? 0 },
      });
    }
    const perTracker = trackerEntityEvents.get(t.slug) ?? new Map<string, number>();
    const top = [...perTracker.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, TRACKER_TOP_ENTITIES)
      .map(([id, events]) => ({ ...ref(catalog.get(id)!), events }));
    const shared: SharedHappening[] = [];
    for (const h of happenings.values()) {
      const own = h.events.find((m) => m.tracker === t.slug);
      if (!own) continue;
      shared.push({
        id: h.id,
        date: h.date,
        title: h.title,
        event: own.event,
        trackers: h.events.filter((m) => m.tracker !== t.slug).map((m) => m.tracker),
      });
    }
    trackers.set(t.slug, {
      slug: t.slug,
      name: t.name,
      status: t.status,
      topics: (t.topics ?? []).flatMap((id) => {
        const topic = topics.get(id);
        return topic ? [{ id, label: topic.label }] : [];
      }),
      neighbours,
      eventsWithEntities: trackerEventsWithEntities.get(t.slug) ?? 0,
      entityCount: perTracker.size,
      topEntities: top,
      happenings: shared,
      relations: relations.flatMap((r) => [
        ...(r.from.tracker === t.slug ? [edge(r, 'out')] : []),
        ...(r.to.tracker === t.slug ? [edge(r, 'in')] : []),
      ]),
    });
  }

  const entities = new Map<string, EntityGraph>();
  const mentioned = [...entityEvents.keys()].sort(
    (a, b) => (entityFacts.get(b)!.size - entityFacts.get(a)!.size) || a.localeCompare(b),
  );
  for (const id of mentioned) {
    const e = catalog.get(id)!;
    const byTracker = entityTrackerEvents.get(id)!;
    const facts = entityFacts.get(id)!.size;
    const hps = entityHappenings.get(id) ?? new Set<string>();
    entities.set(id, {
      id,
      kind: e.kind,
      labels: e.labels,
      ...(e.description ? { description: e.description } : {}),
      ...(e.descriptionEs ? { descriptionEs: e.descriptionEs } : {}),
      events: entityEvents.get(id)!,
      facts,
      trackers: [...byTracker.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([slug, events]) => ({ slug, name: trackerName(slug), events })),
      // `happenings` is newest first, so filtering it keeps that order.
      happenings: [...happenings.values()]
        .filter((h) => hps.has(h.id))
        .map((h) => ({ id: h.id, date: h.date, title: h.title, trackers: h.events.map((m) => m.tracker) })),
      page: {
        indexable: entityPageIndexable({ facts, trackers: byTracker.size }),
        minFacts: ENTITY_PAGE_MIN_FACTS,
        minTrackers: ENTITY_PAGE_MIN_TRACKERS,
      },
    });
  }

  return { trackers, entities, happenings, happeningOfEvent, relations };
}

/** The later end's date: `causes` runs earlier → later, `respondsTo` later → earlier. */
function laterDate(r: GraphRelationInput): string {
  return r.type === 'causes' ? r.to.date : r.from.date;
}

function relKey(r: GraphRelationInput): string {
  return `${r.type}|${r.from.tracker}/${r.from.event}|${r.to.tracker}/${r.to.event}`;
}

// ── Lookup ──

/** Lowercase, diacritics folded, single spaces: how names are compared. */
export function foldName(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Entities of the catalog whose id, label or alias (any language) equals
 * `query` once folded. Only entities the graph knows (named by at least one
 * event) are returned, most facts first.
 */
export function findEntities(graph: Graph, catalog: GraphEntityInput[], query: string): EntityGraph[] {
  const q = query.trim();
  const direct = graph.entities.get(q);
  if (direct) return [direct];
  const folded = foldName(q);
  if (!folded) return [];
  const hits: EntityGraph[] = [];
  for (const e of catalog) {
    const node = graph.entities.get(e.id);
    if (!node) continue;
    const names = [
      ...Object.values(e.labels),
      ...Object.values(e.aliases ?? {}).flatMap((list) => list ?? []),
    ].filter((n): n is string => typeof n === 'string');
    if (names.some((n) => foldName(n) === folded)) hits.push(node);
  }
  return hits.sort((a, b) => b.facts - a.facts || a.id.localeCompare(b.id));
}

// ── Loading ──

/** The file access the loader needs, so this module stays import-free. */
export interface GraphIO {
  /** Parsed JSON, or undefined when the file does not exist. */
  readJson(path: string): unknown;
  /** File names in a directory, or [] when it does not exist. */
  list(dir: string): string[];
  join(...parts: string[]): string;
}

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MONTH_FILE = /^\d{4}-\d{2}\.json$/;
const ENTITY_KIND_FILE = /^[a-z-]+\.json$/;
const NOT_CATALOG = new Set(['overrides.json']);

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Read everything buildGraph needs from a repository root. */
export function loadGraphInput(root: string, io: GraphIO): GraphInput {
  const trackers: GraphTrackerInput[] = [];
  for (const dir of io.list(io.join(root, 'trackers')).sort()) {
    if (!KEBAB.test(dir)) continue;
    const cfg = io.readJson(io.join(root, 'trackers', dir, 'tracker.json')) as Partial<GraphTrackerInput> | undefined;
    if (!cfg || typeof cfg.slug !== 'string' || typeof cfg.name !== 'string') continue;
    trackers.push({
      slug: cfg.slug,
      name: cfg.name,
      shortName: cfg.shortName,
      ...(typeof cfg.subject === 'string' ? { subject: cfg.subject } : {}),
      status: typeof cfg.status === 'string' ? cfg.status : 'active',
      topics: asArray<string>(cfg.topics),
      related: asArray<{ slug: string; relation: string }>(cfg.related),
    });
  }

  const ontology = io.join(root, 'ontology');
  const topics = asArray<GraphTopicInput>((io.readJson(io.join(ontology, 'topics.json')) as { topics?: unknown })?.topics);

  const entities: GraphEntityInput[] = [];
  const entityDir = io.join(ontology, 'entities');
  for (const f of io.list(entityDir).sort()) {
    if (!ENTITY_KIND_FILE.test(f) || NOT_CATALOG.has(f)) continue;
    const file = io.readJson(io.join(entityDir, f)) as { entities?: unknown } | undefined;
    entities.push(...asArray<GraphEntityInput>(file?.entities));
  }

  const eventEntities: GraphInput['eventEntities'] = {};
  const eeDir = io.join(ontology, 'event-entities');
  for (const f of io.list(eeDir).sort()) {
    if (!f.endsWith('.json') || f.startsWith('_')) continue;
    const file = io.readJson(io.join(eeDir, f)) as { tracker?: unknown; events?: unknown } | undefined;
    if (!file || typeof file.tracker !== 'string' || !file.events || typeof file.events !== 'object') continue;
    eventEntities[file.tracker] = file.events as Record<string, { entities: string[] }>;
  }

  const happenings: GraphHappeningInput[] = [];
  const hpDir = io.join(ontology, 'happenings');
  for (const f of io.list(hpDir).sort()) {
    if (!MONTH_FILE.test(f)) continue;
    const file = io.readJson(io.join(hpDir, f)) as { happenings?: unknown } | undefined;
    happenings.push(...asArray<GraphHappeningInput>(file?.happenings));
  }

  const audit = io.readJson(io.join(ontology, 'related-audit.json')) as { pairs?: unknown } | undefined;
  const relatedEvidence = asArray<{ a: string; b: string; shared: number }>(audit?.pairs).filter(
    (p) => typeof p?.a === 'string' && typeof p?.b === 'string' && typeof p?.shared === 'number',
  );

  const relations: GraphRelationInput[] = [];
  const relDir = io.join(ontology, 'relations');
  for (const f of io.list(relDir).sort()) {
    if (!MONTH_FILE.test(f)) continue;
    const file = io.readJson(io.join(relDir, f)) as { relations?: unknown } | undefined;
    relations.push(
      ...asArray<GraphRelationInput>(file?.relations).filter(
        (r) => typeof r?.type === 'string' && typeof r?.from?.tracker === 'string' && typeof r?.to?.tracker === 'string',
      ),
    );
  }

  return { trackers, topics, entities, eventEntities, happenings, relatedEvidence, relations };
}
