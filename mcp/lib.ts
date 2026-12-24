/**
 * Data access and response shaping for the Watchboard MCP server.
 *
 * Kept free of side effects (no transport, no process.env, no exit) so the
 * tests can point it at a fixture tree and the server can decide what to do
 * when the repository root cannot be found.
 */

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  buildGraph,
  findEntities,
  loadGraphInput,
  type Graph,
  type GraphInput,
  type GraphIO,
} from "./graph.js";

// ── Limits ──

/** Hard ceiling for the text of any tool response. */
export const CHARACTER_LIMIT = 50_000;
export const DEFAULT_EVENT_LIMIT = 20;
export const MAX_EVENT_LIMIT = 100;
export const DEFAULT_BREAKING_LIMIT = 10;
export const MAX_BREAKING_LIMIT = 50;
export const DEFAULT_DIGESTS_PER_TRACKER = 3;
export const MAX_DIGESTS_PER_TRACKER = 20;
/** The ontology graph is rebuilt from disk at most this often (~150 ms a build). */
export const GRAPH_CACHE_MS = 60_000;

// ── Types ──

export interface TrackerConfig {
  slug: string;
  name: string;
  shortName: string;
  description: string;
  domain: string;
  status: "active" | "archived" | "draft";
  startDate?: string;
  region?: string;
  country?: string;
  tags?: string[];
  /** Topic vocabulary ids (ontology/topics.json). */
  topics?: string[];
  series?: string;
  /** The topic is paused: no news for weeks, not updated until there is. */
  frozen?: { since: string; reason: string };
}

export interface KpiItem {
  id: string;
  label: string;
  value: string;
  color: string;
  source: string;
  contested: boolean;
  contestNote?: string;
  delta?: string;
  trend?: string;
  lastUpdated?: string;
}

export interface ClaimItem {
  id: string;
  question: string;
  sideA: { label: string; text: string };
  sideB: { label: string; text: string };
  /** Pages that state the positions; absent = nobody has linked one yet. */
  sources?: { name: string; url: string; date?: string; tier: number }[];
  resolution?: string;
  lastUpdated?: string;
}

export interface DigestEntry {
  date: string;
  title: string;
  summary: string;
  sectionsUpdated?: string[];
  source?: string;
}

export interface MetaData {
  operationName?: string;
  dayCount?: number;
  dateline?: string;
  heroHeadline?: string;
  heroSubtitle?: string;
  footerNote?: string;
  lastUpdated?: string;
  breaking?: boolean;
}

export interface TimelineEvent {
  id: string;
  date?: string;
  year: string;
  title: string;
  type: string;
  /**
   * `type` normalised to the fixed vocabulary in ontology/event-types.json
   * (ON-01): `other` when the raw text has no alias yet. Absent only when the
   * repository has no vocabulary file.
   */
  typeId?: string;
  detail: string;
  /** "unverified": below the sourcing bar, as the event's page says. */
  status?: string;
  confidence?: string;
  confidenceReason?: string;
  sources: Array<{ name: string; tier: number; url?: string; pole?: string }>;
  media?: Array<{ type: string; url: string; caption?: string; source?: string }>;
}

// ── Event-type vocabulary (ON-01) ──

/**
 * Same normalisation as `normalizeRawType` in src/lib/ontology/event-types.ts
 * (lowercase, trimmed, single spaces). Duplicated because this package is
 * built on its own (rootDir "."); lib.test.ts and the root
 * event-types.test.ts assert the same cases against each copy.
 */
