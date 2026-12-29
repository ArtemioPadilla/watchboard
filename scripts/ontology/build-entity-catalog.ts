/**
 * build-entity-catalog.ts — the ON-04 seed catalog of entities with
 * Wikidata QIDs (plan docs/specs/2026-12-ontologia-trackers-eventos.md §6.2).
 *
 *   npx tsx scripts/ontology/build-entity-catalog.ts             states + actors (network for anything not cached)
 *   npx tsx scripts/ontology/build-entity-catalog.ts --offline   rebuild from ontology/entities/cache/ only
 *   ... --git origin/main                                        read the corpus from a git ref instead of trackers/
 *
 * States: one SPARQL query for every item with an ISO 3166-1 alpha-2 code
 * (P297) that is not dissolved; kept when it is a sovereign state, is in
 * src/lib/country-names.ts, or is in EXTRA_STATE_CODES. Labels, aliases and
 * demonyms (P1549) in en/es/fr/pt.
 *
 * Actors: the frequent proper nouns of event details across trackers
 * (lib/actor-candidates.ts), resolved with Wikidata entity search through
 * the query service (lib/wikidata.ts explains why not the action API) and
 * accepted by the fixed rules of lib/actor-resolve.ts. Every decision goes
 * to ontology/entities/audit/actors.json; ontology/entities/overrides.json
 * rejects or pins a term or a QID for good (O5: automatic, audited,
 * reversible). Raw Wikidata answers are cached in
 * ontology/entities/cache/wikidata.json so the catalog rebuilds offline.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENTITY_FILE, EntityFileSchema, catalogProblems, type Entity, type EntityKind } from '../../src/lib/ontology/schemas';
import { COUNTRY_NAMES } from '../../src/lib/country-names';
import { normalizeName } from '../../src/lib/gazetteer';
import { loadCorpus, gitRefFromArgv } from './lib/corpus';
import { countTerms, namesIn, type TermCount } from './lib/actor-candidates';
import { CLASS_ROOTS, MAX_CLASS_DEPTH, MIN_SITELINKS, type ClassDepths, kindOf, resolveTerm, type CachedItem, type ResolveChecks, type Resolution } from './lib/actor-resolve';
import type { CorpusEvent } from './lib/corpus';
import { brazilian } from '../../src/lib/pt-br';
import { LANGS, SPARQL_ENDPOINT, fetchLabels, lit, qidOf, sparql } from './lib/wikidata';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'ontology', 'entities');
const CACHE_PATH = path.join(DIR, 'cache', 'wikidata.json');
const OVERRIDES_PATH = path.join(DIR, 'overrides.json');
const AUDIT_PATH = path.join(DIR, 'audit', 'actors.json');
const SCRIPT = 'scripts/ontology/build-entity-catalog.ts';

/** Non-sovereign codes the trackers need besides country-names.ts. */
export const EXTRA_STATE_CODES = ['DK', 'NL', 'HK', 'MO', 'GL', 'EH'];
/** Kosovo has no ISO code in Wikidata (XK is user-assigned). */
export const EXTRA_STATE_ITEMS: Record<string, string> = { Q1246: 'XK' };

/** Candidate pool: terms in ≥ MIN_TRACKERS trackers and ≥ MIN_EVENTS events, the MAX_TERMS most frequent. */
export const MIN_TRACKERS = 2;
export const MIN_EVENTS = 12;
export const MAX_TERMS = 900;
export const SEARCH_LIMIT = 3;
/** Actors kept (persons, organisations, armed groups), most mentioned first. */
export const MAX_ACTORS = 260;
export const MAX_PLACES = 120;

export interface Cache {
  version: 1;
  fetchedAt: string;
  states?: { rows: { qid: string; iso2: string; sitelinks: number; sovereign: boolean; coords?: { lat: number; lon: number } }[] };
  stateDemonyms?: Record<string, Partial<Record<string, string[]>>>;
  search: Record<string, string[]>;
  items: Record<string, CachedItem>;
  classes: ClassDepths;
}

interface Overrides {
  version: 1;
  reject: { term?: string; id?: string; reason: string }[];
  pin: { term: string; id: string; reason: string }[];
  /** Names used in place of Wikidata's formal ones, by country. */
  labels?: { id: string; labels: Partial<Record<'en' | 'es' | 'fr' | 'pt', string>>; reason: string }[];
}

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}

