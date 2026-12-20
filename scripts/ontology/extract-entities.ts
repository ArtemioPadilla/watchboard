/**
 * extract-entities.ts — backfill entity references for every local event
 * (ontology plan ON-05, §6.2 steps 2 and 4). Deterministic, offline, zero
 * model quota.
 *
 *   npx tsx scripts/ontology/extract-entities.ts               write ontology/event-entities/
 *   npx tsx scripts/ontology/extract-entities.ts --dry-run     print coverage, write nothing
 *   npx tsx scripts/ontology/extract-entities.ts --git <ref>   read the corpus from a git ref
 *   npx tsx scripts/ontology/extract-entities.ts --check       exit 1 when a tracker file differs from a full rebuild
 *
 * Reads the ON-04 catalog (ontology/entities/*.json) and the terms its audit
 * resolved, matches every event's title and detail (lib/entity-extract.ts)
 * and geoparses the title — or, failing that, the first sentence of the
 * detail — with the gazetteer (src/lib/gazetteer.ts) for the place.
 *
 * Output goes to ontology/event-entities/{tracker}.json, one line per
 * event, and not into the event files themselves: the ~20k partition and
 * timeline files are rewritten by the nightly, the hourly act and the
 * translator, and an extra field in each would mean a 20k-file diff now
 * and merge noise forever. ontology/event-entities/_summary.json holds the
 * coverage. Running it twice on the same data writes the same bytes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DISCOVERED_ENTITY_FILE,
  DiscoveredEntityFileSchema,
  ENTITY_FILE,
  EntityFileSchema,
  EventEntitiesFileSchema,
  type DiscoveredEntity,
  type Entity,
  type EventEntities,
} from '../../src/lib/ontology/schemas';
import { buildGazetteer, geoparse, normalizeName, type Gazetteer } from '../../src/lib/gazetteer';
import { gazetteerInputsOf, gitRefFromArgv, loadCorpus, type Corpus, type CorpusEvent } from './lib/corpus';
import { buildMatcher, extractEntities, fold, lowercaseDominant, tokenize, type Matcher, type Mention } from './lib/entity-extract';

const ROOT = process.cwd();
const ENTITIES_DIR = path.join(ROOT, 'ontology', 'entities');
export const OUT_DIR = path.join(ROOT, 'ontology', 'event-entities');

export interface Catalog {
  entities: Entity[];
  fetchedAt: string;
  terms: { term: string; id: string }[];
  dropSurfaces: { id: string; surface: string }[];
  contextRejects?: ContextReject[];
}

/**
 * A mention of `id` that is the wrong entity in a given context
 * (`overrides.json` `contextRejects`, 2026-12-19 audit step 6 item 3):
 * "Bundibugyo virus" is the Ebola strain, not Bundibugyo District, and
 * "Republicans" in a French tracker are Les Républicains, not the US party.
 * A mention is rejected when every condition given holds: `followedBy`
 * matches the text right after it (case-insensitive, anchored at the start),
 * the tracker's country is in `countries`. An entity whose every mention is
 * rejected leaves the event.
 */
export interface ContextReject {
  id: string;
  followedBy?: string;
  countries?: string[];
  reason: string;
}

/** The text right after a mention, in the field it was found in. */
export function textAfter(m: Mention, ev: { title: string; detail: string }): string {
  // Token offsets are in the folded text (diacritics stripped), so slice that.
  const text = fold(m.field === 'title' ? ev.title : ev.detail);
  const toks = tokenize(text);
  const n = tokenize(m.surface).length;
  const last = toks[m.at + n - 1];
  return last ? text.slice(last.start + last.raw.length) : '';
}

export function rejectedByContext(m: Mention, ev: { title: string; detail: string }, rules: ContextReject[], trackerCountry?: string): boolean {
  return rules.some((r) => {
    if (r.id !== m.entity) return false;
    if (r.countries && !(trackerCountry && r.countries.includes(trackerCountry.toUpperCase()))) return false;
    if (r.followedBy && !new RegExp(`^(?:${r.followedBy})`, 'iu').test(textAfter(m, ev))) return false;
    return true;
  });
}

