#!/usr/bin/env tsx
/**
 * discover-entities.ts — the daily candidate queue: names the extractor
 * meets but cannot resolve go to ontology/candidates/{YYYY-MM}.json, and
 * the ones that clear the bar are looked up in Wikidata and added to the
 * graph when the match is confident (owner decision O5: automatic, audited,
 * reversible).
 *
 *   npx tsx scripts/ontology/discover-entities.ts                 queue, look up, add, re-extract
 *   npx tsx scripts/ontology/discover-entities.ts --dry-run       print what it would add; write nothing
 *   options: --offline (cache only), --max-lookups <n> (default 100), --months <n> (default 2), --now <ISO>
 *
 * Steps:
 *  1. Candidates (lib/candidates.ts) from the events of the last `--months`
 *     calendar months, written per month with counts, trackers, event ids
 *     and sources.
 *  2. A term is looked up when it appears in >= 3 events across the window,
 *     or in the title of an event citing a tier 1–2 source. Lookups go to
 *     Wikidata's public query service (EntitySearch runs wbsearchentities on
 *     Wikidata's side; the action API answers 429 to shared runner
 *     addresses), keyless, one request at a time >= 1.5 s apart
 *     (lib/wikidata.ts), at most `--max-lookups` new terms a run. Answers are
 *     cached in ontology/candidates/cache.json (the catalog's own cache is
 *     read too), so a term is fetched once.
 *  3. The match is lib/actor-resolve.ts `resolveTerm`, the rule the catalog
 *     was built with: a person, organisation, armed group or place (states
 *     come from the ISO query; diseases, events and media are not entities),
 *     an individual and not a class, above the sitelink bar of its kind,
 *     named by the term (label, alias, exact-case acronym or surname), and
 *     whose Wikidata countries the term's events talk about — plus the rank,
 *     excluded-class and ambiguity checks of lib/candidates.ts
 *     `resolveForDiscovery`, which a name seen in three events needs and a
 *     name seen in twelve did not.
 *  4. An accepted match not in the catalog is added to
 *     ontology/entities/discovered.json, without any label or alias another
 *     entity already answers to (no new ambiguous name), and logged in
 *     ontology/candidates/audit.json. overrides.json `reject` (term or id)
 *     still wins. To undo one: delete it from discovered.json and add a
 *     `reject` for its term.
 *  5. When something was added, the full extraction (extract-entities.ts)
 *     runs so past events gain the entity.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildGazetteer, geoparse, normalizeName } from '../../src/lib/gazetteer';
import { DiscoveredEntityFileSchema, type DiscoveredEntity, type Entity } from '../../src/lib/ontology/schemas';
import { gazetteerInputsOf, loadCorpus } from './lib/corpus';
import { MAJOR_OUTLETS } from '../../src/lib/source-tiers';
import { lowercaseDominant } from './lib/entity-extract';
import { kindOf, MIN_SITELINKS, type CachedItem, type ClassDepths } from './lib/actor-resolve';
import { loadStatementIndex } from '../../src/lib/ontology/statements-node';
import { collectCandidates, eligible, resolveForDiscovery, knownSurfaces, containsTerm, serialiseCandidates, surfaceIndex, windowTotals, withoutAmbiguousNames, type Candidate } from './lib/candidates';
import { corpusChecks, dedupeAliases, fetchClasses, fetchItemLabels, fetchItems, labelsOf, search, type Cache } from './build-entity-catalog';
import { loadCatalog, placeIds, run as extractRun, writeAll } from './extract-entities';

export const DEFAULT_MAX_LOOKUPS = 100;
export const METHOD =
  'Names in event details (lib/actor-candidates.ts namesIn) and gazetteer places in titles that no catalog entity answers to, per month of the event. ' +
  'Looked up when seen in >= 3 events over the window or in the title of an event citing a tier 1-2 source; resolved with Wikidata EntitySearch and lib/actor-resolve.ts resolveTerm ' +
  `(person, organisation, armed group or place; minimum sitelinks ${JSON.stringify(MIN_SITELINKS)}; its countries talked about in the term's events). ` +
  'status: added (in ontology/entities/discovered.json), known-entity (the match is already in the catalog), rejected (reason), override-rejected, pending (not looked up yet), below-threshold.';

interface Paths {
  root: string;
  entities: string;
  candidates: string;
  discovered: string;
  audit: string;
  cache: string;
  catalogCache: string;
}

const pathsOf = (root: string): Paths => ({
  root,
  entities: path.join(root, 'ontology', 'entities'),
  candidates: path.join(root, 'ontology', 'candidates'),
  discovered: path.join(root, 'ontology', 'entities', 'discovered.json'),
  audit: path.join(root, 'ontology', 'candidates', 'audit.json'),
  cache: path.join(root, 'ontology', 'candidates', 'cache.json'),
  catalogCache: path.join(root, 'ontology', 'entities', 'cache', 'wikidata.json'),
});

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}

const emptyCache = (): Cache => ({ version: 1, fetchedAt: new Date(0).toISOString(), search: {}, items: {}, classes: {} });

/** Search results kept per term: the catalog's 3 missed Sana'a (4th, behind an architecture firm). */
export const SEARCH_LIMIT = 7;