function writeJson(file: string, value: unknown, compactArrays = false): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let text = JSON.stringify(value, null, 2);
  // Keep string arrays (aliases, p31) on one line: the catalog stays readable and diffs stay per entity.
  if (compactArrays) text = text.replace(/\[\n\s+("(?:[^"\\]|\\.)*"(?:,\n\s+"(?:[^"\\]|\\.)*")*)\n\s+\]/g, (_, inner: string) => `[${inner.replace(/,\n\s+/g, ', ')}]`);
  fs.writeFileSync(file, text + '\n');
}

const sortObj = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

// ── network steps (skipped when cached or --offline) ──

async function fetchStates(cache: Cache): Promise<void> {
  const rows = await sparql(`
    SELECT ?c ?iso ?sl ?coord (GROUP_CONCAT(DISTINCT ?i; separator=" ") AS ?insts) WHERE {
      ?c wdt:P297 ?iso . ?c wikibase:sitelinks ?sl .
      FILTER NOT EXISTS { ?c wdt:P576 ?end }
      OPTIONAL { ?c wdt:P31 ?i }
      OPTIONAL { ?c wdt:P625 ?coord }
    } GROUP BY ?c ?iso ?sl ?coord`);
  const extra = await sparql(`
    SELECT ?c ?sl ?coord WHERE { VALUES ?c { ${Object.keys(EXTRA_STATE_ITEMS).map((q) => `wd:${q}`).join(' ')} }
      ?c wikibase:sitelinks ?sl . OPTIONAL { ?c wdt:P625 ?coord } }`);
  const point = (wkt?: string) => {
    const m = wkt?.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
    return m ? { lat: Math.round(Number(m[2]) * 10) / 10, lon: Math.round(Number(m[1]) * 10) / 10 } : undefined;
  };
  const byQid = new Map<string, NonNullable<Cache['states']>['rows'][number]>();
  for (const r of rows) {
    const qid = qidOf(r.c.value);
    if (byQid.has(qid)) continue; // several coordinates: keep the first
    byQid.set(qid, { qid, iso2: r.iso.value, sitelinks: Number(r.sl.value), sovereign: / ?http:\/\/www\.wikidata\.org\/entity\/Q3624078( |$)/.test(` ${r.insts.value} `), coords: point(r.coord?.value) });
  }
  for (const r of extra) {
    const qid = qidOf(r.c.value);
    if (!byQid.has(qid)) byQid.set(qid, { qid, iso2: EXTRA_STATE_ITEMS[qid], sitelinks: Number(r.sl.value), sovereign: false, coords: point(r.coord?.value) });
  }
  cache.states = { rows: [...byQid.values()].sort((a, b) => a.iso2.localeCompare(b.iso2) || a.qid.localeCompare(b.qid)) };
}

async function fetchDemonyms(qids: string[], cache: Cache): Promise<void> {
  const out: Record<string, Partial<Record<string, string[]>>> = {};
  for (let i = 0; i < qids.length; i += 80) {
    const rows = await sparql(`
      SELECT ?c ?d WHERE { VALUES ?c { ${qids.slice(i, i + 80).map((q) => `wd:${q}`).join(' ')} }
        ?c wdt:P1549 ?d . FILTER(LANG(?d) IN ("en", "es", "fr", "pt")) }`);
    for (const r of rows) {
      const q = qidOf(r.c.value);
      const lang = r.d['xml:lang']!;
      const cur = (out[q] ??= {});
      cur[lang] = [...new Set([...(cur[lang] ?? []), r.d.value])].sort();
    }
  }
  cache.stateDemonyms = sortObj(out);
}