export function loadCatalog(dir = ENTITIES_DIR): Catalog {
  const entities: Entity[] = [];
  let fetchedAt = '';
  for (const f of Object.values(ENTITY_FILE)) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) continue;
    const file = EntityFileSchema.parse(JSON.parse(fs.readFileSync(p, 'utf8')));
    entities.push(...file.entities);
    if (file.provenance.fetchedAt > fetchedAt) fetchedAt = file.provenance.fetchedAt;
  }
  const audit = JSON.parse(fs.readFileSync(path.join(dir, 'audit', 'actors.json'), 'utf8')) as { decisions: { term: string; qid: string | null; outcome: string }[] };
  const ids = new Set(entities.map((e) => e.id));
  const terms = audit.decisions
    .filter((d) => (d.outcome === 'accepted' || d.outcome === 'merged') && d.qid && ids.has(d.qid))
    .map((d) => ({ term: d.term, id: d.qid! }));
  // The daily candidate queue's additions (discover-entities.ts). Their date
  // stays out of `fetchedAt`, which heads every event-entities file: a new
  // entity must not rewrite 139 file headers.
  for (const e of loadDiscovered(dir)) {
    if (ids.has(e.id)) continue;
    ids.add(e.id);
    entities.push(e);
    terms.push({ term: e.corpus.term, id: e.id });
  }
  const overrides = JSON.parse(fs.readFileSync(path.join(dir, 'overrides.json'), 'utf8')) as {
    dropSurfaces?: { id: string; surface: string }[];
    contextRejects?: ContextReject[];
  };
  return { entities, fetchedAt, terms, dropSurfaces: overrides.dropSurfaces ?? [], contextRejects: overrides.contextRejects ?? [] };
}

/** ontology/entities/discovered.json, validated; none when absent. */
export function loadDiscovered(dir = ENTITIES_DIR): DiscoveredEntity[] {
  const p = path.join(dir, DISCOVERED_ENTITY_FILE);
  if (!fs.existsSync(p)) return [];
  return DiscoveredEntityFileSchema.parse(JSON.parse(fs.readFileSync(p, 'utf8'))).entities;
}

/** Normalised label/alias → entity id, for names only one place or state answers to. */
export function placeIds(entities: Entity[]): Map<string, string> {
  const seen = new Map<string, Set<string>>();
  for (const e of entities) {
    if (e.kind !== 'place' && e.kind !== 'state') continue;
    for (const n of [...Object.values(e.labels), ...Object.values(e.aliases).flat()]) {
      if (!n) continue;
      const k = normalizeName(n);
      const s = seen.get(k) ?? new Set();
      s.add(e.id);
      seen.set(k, s);
    }
  }
  return new Map([...seen].filter(([, s]) => s.size === 1).map(([k, s]) => [k, [...s][0]]));
}

const firstSentence = (s: string): string => s.split(/(?<=[.!?])\s+/)[0] ?? '';

/** The text with every given name surface removed (case-insensitive, whole words). */
export function withoutNames(text: string, names: string[]): string {
  let out = text;
  for (const n of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    if (n.trim().length < 3) continue;
    const esc = n.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${esc}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1 ');
  }
  return out;
}