/**
 * Read view over the catalog's cache and this queue's own (own entries
 * win). Searches are the queue's own (deeper than the catalog's); item
 * facts and class depths are shared.
 */
export function cacheView(catalog: Cache, own: Cache): Cache {
  return {
    ...own,
    search: { ...own.search },
    items: { ...catalog.items, ...own.items },
    classes: { ...catalog.classes, ...own.classes },
  };
}

export interface AuditFile {
  version: 1;
  method: string;
  additions: { addedOn: string; term: string; qid: string; kind: string; label: string; events: number; trackers: number; reason: string; eventIds: string[] }[];
}

export interface Decision {
  term: string;
  status: 'added' | 'known-entity' | 'rejected' | 'override-rejected' | 'pending' | 'below-threshold';
  qid?: string;
  kind?: string;
  reason?: string;
}

/** Turn a resolved Wikidata item into a catalog entity (the catalog builder's own shape). */
export function entityFrom(qid: string, kind: Entity['kind'], item: CachedItem, term: string, ev: { events: number; trackers: number }): Entity {
  const lab = labelsOf(item.labels, term);
  return {
    id: qid,
    kind,
    labels: lab,
    aliases: dedupeAliases(lab, item.aliases),
    ...(item.description ? { description: item.description } : {}),
    ...(item.descriptionEs ? { descriptionEs: item.descriptionEs } : {}),
    ...(item.p31.length ? { instanceOf: item.p31 } : {}),
    ...(item.countries?.length ? { countries: item.countries } : {}),
    ...(item.coords && kind === 'place' ? { coords: item.coords } : {}),
    sitelinks: item.sitelinks,
    corpus: { term, events: ev.events, trackers: ev.trackers },
  };
}

/**
 * People a dated statement puts in an office by name only, because the catalog
 * did not hold them when it was written (Andy Burnham, Pedro Alliana). They
 * are looked up first and whatever their event count: a prime minister named
 * in one event matters more than a commentator quoted in three.
 */
export function unidentifiedHolders(root: string): string[] {
  const idx = loadStatementIndex(root, { fresh: true });
  const out = new Set<string>();
  for (const sp of idx.reduced.values()) {
    for (const p of sp.periods) if (p.value.type === 'item' && !p.value.id && !idx.person(p.value.label)) out.add(p.value.label);
  }
  return [...out].sort();
}

export interface DiscoverResult {
  candidates: (Candidate & Decision)[];
  added: DiscoveredEntity[];
  lookedUp: string[];
}