export async function search(terms: string[], cache: Cache, limit = SEARCH_LIMIT): Promise<void> {
  const todo = terms.filter((t) => !(t in cache.search));
  for (let i = 0; i < todo.length; i += 20) {
    const batch = todo.slice(i, i + 20);
    const rows = await sparql(`
      SELECT ?term ?item ?ordinal WHERE {
        VALUES ?term { ${batch.map(lit).join(' ')} }
        SERVICE wikibase:mwapi {
          bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
            mwapi:search ?term; mwapi:language "en"; mwapi:limit "${limit}" .
          ?item wikibase:apiOutputItem mwapi:item . ?ordinal wikibase:apiOrdinal true .
        }
      }`);
    for (const t of batch) cache.search[t] = [];
    for (const r of rows.sort((a, b) => Number(a.ordinal.value) - Number(b.ordinal.value))) {
      const list = cache.search[r.term.value];
      const q = qidOf(r.item.value);
      if (list && /^Q\d+$/.test(q) && !list.includes(q)) list.push(q);
    }
    process.stdout.write(`  searched ${Math.min(i + 20, todo.length)}/${todo.length}\r`);
  }
  if (todo.length) console.log();
}

export async function fetchItems(qids: string[], cache: Cache): Promise<void> {
  const todo = qids.filter((q) => !(q in cache.items) || cache.items[q].isClass === undefined);
  for (let i = 0; i < todo.length; i += 100) {
    const batch = todo.slice(i, i + 100);
    const rows = await sparql(`
      SELECT ?item ?sl (GROUP_CONCAT(DISTINCT ?i; separator=" ") AS ?insts) (GROUP_CONCAT(DISTINCT ?c; separator=" ") AS ?ctry) (SAMPLE(?coord) AS ?pt) (SAMPLE(?sup) AS ?super) WHERE {
        VALUES ?item { ${batch.map((q) => `wd:${q}`).join(' ')} }
        ?item wikibase:sitelinks ?sl .
        OPTIONAL { ?item wdt:P279 ?sup }
        OPTIONAL { ?item wdt:P31 ?i }
        OPTIONAL { { ?item wdt:P27 ?c } UNION { ?item wdt:P17 ?c } }
        OPTIONAL { ?item wdt:P625 ?coord }
      } GROUP BY ?item ?sl`);
    for (const q of batch) cache.items[q] = { ...cache.items[q], p31: [], sitelinks: 0, isClass: false };
    for (const r of rows) {
      const q = qidOf(r.item.value);
      const ids = (s?: string) => (s ? s.split(' ').filter(Boolean).map(qidOf).filter((x) => /^Q\d+$/.test(x)).sort() : []);
      const m = r.pt?.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
      cache.items[q] = {
        ...cache.items[q],
        p31: ids(r.insts?.value),
        sitelinks: Number(r.sl.value),
        isClass: !!r.super?.value,
        ...(ids(r.ctry?.value).length ? { countries: ids(r.ctry?.value) } : {}),
        ...(m ? { coords: { lat: Math.round(Number(m[2]) * 100) / 100, lon: Math.round(Number(m[1]) * 100) / 100 } } : {}),
      };
    }
  }
}

export async function fetchClasses(classQids: string[], cache: Cache): Promise<void> {
  const todo = classQids.filter((c) => !(c in cache.classes));
  const roots = CLASS_ROOTS.map((r) => `wd:${r.qid}`).join(' ');
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40);
    for (const c of batch) cache.classes[c] = {};
    for (let depth = 0; depth <= MAX_CLASS_DEPTH; depth++) {
      const chain = depth === 0 ? 'FILTER(?c = ?root)' : `?c ${Array.from({ length: depth }, () => 'wdt:P279').join('/')} ?root .`;
      const rows = await sparql(`SELECT DISTINCT ?c ?root WHERE { VALUES ?c { ${batch.map((q) => `wd:${q}`).join(' ')} } VALUES ?root { ${roots} } ${chain} }`);
      for (const r of rows) {
        const m = cache.classes[qidOf(r.c.value)];
        const root = qidOf(r.root.value);
        if (m && m[root] === undefined) m[root] = depth;
      }
    }
    for (const c of batch) cache.classes[c] = sortObj(cache.classes[c]);
    process.stdout.write(`  classes ${Math.min(i + 40, todo.length)}/${todo.length}\r`);
  }
  if (todo.length) console.log();
}

export async function fetchItemLabels(qids: string[], cache: Cache): Promise<void> {
  const todo = qids.filter((q) => cache.items[q] && !Object.keys(cache.items[q].labels ?? {}).length);
  const got = await fetchLabels(todo);
  for (const q of todo) {
    const l = got.get(q);
    cache.items[q].labels = l?.labels ?? {};
    if (l && Object.keys(l.aliases).length) cache.items[q].aliases = l.aliases;
    if (l?.description) cache.items[q].description = l.description;
    if (l?.descriptionEs) cache.items[q].descriptionEs = l.descriptionEs;
  }
}