export function extractEvent(
  m: Matcher,
  gz: Gazetteer,
  places: Map<string, string>,
  ev: CorpusEvent,
  trackerCountry?: string,
  contextRejects: ContextReject[] = [],
): EventEntities {
  const raw = extractEntities(m, ev, trackerCountry);
  const mentions = contextRejects.length ? raw.mentions.filter((mm) => !rejectedByContext(mm, ev, contextRejects, trackerCountry)) : raw.mentions;
  const keptIds = new Set(mentions.map((mm) => mm.entity));
  const x = { ...raw, mentions, entities: raw.entities.filter((id) => keptIds.has(id)), agent: raw.agent && keptIds.has(raw.agent) ? raw.agent : undefined };
  const out: EventEntities = { entities: x.entities };
  if (x.agent) out.agent = x.agent;
  // A person's name is not a place: "Santiago Peña" must not put a
  // Paraguayan event in Santiago de Chile.
  const people = x.mentions.filter((mm) => m.kinds.get(mm.entity) === 'person').map((mm) => mm.surface);
  const g = geoparse(withoutNames(ev.title, people), ev.tracker, gz) ?? geoparse(firstSentence(withoutNames(ev.detail, people)), ev.tracker, gz);
  if (g) {
    const id = places.get(normalizeName(g.place));
    out.place = { name: g.place, lat: g.lat, lon: g.lon, kind: g.kind, ...(id ? { id } : {}) };
  }
  return out;
}