export function normalizeRawType(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/** raw type → vocabulary id, from ontology/event-types.json; null when the file is missing or unreadable. */
export function loadEventTypeResolver(repoRoot: string): ((rawType: unknown) => string) | null {
  const file = join(repoRoot, "ontology", "event-types.json");
  if (!existsSync(file)) return null;
  let vocab: { types?: Array<{ id?: unknown }>; groups?: Array<{ id?: unknown }>; aliases?: Record<string, unknown> };
  try {
    vocab = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
  const idsOf = (list: Array<{ id?: unknown }> | undefined) =>
    new Set((list ?? []).map((t) => t?.id).filter((id): id is string => typeof id === "string"));
  // An alias may point at a type (`diplomacy.talks`) or a whole group (`diplomacy`);
  // only a type id written as the raw text maps to itself, as in src/lib.
  const typeIds = idsOf(vocab.types);
  const targets = new Set([...typeIds, ...idsOf(vocab.groups)]);
  const aliases = vocab.aliases ?? {};
  return (rawType) => {
    if (typeof rawType !== "string") return "other";
    const key = normalizeRawType(rawType);
    const alias = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (typeof alias === "string" && targets.has(alias)) return alias;
    return typeIds.has(key) ? key : "other";
  };
}

// ── Repository root ──

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** A Watchboard root has a trackers/ directory holding at least one tracker.json. */
export function isWatchboardRoot(dir: string): boolean {
  const trackersDir = join(dir, "trackers");
  if (!isDirectory(trackersDir)) return false;
  try {
    return readdirSync(trackersDir, { withFileTypes: true }).some(
      (d) => d.isDirectory() && existsSync(join(trackersDir, d.name, "tracker.json")),
    );
  } catch {
    return false;
  }
}

/**
 * Find the repository root.
 *
 * The server used to assume `resolve(__dirname, "..")`, which is the repo root
 * when tsx runs mcp/server.ts and mcp/ itself when node runs the compiled
 * mcp/dist/server.js — so `npm run build && npm start` looked for
 * mcp/trackers, found nothing and answered every tool with empty data.
 *
 * Order: an explicit override (WATCHBOARD_ROOT) must be a valid root or this
 * throws — falling back to a guess would hide the misconfiguration. Otherwise
 * walk up from each start directory (the module's own directory first, then
 * the working directory) to the first ancestor that is a Watchboard root.
 */
export function resolveRepoRoot(opts: { override?: string; startDirs: string[] }): string {
  const override = opts.override?.trim();
  if (override) {
    const root = resolve(override);
    if (isWatchboardRoot(root)) return root;
    throw new Error(
      `WATCHBOARD_ROOT=${override} is not a Watchboard repository: ${join(root, "trackers")} has no tracker directories.`,
    );
  }

  const searched: string[] = [];
  for (const start of opts.startDirs) {
    let dir = resolve(start);
    for (;;) {
      if (!searched.includes(dir)) {
        searched.push(dir);
        if (isWatchboardRoot(dir)) return dir;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  throw new Error(
    `Could not find the Watchboard repository (a directory with trackers/*/tracker.json) above ${opts.startDirs.join(
      " or ",
    )}. Run the server from inside a Watchboard clone or set WATCHBOARD_ROOT to its path.`,
  );
}

// ── Data store ──

export type ParseErrorReporter = (file: string, error: unknown) => void;

export interface EventWithTracker extends TimelineEvent {
  tracker: string;
}

/** Slugs are directory names; anything that could escape trackers/ is rejected. */
export function isSafeSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*$/i.test(slug) && !slug.includes("..");
}

export function createStore(repoRoot: string, onParseError?: ParseErrorReporter) {
  const trackersDir = join(repoRoot, "trackers");
  const typeIdOf = loadEventTypeResolver(repoRoot);

  function readJsonFile<T>(filePath: string): T | undefined {
    if (!existsSync(filePath)) return undefined;
    try {
      return JSON.parse(readFileSync(filePath, "utf-8")) as T;
    } catch (error) {
      // A file that exists but does not parse is a data defect, not "no data":
      // say so on stderr instead of answering as if the tracker were empty.
      onParseError?.(filePath, error);
      return undefined;
    }
  }

  function trackerFile(slug: string, ...parts: string[]): string | undefined {
    if (!isSafeSlug(slug)) return undefined;
    return join(trackersDir, slug, ...parts);
  }

  function loadTrackerConfig(slug: string): TrackerConfig | undefined {
    const file = trackerFile(slug, "tracker.json");
    return file ? readJsonFile<TrackerConfig>(file) : undefined;
  }

  function loadAllTrackerConfigs(): TrackerConfig[] {
    if (!existsSync(trackersDir)) return [];
    const configs: TrackerConfig[] = [];
    for (const d of readdirSync(trackersDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const cfg = loadTrackerConfig(d.name);
      if (cfg) configs.push(cfg);
    }
    return configs;
  }

  function loadArray<T>(slug: string, name: string): T[] {
    const file = trackerFile(slug, "data", name);
    const value = file ? readJsonFile<unknown>(file) : undefined;
    return Array.isArray(value) ? (value as T[]) : [];
  }

  const loadTrackerKpis = (slug: string) => loadArray<KpiItem>(slug, "kpis.json");
  const loadTrackerClaims = (slug: string) => loadArray<ClaimItem>(slug, "claims.json");
  const loadTrackerDigests = (slug: string) => loadArray<DigestEntry>(slug, "digests.json");

  function loadTrackerMeta(slug: string): MetaData | undefined {
    const file = trackerFile(slug, "data", "meta.json");
    return file ? readJsonFile<MetaData>(file) : undefined;
  }

  /** Daily partition files (YYYY-MM-DD.json) of one tracker, newest first. */
  function listEventPartitions(slug: string): Array<{ tracker: string; day: string; file: string }> {
    const dir = trackerFile(slug, "data", "events");
    if (!dir || !existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse()
      .map((f) => ({ tracker: slug, day: f.slice(0, -".json".length), file: join(dir, f) }));
  }

  function readPartition(p: { day: string; file: string }): TimelineEvent[] {
    const value = readJsonFile<unknown>(p.file);
    if (!Array.isArray(value)) return [];
    return (value as TimelineEvent[]).map((evt) => {
      const withDate = evt.date ? evt : { ...evt, date: p.day };
      return typeIdOf ? { ...withDate, typeId: typeIdOf(evt.type) } : withDate;
    });
  }

  /**
   * The events of timeline.json, the last era first: what a topic had before
   * its daily files, dated by a year or a month as often as by a day. Until
   * 24 Dec 2026 no tool saw them, and a topic told by years had no event.
   */
  function loadTimelineEvents(slug: string): TimelineEvent[] {
    return loadArray<{ events?: TimelineEvent[] }>(slug, "timeline.json")
      .flatMap((era) => (Array.isArray(era?.events) ? era.events : []))
      .reverse()
      .map((evt) => (typeIdOf ? { ...evt, typeId: typeIdOf(evt.type) } : evt));
  }

  function countEvents(slug: string): number {
    return listEventPartitions(slug).reduce((n, p) => n + readPartition(p).length, 0) + loadTimelineEvents(slug).length;
  }

  function loadTrackerEvents(slug: string, limit: number = DEFAULT_EVENT_LIMIT, offset = 0): TimelineEvent[] {
    const events = collectEvents(slug, offset + limit);
    return events.slice(offset);
  }

  function collectEvents(slug: string, limit: number): TimelineEvent[] {
    const events: TimelineEvent[] = [];
    for (const p of listEventPartitions(slug)) {
      for (const evt of readPartition(p)) {
        if (events.length >= limit) return events;
        events.push(evt);
      }
    }
    return [...events, ...loadTimelineEvents(slug).slice(0, limit - events.length)];
  }

  function countEventDays(slug: string): number {
    return listEventPartitions(slug).length;
  }

  /**
   * Keyword search, newest first across every tracker searched.
   *
   * This used to walk trackers alphabetically and stop at `limit`, so
   * "ceasefire" returned months-old events of afghanistan-pakistan-war ahead
   * of anything from this week. Partitions of all trackers are now merged and
   * read in (day desc, tracker asc) order; the first `limit` matches are by
   * construction the newest, and reading stops there.
   *
   * Ordering uses the partition day, not `evt.date`: that field is free text
   * ("Oct 6, 2026" in some trackers) and does not sort.
   */
  function searchEvents(query: string, trackerSlug: string | undefined, limit: number): EventWithTracker[] {
    const needle = query.toLowerCase();
    const slugs = trackerSlug
      ? [trackerSlug]
      : loadAllTrackerConfigs()
          .filter((t) => t.status !== "draft")
          .map((t) => t.slug);

    const partitions = slugs.flatMap(listEventPartitions);
    partitions.sort((a, b) => (a.day === b.day ? a.tracker.localeCompare(b.tracker) : a.day < b.day ? 1 : -1));

    const results: EventWithTracker[] = [];
    for (const p of partitions) {
      for (const evt of readPartition(p)) {
        const haystack = [evt.title, evt.detail, evt.type].map((s) => (typeof s === "string" ? s.toLowerCase() : ""));
        if (haystack.some((s) => s.includes(needle))) {
          results.push({ ...evt, tracker: p.tracker });
          if (results.length >= limit) return results;
        }
      }
    }
    // Then the ones known by year or month, which no day orders.
    for (const slug of slugs) {
      for (const evt of loadTimelineEvents(slug)) {
        if (![evt.title, evt.detail, evt.type].some((s) => typeof s === "string" && s.toLowerCase().includes(needle))) continue;
        results.push({ ...evt, tracker: slug });
        if (results.length >= limit) return results;
      }
    }
    return results;
  }

  /** Activity scores from the generated public API (scripts/generate-api.ts, plan E7). */
  function loadActivityIndex(): Map<string, number> {
    const out = new Map<string, number>();
    const raw = readJsonFile<unknown>(join(repoRoot, "public", "api", "v1", "trackers.json"));
    const r = raw as { trackers?: unknown } | unknown[] | undefined;
    const list: unknown[] = Array.isArray(r) ? r : Array.isArray(r?.trackers) ? (r.trackers as unknown[]) : [];
    for (const t of list as Array<{ slug?: unknown; activity?: { score?: unknown } }>) {
      const score = t?.activity?.score;
      if (typeof t?.slug === "string" && typeof score === "number") out.set(t.slug, score);
    }
    return out;
  }

  function getLastUpdated(slug: string): string | undefined {
    const meta = loadTrackerMeta(slug);
    if (meta?.lastUpdated) return meta.lastUpdated;
    const digests = loadTrackerDigests(slug);
    return digests.length > 0 ? digests[0].date : undefined;
  }

  /**
   * The ontology graph (ON-08), built from ontology/ and tracker.json with
   * the same code as /api/v1/graph/ (graph.ts is a verbatim copy of
   * src/lib/ontology/graph.ts). Cached for GRAPH_CACHE_MS.
   */
  const graphIO: GraphIO = {
    readJson: (path) => readJsonFile<unknown>(path),
    list: (dir) => {
      try {
        return existsSync(dir) ? readdirSync(dir) : [];
      } catch {
        return [];
      }
    },
    join,
  };
  let graphCache: { at: number; input: GraphInput; graph: Graph } | undefined;
  function loadGraph(now: number = Date.now()): { input: GraphInput; graph: Graph } {
    if (!graphCache || now - graphCache.at > GRAPH_CACHE_MS) {
      const input = loadGraphInput(repoRoot, graphIO);
      graphCache = { at: now, input, graph: buildGraph(input) };
    }
    return graphCache;
  }

  return {
    repoRoot,
    trackersDir,
    loadGraph,
    loadTrackerConfig,
    loadAllTrackerConfigs,
    loadTrackerKpis,
    loadTrackerClaims,
    loadTrackerDigests,
    loadTrackerMeta,
    loadTrackerEvents,
    countEventDays,
    countEvents,
    searchEvents,
    loadActivityIndex,
    getLastUpdated,
  };
}

export type Store = ReturnType<typeof createStore>;

// ── Response shaping ──

/**
 * The trackers list_trackers returns: never drafts, then the optional exact
 * filters. `topic` matches one id of the topic vocabulary
 * (ontology/topics.json), e.g. "nuclear-weapons".
 */
export function filterTrackers(
  configs: TrackerConfig[],
  filter: { domain?: string; status?: string; topic?: string },
): TrackerConfig[] {
  return configs
    .filter((t) => t.status !== "draft")
    .filter((t) => !filter.domain || t.domain === filter.domain)
    .filter((t) => !filter.status || t.status === filter.status)
    .filter((t) => !filter.topic || (Array.isArray(t.topics) && t.topics.includes(filter.topic)));
}

/**
 * Serialise a list inside an envelope, dropping whole items from the end
 * until the JSON fits in `limit` characters.
 *
 * The old truncateIfNeeded() cut the string at 50,000 characters, which left
 * list_trackers as invalid JSON with a hint about filters the tool did not
 * have, and get_breaking_news did not call it at all (305k characters).
 * Here the result is always parseable and says how many items it carries:
 * `{ ...envelope, total, returned, truncated, hint?, [key]: items }`.
 *
 * Compact JSON on purpose: indentation was a third of list_trackers' size,
 * and the reader is a model, not a person.
 */
export function boundedList<T>(
  key: string,
  items: T[],
  envelope: Record<string, unknown> = {},
  opts: { limit?: number; hint?: string; total?: number } = {},
): string {
  const limit = opts.limit ?? CHARACTER_LIMIT;
  // `total` may exceed items.length when the caller already applied a limit.
  const total = Math.max(opts.total ?? items.length, items.length);
  const render = (n: number): string => {
    const truncated = n < total;
    return JSON.stringify({
      ...envelope,
      total,
      returned: n,
      truncated,
      ...(truncated && opts.hint ? { hint: opts.hint } : {}),
      [key]: items.slice(0, n),
    });
  };

  const full = render(items.length);
  if (full.length <= limit) return full;

  // Largest n whose rendering fits; render(n) grows with n.
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (render(mid).length <= limit) lo = mid;
    else hi = mid - 1;
  }
  const text = render(lo);
  if (text.length <= limit) return text;
  // Only reachable when the envelope alone exceeds the limit.
  return JSON.stringify({ error: "Response too large to return.", total, returned: 0, truncated: true });
}

/** `paused` and why, as the topic's page says it. */
export function pausedOf(t: TrackerConfig): { paused: boolean; pausedSince?: string; pausedReason?: string } {
  return t.frozen ? { paused: true, pausedSince: t.frozen.since, pausedReason: t.frozen.reason?.replace(/^Prune:\s*/, "") } : { paused: false };
}

/** Serialise a single object, refusing (as valid JSON) rather than cutting it mid-way. */
export function boundedObject(value: unknown, limit: number = CHARACTER_LIMIT): string {
  const text = JSON.stringify(value);
  if (text.length <= limit) return text;
  return JSON.stringify({ error: `Response exceeded ${limit} characters and was withheld.`, truncated: true });
}

// ── Ontology graph responses (ON-08) ──

export type GraphAnswer = { ok: true; text: string } | { ok: false; error: string; candidates?: unknown[] };

export const DEFAULT_GRAPH_ENTITY_LIMIT = 20;

/** get_tracker_graph: everything but the happenings in the envelope; happenings cut at item boundaries. */
export function trackerGraphAnswer(graph: Graph, slug: string): GraphAnswer {
  const t = graph.trackers.get(slug);
  if (!t) return { ok: false, error: `Tracker "${slug}" not found (or a draft). Use list_trackers to see available trackers.` };
  const { happenings, topics, ...rest } = t;
  return {
    ok: true,
    text: boundedList(
      "happenings",
      happenings,
      { ...rest, topics: topics.map((x) => ({ id: x.id, label: x.label.en })) },
      { hint: "Happenings are newest first; call get_happening with an id for its events and entities." },
    ),
  };
}

/**
 * get_entity: by id (Q… or x_…) or by a label/alias in en/es/fr/pt, compared
 * without case or accents. Several entities with that name is an error that
 * lists them, so the caller can ask again by id.
 */
export function entityAnswer(graph: Graph, catalog: GraphInput["entities"], query: string): GraphAnswer {
  const hits = findEntities(graph, catalog, query);
  if (hits.length === 0) {
    const known = catalog.some((e) => e.id === query.trim());
    return {
      ok: false,
      error: known
        ? `Entity "${query}" is in the catalog but no event of a published tracker names it.`
        : `No entity with the id, name or alias "${query}". Try an English label ("Iran", "Hamas") or a Wikidata id ("Q794").`,
    };
  }
  if (hits.length > 1) {
    return {
      ok: false,
      error: `"${query}" names ${hits.length} entities; ask again with one id.`,
      candidates: hits.map((e) => ({ id: e.id, kind: e.kind, label: e.labels.en, description: e.description, facts: e.facts })),
    };
  }
  const { happenings, ...rest } = hits[0];
  return {
    ok: true,
    text: boundedList("happenings", happenings, rest, {
      hint: "Happenings are newest first; call get_happening with an id for its events.",
    }),
  };
}

/** get_happening: by id, or by the tracker and event id of one of its events. */
export function happeningAnswer(graph: Graph, by: { id?: string; tracker?: string; event?: string }): GraphAnswer {
  let id = by.id?.trim();
  if (!id) {
    if (!by.tracker || !by.event) return { ok: false, error: "Give a happening id, or both tracker and event." };
    id = graph.happeningOfEvent.get(`${by.tracker}/${by.event}`);
    if (!id) return { ok: false, error: `Event "${by.event}" of "${by.tracker}" is not part of any happening (no other tracker tells it).` };
  }
  const h = graph.happenings.get(id);
  if (!h) return { ok: false, error: `Happening "${id}" not found. Ids look like hp_20260501_05b975; get_tracker_graph lists a tracker's.` };
  return { ok: true, text: boundedObject(h) };
}