// ── catalog assembly (pure over the cache) ──

export function dedupeAliases(labels: Partial<Record<string, string>>, aliases: Partial<Record<string, string[]>> | undefined): Entity['aliases'] {
  const out: Record<string, string[]> = {};
  const seen = new Set(Object.values(labels).filter(Boolean).map((l) => normalizeName(l!)));
  for (const lang of LANGS) {
    const list = (aliases?.[lang] ?? []).filter((a) => {
      const n = normalizeName(a);
      if (!n || seen.has(n)) return false;
      seen.add(n);
      return true;
    });
    if (list.length) out[lang] = list;
  }
  return out;
}

export function labelsOf(raw: Partial<Record<string, string>> | undefined, fallback: string): Entity['labels'] {
  const out: Record<string, string> = { en: raw?.en ?? raw?.es ?? raw?.fr ?? raw?.pt ?? fallback };
  for (const l of ['es', 'fr', 'pt'] as const) if (raw?.[l]) out[l] = l === 'pt' ? brazilian(raw[l]!) : raw[l]!;
  return out as Entity['labels'];
}

/** A country by the name people use where Wikidata has the formal one, which stays as an alias (overrides.json `labels`). */
export function withLabels(item: { labels?: Partial<Record<string, string>>; aliases?: Partial<Record<string, string[]>> } | undefined, wanted: Partial<Record<string, string>> = {}) {
  const labels = { ...item?.labels } as Record<string, string>;
  const aliases = { ...item?.aliases } as Record<string, string[]>;
  for (const [l, name] of Object.entries(wanted)) {
    if (!name || labels[l] === name) continue;
    if (labels[l]) aliases[l] = [...(aliases[l] ?? []), labels[l]].sort();
    labels[l] = name;
  }
  return { labels, aliases };
}

export function buildStates(cache: Cache, labels: Map<string, { labels: Record<string, string>; aliases: Record<string, string[]>; description?: string; descriptionEs?: string }>): Entity[] {
  const rows = cache.states?.rows ?? [];
  const wanted = new Set([...rows.filter((r) => r.sovereign).map((r) => r.iso2), ...Object.keys(COUNTRY_NAMES), ...EXTRA_STATE_CODES, ...Object.values(EXTRA_STATE_ITEMS)]);
  const best = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (!wanted.has(r.iso2)) continue;
    const cur = best.get(r.iso2);
    // Several items per code (Netherlands / Kingdom of the Netherlands): the most linked is the one people mean.
    if (!cur || r.sitelinks > cur.sitelinks) best.set(r.iso2, r);
  }
  return [...best.values()]
    .map((r): Entity => {
      const l = labels.get(r.qid);
      const lab = labelsOf(l?.labels, COUNTRY_NAMES[r.iso2] ?? r.iso2);
      const dem = cache.stateDemonyms?.[r.qid];
      return {
        id: r.qid,
        kind: 'state',
        labels: lab,
        aliases: dedupeAliases(lab, l?.aliases),
        ...(dem && Object.keys(dem).length ? { demonyms: sortObj(dem) as Entity['demonyms'] } : {}),
        ...(l?.description ? { description: l.description } : {}),
        ...(l?.descriptionEs ? { descriptionEs: l.descriptionEs } : {}),
        iso2: r.iso2,
        ...(r.coords ? { coords: r.coords } : {}),
        sitelinks: r.sitelinks,
      };
    })
    .sort((a, b) => a.iso2!.localeCompare(b.iso2!));
}

export interface ActorAudit {
  version: 1;
  generatedAt: string;
  rules: Record<string, unknown>;
  decisions: (Resolution & { events: number; trackers: number; outcome: 'accepted' | 'merged' | 'rejected' | 'over-limit' | 'override-rejected' })[];
}