/** One event per line, keys in a fixed order: small diffs, stable bytes. */
export function serialise(tracker: string, catalog: string, events: Map<string, EventEntities>): string {
  const ids = [...events.keys()].sort();
  const lines = ids.map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(events.get(id))}`);
  return `{\n  "version": 1,\n  "tracker": ${JSON.stringify(tracker)},\n  "catalog": ${JSON.stringify(catalog)},\n  "events": {\n${lines.join(',\n')}\n  }\n}\n`;
}

export interface RunResult {
  perTracker: Map<string, Map<string, EventEntities>>;
  summary: {
    version: 1;
    catalog: string;
    events: number;
    withEntity: number;
    withPlace: number;
    coverage: number;
    mentions: number;
    duplicateIds: number;
    ambiguousSurfaces: number;
    byKind: Record<string, number>;
    byTracker: Record<string, { events: number; withEntity: number }>;
  };
}

/**
 * The extraction of one event, set up over a whole corpus: the words the
 * corpus writes mostly in lower case and the gazetteer are corpus-wide, so
 * the full rebuild (run) and the write-time path (ingest-graph.ts) build
 * them the same way and get the same answer for an event.
 */
export function prepareExtraction(corpus: Corpus, catalog: Catalog): { extract: (ev: CorpusEvent) => EventEntities; matcher: Matcher } {
  const commonWords = lowercaseDominant(corpus.events.map((e) => e.detail));
  const m = buildMatcher({ entities: catalog.entities, terms: catalog.terms, commonWords, dropSurfaces: catalog.dropSurfaces });
  const gz = buildGazetteer(gazetteerInputsOf(corpus), new Date(0));
  const places = placeIds(catalog.entities);
  return {
    matcher: m,
    extract: (ev) => extractEvent(m, gz, places, ev, corpus.trackers.get(ev.tracker)?.country, catalog.contextRejects ?? []),
  };
}

/** The per-tracker file under `dir`, parsed (an empty map when absent or unreadable). */
export function readEventEntities(dir: string, slug: string): Map<string, EventEntities> {
  try {
    const f = EventEntitiesFileSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, `${slug}.json`), 'utf8')));
    return new Map(Object.entries(f.events));
  } catch {
    return new Map();
  }
}

export function run(opts: { root?: string; gitRef?: string; catalog?: Catalog; corpus?: Corpus } = {}): RunResult {
  const catalog = opts.catalog ?? loadCatalog(opts.root ? path.join(opts.root, 'ontology', 'entities') : undefined);
  const corpus = opts.corpus ?? loadCorpus({ root: opts.root ?? ROOT, gitRef: opts.gitRef });
  const { extract, matcher: m } = prepareExtraction(corpus, catalog);
  const kindOf = new Map(catalog.entities.map((e) => [e.id, e.kind]));
  const perTracker = new Map<string, Map<string, EventEntities>>();
  let withEntity = 0;
  let withPlace = 0;
  let mentions = 0;
  let duplicateIds = 0;
  const byKind: Record<string, number> = {};
  const byTracker: RunResult['summary']['byTracker'] = {};
  for (const ev of corpus.events) {
    const map = perTracker.get(ev.tracker) ?? new Map();
    if (map.has(ev.id)) { duplicateIds++; continue; }
    const r = extract(ev);
    map.set(ev.id, r);
    perTracker.set(ev.tracker, map);
    const bt = (byTracker[ev.tracker] ??= { events: 0, withEntity: 0 });
    bt.events++;
    if (r.entities.length) { withEntity++; bt.withEntity++; }
    if (r.place) withPlace++;
    mentions += r.entities.length;
    for (const id of r.entities) byKind[kindOf.get(id)!] = (byKind[kindOf.get(id)!] ?? 0) + 1;
  }
  const events = [...perTracker.values()].reduce((n, x) => n + x.size, 0);
  return {
    perTracker,
    summary: {
      version: 1,
      catalog: catalog.fetchedAt,
      events,
      withEntity,
      withPlace,
      coverage: Math.round((withEntity / Math.max(events, 1)) * 10000) / 10000,
      mentions,
      duplicateIds,
      ambiguousSurfaces: m.dropped.length,
      byKind: Object.fromEntries(Object.entries(byKind).sort()),
      byTracker: Object.fromEntries(Object.entries(byTracker).sort()),
    },
  };
}

/**
 * Write every tracker's file and the summary (the full rebuild). Files of
 * trackers that are gone are removed. Returns the number of files written.
 */
export function writeAll(outDir: string, perTracker: Map<string, Map<string, EventEntities>>, catalog: Catalog, summary: RunResult['summary']): number {
  fs.mkdirSync(outDir, { recursive: true });
  let written = 0;
  const keep = new Set<string>(['_summary.json']);
  for (const [slug, events] of [...perTracker].sort(([a], [b]) => a.localeCompare(b))) {
    const text = serialise(slug, catalog.fetchedAt, events);
    EventEntitiesFileSchema.parse(JSON.parse(text));
    const file = path.join(outDir, `${slug}.json`);
    keep.add(`${slug}.json`);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
    fs.writeFileSync(file, text);
    written++;
  }
  // A tracker that is gone (or now a draft) leaves no stale file behind.
  for (const f of fs.readdirSync(outDir)) if (f.endsWith('.json') && !keep.has(f) && !f.startsWith('sample')) fs.rmSync(path.join(outDir, f));
  fs.writeFileSync(path.join(outDir, '_summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return written;
}

/** Tracker files that differ from what a full rebuild would write (the drift the write-time path left). */
export function driftOf(outDir: string, perTracker: Map<string, Map<string, EventEntities>>, catalog: Catalog): string[] {
  const out: string[] = [];
  for (const [slug, events] of perTracker) {
    const file = path.join(outDir, `${slug}.json`);
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (have !== serialise(slug, catalog.fetchedAt, events)) out.push(slug);
  }
  return out.sort();
}

function main(): void {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const catalog = loadCatalog();
  const { perTracker, summary } = run({ gitRef: gitRefFromArgv(argv), catalog });
  console.log(`Events ${summary.events}; with >= 1 entity ${summary.withEntity} (${(summary.coverage * 100).toFixed(1)} %); with a place ${summary.withPlace}; mentions ${summary.mentions}; ambiguous surfaces dropped ${summary.ambiguousSurfaces}; duplicate ids skipped ${summary.duplicateIds}`);
  if (argv.includes('--check')) {
    // What the write-time path (ingest-graph.ts) left behind vs this rebuild.
    const drift = driftOf(OUT_DIR, perTracker, catalog);
    console.log(drift.length ? `Trackers whose file differs from a full rebuild: ${drift.length} (${drift.slice(0, 20).join(', ')}${drift.length > 20 ? ', …' : ''})` : 'Event-entities files equal a full rebuild.');
    if (drift.length) process.exitCode = 1;
    return;
  }
  if (dryRun) return;
  const written = writeAll(OUT_DIR, perTracker, catalog, summary);
  console.log(`Wrote ${written} tracker files to ${path.relative(ROOT, OUT_DIR)}/`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