export async function discover(opts: { root: string; now: Date; months?: number; maxLookups?: number; offline?: boolean; dryRun?: boolean; log?: (s: string) => void }): Promise<DiscoverResult> {
  const log = opts.log ?? console.log;
  const P = pathsOf(opts.root);
  const catalog = loadCatalog(P.entities);
  const overrides = readJson<{ reject?: { term?: string; id?: string }[] }>(path.join(P.entities, 'overrides.json'), {});
  const rejectTerms = new Set((overrides.reject ?? []).filter((r) => r.term).map((r) => r.term!));
  const rejectIds = new Set((overrides.reject ?? []).filter((r) => r.id).map((r) => r.id!));
  const corpus = loadCorpus({ root: opts.root });
  const states = catalog.entities.filter((e) => e.kind === 'state');
  const stateNames = new Set(states.flatMap((s) => [...Object.values(s.labels), ...Object.values(s.aliases).flat(), ...Object.values(s.demonyms ?? {}).flat()]).filter((x): x is string => !!x).map(normalizeName));
  const isStateWord = (w: string) => stateNames.has(normalizeName(w));

  // 1. Candidates of the window.
  const months = Math.max(1, opts.months ?? 2);
  const start = new Date(Date.UTC(opts.now.getUTCFullYear(), opts.now.getUTCMonth() - (months - 1), 1)).toISOString().slice(0, 10);
  const today = opts.now.toISOString().slice(0, 10);
  const windowEvents = corpus.events.filter((e) => e.date && e.date >= start && e.date <= today);
  const known = knownSurfaces(catalog.entities, catalog.terms);
  const gz = buildGazetteer(gazetteerInputsOf(corpus), new Date(0));
  const places = placeIds(catalog.entities);
  // Outlets are attributions, not actors: the names sources are cited under
  // (tier 1 sources are official bodies, which are actors, and stay).
  const outlets = new Set<string>(MAJOR_OUTLETS.flatMap((o) => [o.name, ...o.aliases]).map(normalizeName));
  for (const e of corpus.events) for (const src of e.sources) if (typeof src.name === 'string' && src.tier !== 1) outlets.add(normalizeName(src.name));
  const cands = collectCandidates(windowEvents, {
    known,
    commonWords: lowercaseDominant(corpus.events.map((e) => e.detail)),
    rejectTerms,
    outlets,
    stripLeading: isStateWord,
    titlePlace: (ev) => {
      const g = geoparse(ev.title, ev.tracker, gz);
      if (!g || g.kind !== 'point' || places.has(normalizeName(g.place))) return null;
      return g.place;
    },
  });
  const totals = windowTotals(cands);
  const holders = new Map(unidentifiedHolders(opts.root).map((name) => [name, corpus.events.filter((e) => containsTerm(`${e.title}\n${e.detail}`, name))]));
  for (const [name, events] of holders) {
    if (!totals.has(name)) totals.set(name, { events: events.length, trackers: new Set(events.map((e) => e.tracker)), tier12Title: false });
  }

  // 2. Lookups for the eligible terms, office holders and then most seen first, within the budget.
  const own = readJson<Cache>(P.cache, emptyCache());
  const catalogCache = readJson<Cache>(P.catalogCache, emptyCache());
  let view = cacheView(catalogCache, own);
  const wanted = [...totals].filter(([t, v]) => (eligible(v) || holders.has(t)) && !rejectTerms.has(t)).sort((a, b) => Number(holders.has(b[0])) - Number(holders.has(a[0])) || b[1].events - a[1].events || a[0].localeCompare(b[0])).map(([t]) => t);
  const toFetch = wanted.filter((t) => !(t in view.search)).slice(0, opts.offline ? 0 : opts.maxLookups ?? DEFAULT_MAX_LOOKUPS);
  if (toFetch.length) {
    log(`Wikidata: searching ${toFetch.length} new terms`);
    await search(toFetch, own, SEARCH_LIMIT);
    view = cacheView(catalogCache, own);
    const found = [...new Set(toFetch.flatMap((t) => view.search[t] ?? []))].filter((q) => !(q in view.items) || view.items[q].isClass === undefined);
    if (found.length) await fetchItems(found, own);
    view = cacheView(catalogCache, own);
    const classes = [...new Set(found.flatMap((q) => view.items[q]?.p31 ?? []))].filter((c) => !(c in view.classes));
    if (classes.length) await fetchClasses(classes, own);
    view = cacheView(catalogCache, own);
    const needLabels = found.filter((q) => {
      const it = view.items[q];
      const k = it && kindOf(it, view.classes);
      return it && k && k !== 'skip' && it.sitelinks >= (MIN_SITELINKS[k] ?? 10) && !Object.keys(it.labels ?? {}).length;
    });
    // fetchItemLabels writes into the cache it is given: the item must be there.
    for (const q of needLabels) own.items[q] ??= { ...view.items[q] };
    if (needLabels.length) await fetchItemLabels(needLabels, own);
    view = cacheView(catalogCache, own);
    own.fetchedAt = opts.now.toISOString();
  }

  // 3. Decide.
  const checks = corpusChecks(corpus.events, wanted, states, isStateWord);
  const catalogIds = new Set(catalog.entities.map((e) => e.id));
  const discoveredFile = readJson<{ version: 1; method: string; entities: DiscoveredEntity[] }>(P.discovered, { version: 1, method: METHOD, entities: [] });
  const discoveredByTerm = new Map(discoveredFile.entities.map((e) => [e.corpus.term, e]));
  const surfaces = surfaceIndex(catalog.entities);
  const added: DiscoveredEntity[] = [];
  const decisions = new Map<string, Decision>();
  for (const term of [...totals.keys()]) {
    const tot = totals.get(term)!;
    if (discoveredByTerm.has(term)) { decisions.set(term, { term, status: 'added', qid: discoveredByTerm.get(term)!.id, kind: discoveredByTerm.get(term)!.kind }); continue; }
    if (!eligible(tot) && !holders.has(term)) { decisions.set(term, { term, status: 'below-threshold' }); continue; }
    if (!(term in view.search)) { decisions.set(term, { term, status: 'pending', reason: opts.offline ? 'offline: not in the cache' : 'lookup budget of this run used up' }); continue; }
    const r = resolveForDiscovery(term, view.search[term] ?? [], view.items as Record<string, CachedItem>, view.classes as ClassDepths, checks, (names) => names.some((n) => outlets.has(normalizeName(n))));
    if (holders.has(term) && r.kind && r.kind !== 'person') { decisions.set(term, { term, status: 'rejected', qid: r.qid ?? undefined, kind: r.kind, reason: 'the name of an office holder matched something that is not a person' }); continue; }
    if (!r.qid || !r.kind) { decisions.set(term, { term, status: 'rejected', reason: r.reason }); continue; }
    if (rejectIds.has(r.qid)) { decisions.set(term, { term, status: 'override-rejected', qid: r.qid, reason: `${r.qid} rejected in overrides.json` }); continue; }
    if (catalogIds.has(r.qid)) { decisions.set(term, { term, status: 'known-entity', qid: r.qid, kind: r.kind, reason: 'the match is already in the catalog; the term is a name it does not list' }); continue; }
    const base = entityFrom(r.qid, r.kind, view.items[r.qid] as CachedItem, term, { events: tot.events, trackers: tot.trackers.size });
    const safe = withoutAmbiguousNames(base, surfaces);
    if (!safe) { decisions.set(term, { term, status: 'rejected', qid: r.qid, kind: r.kind, reason: `its English label "${base.labels.en}" already names another entity` }); continue; }
    const entity: DiscoveredEntity = { ...safe, addedOn: today, corpus: { term, events: tot.events, trackers: tot.trackers.size } };
    added.push(entity);
    catalogIds.add(r.qid);
    for (const [k, ids] of surfaceIndex([entity])) surfaces.set(k, new Set([...(surfaces.get(k) ?? []), ...ids]));
    decisions.set(term, { term, status: 'added', qid: r.qid, kind: r.kind, reason: r.reason });
  }
  const rows = cands.map((c) => ({ ...c, ...decisions.get(c.term)! }));

  if (opts.dryRun) return { candidates: rows, added, lookedUp: toFetch };

  // 4. Write: candidates per month, discovered entities, audit, cache.
  fs.mkdirSync(P.candidates, { recursive: true });
  const byMonth = new Map<string, typeof rows>();
  for (const r of rows) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
  for (const [month, list] of byMonth) fs.writeFileSync(path.join(P.candidates, `${month}.json`), serialiseCandidates(month, METHOD, list));
  if (added.length) {
    const next = { version: 1 as const, method: METHOD, entities: [...discoveredFile.entities, ...added].sort((a, b) => a.labels.en.localeCompare(b.labels.en) || a.id.localeCompare(b.id)) };
    DiscoveredEntityFileSchema.parse(next);
    fs.writeFileSync(P.discovered, `{\n  "version": 1,\n  "method": ${JSON.stringify(METHOD)},\n  "entities": [\n${next.entities.map((e) => `    ${JSON.stringify(e)}`).join(',\n')}\n  ]\n}\n`);
    const audit = readJson<AuditFile>(P.audit, { version: 1, method: METHOD, additions: [] });
    const evidence = (term: string) => (rows.some((r) => r.term === term) ? rows.filter((r) => r.term === term).flatMap((r) => r.eventIds) : (holders.get(term) ?? []).map((e) => `${e.tracker}/${e.id}`)).slice(0, 10);
    for (const e of added) {
      audit.additions.push({ addedOn: today, term: e.corpus.term, qid: e.id, kind: e.kind, label: e.labels.en, events: e.corpus.events, trackers: e.corpus.trackers, reason: decisions.get(e.corpus.term)?.reason ?? '', eventIds: evidence(e.corpus.term) });
    }
    audit.method = METHOD;
    fs.writeFileSync(P.audit, `{\n  "version": 1,\n  "method": ${JSON.stringify(METHOD)},\n  "additions": [\n${audit.additions.map((a) => `    ${JSON.stringify(a)}`).join(',\n')}\n  ]\n}\n`);
  }
  if (toFetch.length) {
    const sortObj = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(P.cache, JSON.stringify({ ...own, search: sortObj(own.search), items: sortObj(own.items), classes: sortObj(own.classes) }) + '\n');
  }
  // 5. Past events gain the new entities.
  if (added.length) {
    const cat = loadCatalog(P.entities);
    const r = extractRun({ root: opts.root, catalog: cat, corpus });
    writeAll(path.join(opts.root, 'ontology', 'event-entities'), r.perTracker, cat, r.summary);
  }
  return { candidates: rows, added, lookedUp: toFetch };
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const now = argValue(argv, '--now') ? new Date(argValue(argv, '--now')!) : new Date();
  const res = await discover({
    root: process.cwd(),
    now,
    months: Number(argValue(argv, '--months') ?? 2),
    maxLookups: Number(argValue(argv, '--max-lookups') ?? DEFAULT_MAX_LOOKUPS),
    offline: argv.includes('--offline'),
    dryRun: argv.includes('--dry-run'),
  });
  const count = (s: string) => new Set(res.candidates.filter((c) => c.status === s).map((c) => c.term)).size;
  console.log(
    `[discover-entities] ${new Set(res.candidates.map((c) => c.term)).size} candidate names; looked up ${res.lookedUp.length}; ` +
      `added ${res.added.length}, known ${count('known-entity')}, rejected ${count('rejected')}, pending ${count('pending')}, below the bar ${count('below-threshold')}${argv.includes('--dry-run') ? ' (dry run, nothing written)' : ''}`,
  );
  for (const e of res.added) console.log(`  + ${e.id} ${e.kind} "${e.labels.en}" (term "${e.corpus.term}", ${e.corpus.events} events, ${e.corpus.trackers} trackers)`);
  const json = argValue(argv, '--json');
  if (json) fs.writeFileSync(json, JSON.stringify({ added: res.added.map((e) => ({ id: e.id, kind: e.kind, label: e.labels.en, term: e.corpus.term, events: e.corpus.events })), lookedUp: res.lookedUp.length }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