export function buildActors(
  candidates: TermCount[],
  cache: Cache,
  overrides: Overrides,
  stateIds: Set<string>,
  checks: ResolveChecks,
): { entities: Entity[]; audit: ActorAudit['decisions'] } {
  const rejectTerms = new Set(overrides.reject.filter((r) => r.term).map((r) => r.term!));
  const rejectIds = new Set(overrides.reject.filter((r) => r.id).map((r) => r.id!));
  const pins = new Map(overrides.pin.map((p) => [p.term, p.id]));
  const audit: ActorAudit['decisions'] = [];
  const byQid = new Map<string, { kind: EntityKind; best: TermCount }>();
  for (const c of candidates) {
    if (rejectTerms.has(c.term)) { audit.push({ term: c.term, qid: null, kind: null, reason: 'term rejected in overrides.json', events: c.events, trackers: c.trackers, outcome: 'override-rejected' }); continue; }
    const r = resolveTerm(c.term, cache.search[c.term] ?? [], cache.items, cache.classes, checks, pins.get(c.term));
    if (r.qid && (rejectIds.has(r.qid) || stateIds.has(r.qid))) {
      audit.push({ ...r, reason: stateIds.has(r.qid) ? `${r.qid} is already a state` : `${r.qid} rejected in overrides.json`, events: c.events, trackers: c.trackers, outcome: 'override-rejected' });
      continue;
    }
    if (!r.qid || !r.kind) { audit.push({ ...r, events: c.events, trackers: c.trackers, outcome: 'rejected' }); continue; }
    const cur = byQid.get(r.qid);
    if (cur) { audit.push({ ...r, events: c.events, trackers: c.trackers, outcome: 'merged' }); continue; }
    byQid.set(r.qid, { kind: r.kind, best: c });
    audit.push({ ...r, events: c.events, trackers: c.trackers, outcome: 'accepted' });
  }
  // Rank by the strongest term's evidence and cap each group.
  const ranked = [...byQid].sort(([qa, a], [qb, b]) => b.best.events - a.best.events || b.best.trackers - a.best.trackers || qa.localeCompare(qb));
  const keep = new Set<string>();
  let actors = 0;
  let places = 0;
  for (const [q, v] of ranked) {
    if (v.kind === 'place' ? places++ < MAX_PLACES : actors++ < MAX_ACTORS) keep.add(q);
  }
  for (const d of audit) if (d.outcome === 'accepted' && d.qid && !keep.has(d.qid)) d.outcome = 'over-limit';
  const entities = ranked
    .filter(([q]) => keep.has(q))
    .map(([q, v]): Entity => {
      const item = cache.items[q];
      const lab = labelsOf(item.labels, v.best.term);
      return {
        id: q,
        kind: v.kind,
        labels: lab,
        aliases: dedupeAliases(lab, item.aliases),
        ...(item.description ? { description: item.description } : {}),
        ...(item.descriptionEs ? { descriptionEs: item.descriptionEs } : {}),
        ...(item.p31.length ? { instanceOf: item.p31 } : {}),
        ...(item.countries?.length ? { countries: item.countries } : {}),
        ...(item.coords && v.kind === 'place' ? { coords: item.coords } : {}),
        sitelinks: item.sitelinks,
        corpus: { term: v.best.term, events: v.best.events, trackers: v.best.trackers },
      };
    });
  return { entities, audit };
}

// ── corpus checks ──

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Names worth searching for a state: case kept, short lowercase ones ("ir") dropped. */
export function stateSearchNames(e: Entity): string[] {
  const all = [...Object.values(e.labels), ...Object.values(e.aliases).flat(), ...Object.values(e.demonyms ?? {}).flat()].filter((x): x is string => !!x);
  const out = new Set<string>();
  for (const n of all) {
    const f = fold(n).trim();
    if (f.length < 3 && !/^[A-Z]{2}$/.test(f)) continue;
    out.add(f);
    if (/^\p{Ll}/u.test(f)) out.add(f[0].toUpperCase() + f.slice(1));
  }
  return [...out].sort((a, b) => b.length - a.length);
}

export function corpusChecks(events: CorpusEvent[], terms: string[], states: Entity[], stripLeading: (w: string) => boolean): ResolveChecks {
  const texts = events.map((e) => fold(`${e.title}\n${e.detail}`));
  const all = texts.join('\n');
  const termSet = new Set(terms);
  const termEvents = new Map<string, number[]>();
  events.forEach((e, i) => {
    for (const t of new Set(namesIn(e.detail, stripLeading))) {
      if (!termSet.has(t)) continue;
      let l = termEvents.get(t);
      if (!l) termEvents.set(t, (l = []));
      l.push(i);
    }
  });
  const byId = new Map(states.map((s) => [s.id, s]));
  const mentions = new Map<string, Uint8Array>();
  const mentionsOf = (qid: string): Uint8Array | null => {
    if (mentions.has(qid)) return mentions.get(qid)!;
    const st = byId.get(qid);
    if (!st) return null;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${stateSearchNames(st).map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'u');
    const bits = new Uint8Array(texts.length);
    texts.forEach((t, i) => { if (re.test(t)) bits[i] = 1; });
    mentions.set(qid, bits);
    return bits;
  };
  const boundary = (c: string | undefined) => !c || !/[\p{L}\p{N}]/u.test(c);
  return {
    countryShare(term, qids) {
      const idx = termEvents.get(term);
      const sets = qids.map(mentionsOf).filter((b): b is Uint8Array => !!b);
      if (!idx?.length || !sets.length) return null;
      const any = (i: number) => sets.some((b) => b[i] === 1);
      let base = 0;
      for (let i = 0; i < texts.length; i++) if (any(i)) base++;
      return { share: idx.filter(any).length / idx.length, base: base / texts.length };
    },
    occursInCorpus(names) {
      for (const raw of names) {
        const n = fold(raw).trim();
        if (!n) continue;
        let i = all.indexOf(n);
        while (i !== -1) {
          if (boundary(all[i - 1]) && boundary(all[i + n.length])) return true;
          i = all.indexOf(n, i + 1);
        }
      }
      return false;
    },
  };
}

// ── main ──

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const offline = argv.includes('--offline');
  const cache = readJson<Cache>(CACHE_PATH, { version: 1, fetchedAt: new Date().toISOString(), search: {}, items: {}, classes: {} });
  const overrides = readJson<Overrides>(OVERRIDES_PATH, { version: 1, reject: [], pin: [] });
  const net = async (what: string, fn: () => Promise<void>) => {
    if (offline) return;
    console.log(`Wikidata: ${what}`);
    await fn();
    cache.fetchedAt = new Date().toISOString();
  };

  // States
  if (!cache.states) await net('states with an ISO code', () => fetchStates(cache));
  if (!cache.states) throw new Error('no cached states and --offline');
  const stateQids = cache.states.rows.map((r) => r.qid);
  const stateItems = Object.fromEntries(stateQids.map((q) => [q, cache.items[q]]).filter(([, v]) => v)) as Record<string, CachedItem>;
  if (stateQids.some((q) => !stateItems[q]?.labels)) {
    await net('state labels', async () => {
      for (const q of stateQids) cache.items[q] ??= { p31: [], sitelinks: 0 };
      await fetchItemLabels(stateQids, cache);
    });
  }
  if (!cache.stateDemonyms) await net('state demonyms', () => fetchDemonyms(stateQids, cache));
  const stateLabels = new Map(stateQids.map((q) => [q, { ...withLabels(cache.items[q], overrides.labels?.find((l) => l.id === q)?.labels), description: cache.items[q]?.description, descriptionEs: cache.items[q]?.descriptionEs }]));
  const states = buildStates(cache, stateLabels);
  const stateIds = new Set(states.map((s) => s.id));

  // Actor candidates: names that are not a state's label, alias or demonym.
  const stateNames = new Set<string>();
  for (const s of states) {
    for (const v of [...Object.values(s.labels), ...Object.values(s.aliases).flat(), ...Object.values(s.demonyms ?? {}).flat()]) if (v) stateNames.add(normalizeName(v));
  }
  const corpus = loadCorpus({ root: ROOT, gitRef: gitRefFromArgv(argv) });
  console.log(`Corpus: ${corpus.events.length} events in ${corpus.trackers.size} trackers`);
  const isStateWord = (w: string) => stateNames.has(normalizeName(w));
  const candidates = countTerms(corpus.events, isStateWord)
    .filter((t) => t.trackers >= MIN_TRACKERS && t.events >= MIN_EVENTS && !stateNames.has(normalizeName(t.term)) && /\p{L}{3}/u.test(t.term))
    .slice(0, MAX_TERMS);
  console.log(`Candidate terms: ${candidates.length}`);
  const terms = candidates.map((c) => c.term);
  await net('entity search', () => search(terms, cache));
  const found = [...new Set(terms.flatMap((t) => cache.search[t] ?? []).concat(overrides.pin.map((p) => p.id)))];
  await net('items', () => fetchItems(found, cache));
  await net('classes', () => fetchClasses([...new Set(found.flatMap((q) => cache.items[q]?.p31 ?? []))], cache));
  const gated = found.filter((q) => {
    const item = cache.items[q];
    const k = item && kindOf(item, cache.classes);
    return k && k !== 'skip' && item.sitelinks >= (MIN_SITELINKS[k] ?? 10);
  });
  await net('labels', () => fetchItemLabels(gated, cache));

  const checks = corpusChecks(corpus.events, terms, states, isStateWord);
  const { entities: actors, audit } = buildActors(candidates, cache, overrides, stateIds, checks);
  const fetchedAt = cache.fetchedAt;
  const byKind = new Map<EntityKind, Entity[]>([['state', states]]);
  for (const e of actors) byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e]);
  const selection: Record<string, string> = {
    state: `Every non-dissolved Wikidata item with an ISO 3166-1 alpha-2 code (P297) that is a sovereign state (P31 Q3624078), is in src/lib/country-names.ts, or is one of ${[...EXTRA_STATE_CODES, ...Object.values(EXTRA_STATE_ITEMS)].join(', ')}; one item per code (most sitelinks). Labels, aliases and demonyms (P1549) in en/es/fr/pt.`,
    actor: `Capitalised name runs in event details (lib/actor-candidates.ts) found in >= ${MIN_TRACKERS} trackers and >= ${MIN_EVENTS} events, the ${MAX_TERMS} most frequent; each resolved with Wikidata EntitySearch (top ${SEARCH_LIMIT}) and accepted by lib/actor-resolve.ts (class = the nearest of the CLASS_ROOTS within ${MAX_CLASS_DEPTH} P279 steps of a P31 value, not a class itself, minimum sitelinks ${JSON.stringify(MIN_SITELINKS)}, term equal to a label, an exact-case acronym or initials, or a surname; its Wikidata countries mentioned in the term's events); at most ${MAX_ACTORS} actors and ${MAX_PLACES} places, most mentioned first. Decisions in ontology/entities/audit/actors.json.`,
  };
  const files = [];
  for (const kind of ['state', 'person', 'organization', 'armed_group', 'place'] as EntityKind[]) {
    const entities = (byKind.get(kind) ?? []).sort((a, b) => (kind === 'state' ? 0 : a.labels.en.localeCompare(b.labels.en) || a.id.localeCompare(b.id)));
    const file = {
      version: 1 as const,
      kind,
      provenance: { method: 'wikidata-sparql' as const, source: SPARQL_ENDPOINT, selection: kind === 'state' ? selection.state : selection.actor, fetchedAt, script: SCRIPT },
      entities,
    };
    EntityFileSchema.parse(file);
    files.push(file);
    writeJson(path.join(DIR, ENTITY_FILE[kind]), file, true);
  }
  const problems = catalogProblems(files);
  if (problems.length) {
    console.error(`::error::catalog invalid:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  }
  writeJson(AUDIT_PATH, {
    version: 1,
    generatedAt: fetchedAt,
    rules: { MIN_TRACKERS, MIN_EVENTS, MAX_TERMS, SEARCH_LIMIT, MAX_ACTORS, MAX_PLACES, MIN_SITELINKS, classRoots: CLASS_ROOTS.map((r) => `${r.qid} ${r.label} → ${r.kind}`) },
    decisions: audit,
  } satisfies ActorAudit);
  if (!offline) {
    cache.search = sortObj(cache.search);
    cache.items = sortObj(cache.items);
    cache.classes = sortObj(cache.classes);
    writeJson(CACHE_PATH, cache, true);
  }
  const count = (o: string) => audit.filter((d) => d.outcome === o).length;
  console.log(`States ${states.length}; actors ${actors.filter((a) => a.kind !== 'place').length}; places ${actors.filter((a) => a.kind === 'place').length}; total with QID ${files.reduce((n, f) => n + f.entities.length, 0)}`);
  console.log(`Terms: accepted ${count('accepted')}, merged ${count('merged')}, rejected ${count('rejected')}, over limit ${count('over-limit')}, override-rejected ${count('override-rejected')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
