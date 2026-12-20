/**
 * candidates.ts — names the extractor meets but cannot resolve, gathered per
 * month (ontology/candidates/{YYYY-MM}.json) for the daily Wikidata pass
 * (scripts/ontology/discover-entities.ts). Pure and deterministic.
 *
 * The entity catalog (ON-04) was built once, on 2026-12-14, from names in
 * >= 2 trackers and >= 12 events, and nothing ran it again: a place or a
 * person that became news afterwards (Taiz, Sanaa, Hodeidah, Lapid, Sara
 * Duterte) stayed outside the graph however often the events named it.
 *
 * Where names come from, per event:
 *  - its detail: the capitalised runs of lib/actor-candidates.ts `namesIn`
 *    (sentence case, so a capital is a signal there);
 *  - its title: a run of the detail that the title also contains, and the
 *    gazetteer's own place in the title (a map-points label of a tracker)
 *    when no catalog entity names it. Titles are Title Case, so their
 *    capitals alone say nothing.
 * A name the catalog already answers to (a label, alias, demonym or corpus
 * term), a word the corpus writes mostly in lower case, a function word or
 * a term overrides.json rejects is not a candidate.
 */
import { normalizeName } from '../../../src/lib/gazetteer';
import type { Entity, EntityKind } from '../../../src/lib/ontology/schemas';
import { NON_NAME_WORDS, namesIn } from './actor-candidates';
import { CONTEXT_MIN_SHARE, kindOf, resolveTerm, type CachedItem, type ClassDepths, type ResolveChecks } from './actor-resolve';

/** Events a name must appear in, across the window, to be looked up. */
export const MIN_EVENTS = 3;
/** Event ids and sources kept per candidate (the evidence, not the full list). */
export const MAX_EVENT_IDS = 20;
export const MAX_SOURCES = 5;

export interface CandidateEvent {
  tracker: string;
  id: string;
  date: string | null;
  title: string;
  detail: string;
  sources: { name?: string; url?: string; tier?: number }[];
}

export interface Candidate {
  term: string;
  month: string;
  events: number;
  trackers: string[];
  /** `tracker/id`, newest first, at most MAX_EVENT_IDS. */
  eventIds: string[];
  /** Events whose title names it. */
  inTitle: number;
  /** In the title of an event that cites a tier 1–2 source. */
  tier12Title: boolean;
  /** Best-tier sources of those events, at most MAX_SOURCES. */
  sources: { name?: string; url: string; tier?: number }[];
  firstSeen: string;
  lastSeen: string;
}

/** Every normalised name the catalog answers to. */
export function knownSurfaces(entities: Entity[], terms: { term: string }[] = []): Set<string> {
  const out = new Set<string>();
  const add = (s: string | undefined) => { if (s) out.add(normalizeName(s)); };
  for (const e of entities) {
    for (const v of Object.values(e.labels)) add(v);
    for (const list of Object.values(e.aliases ?? {})) for (const v of list ?? []) add(v);
    for (const list of Object.values(e.demonyms ?? {})) for (const v of list ?? []) add(v);
    add(e.corpus?.term);
  }
  for (const t of terms) add(t.term);
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Does `text` contain `term` as whole words (case and diacritics folded)? */
export function containsTerm(text: string, term: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(fold(term))}(?![\\p{L}\\p{N}])`, 'u').test(fold(text));
}

export interface CollectOptions {
  known: Set<string>;
  /** Single words the corpus writes mostly in lower case (entity-extract `lowercaseDominant`). */
  commonWords: Set<string>;
  rejectTerms: Set<string>;
  /** Normalised names of news outlets (src/lib/source-tiers.ts). */
  outlets?: Set<string>;
  /** Names of the place the gazetteer finds in a title with no catalog entity, or null. */
  titlePlace?: (ev: CandidateEvent) => string | null;
  /** Leading words namesIn strips before an office ("Iranian Foreign Minister X"). */
  stripLeading?: (w: string) => boolean;
}

/** Month and weekday abbreviations ("Nov", "Tue"): capitalised, never names. */
export const ABBREVIATIONS = new Set('jan feb mar apr jun jul aug sep sept oct nov dec mon tue tues wed thu thur thurs fri sat sun'.split(' '));
/** Endings of one-word demonyms and adjectives. */
const DEMONYM = /(?:ians?|eans?|ese|ish|ists?)$/;
/** First words of a run that make it an attribution or a time, not a name. */
const LEADING_NOISE = new Set('per via overnight late early amid citing said says according'.split(' '));
/** "Saudi-led", "US-backed", "Google News-aggregated": adjectives, not names. */
const HYPHEN_ADJECTIVE = /-(led|backed|mediated|related|aggregated|based|linked|run|owned|made|controlled|allied|aligned|affiliated|funded|brokered|style|era)$/i;

export function isCandidateTerm(term: string, o: Pick<CollectOptions, 'known' | 'commonWords' | 'rejectTerms' | 'outlets'>): boolean {
  const n = normalizeName(term);
  if (!n || n.length < 3 || !/\p{L}{3}/u.test(term)) return false;
  if (o.known.has(n) || o.rejectTerms.has(term)) return false;
  // News outlets are attributions ("Al Jazeera reported"), not actors.
  if (o.outlets?.has(n)) return false;
  if (HYPHEN_ADJECTIVE.test(term)) return false;
  const words = n.split(' ');
  if (words.some((w) => ABBREVIATIONS.has(w))) return false;
  if (words.every((w) => NON_NAME_WORDS.has(w))) return false;
  // A run opened by an attribution or time word ("Per Al Jazeera", "Overnight Nov").
  if (LEADING_NOISE.has(words[0])) return false;
  if (words.length === 1 && o.commonWords.has(words[0])) return false;
  // One-word demonyms and adjectives ("Ukrainian", "Palestinians", "Jewish").
  if (words.length === 1 && DEMONYM.test(words[0])) return false;
  return true;
}

/** Candidates of the events given, one per (month, term), most events first. */
export function collectCandidates(events: CandidateEvent[], o: CollectOptions): Candidate[] {
  const acc = new Map<string, { c: Candidate; ids: { key: string; date: string }[]; trackers: Set<string>; sources: Map<string, Candidate['sources'][number]> }>();
  for (const ev of events) {
    if (!ev.date) continue;
    const month = ev.date.slice(0, 7);
    const names = new Set<string>(namesIn(ev.detail, o.stripLeading));
    const place = o.titlePlace?.(ev);
    if (place) names.add(place);
    const tier12 = ev.sources.some((s) => typeof s.tier === 'number' && s.tier <= 2);
    for (const term of names) {
      if (!isCandidateTerm(term, o)) continue;
      const k = `${month}|${term}`;
      let a = acc.get(k);
      if (!a) {
        a = { c: { term, month, events: 0, trackers: [], eventIds: [], inTitle: 0, tier12Title: false, sources: [], firstSeen: ev.date, lastSeen: ev.date }, ids: [], trackers: new Set(), sources: new Map() };
        acc.set(k, a);
      }
      const key = `${ev.tracker}/${ev.id}`;
      if (a.ids.some((x) => x.key === key)) continue;
      a.ids.push({ key, date: ev.date });
      a.c.events++;
      a.trackers.add(ev.tracker);
      if (ev.date < a.c.firstSeen) a.c.firstSeen = ev.date;
      if (ev.date > a.c.lastSeen) a.c.lastSeen = ev.date;
      if (containsTerm(ev.title, term)) {
        a.c.inTitle++;
        if (tier12) a.c.tier12Title = true;
      }
      for (const s of ev.sources) {
        if (typeof s.url !== 'string') continue;
        const prev = a.sources.get(s.url);
        if (!prev || (s.tier ?? 9) < (prev.tier ?? 9)) a.sources.set(s.url, { ...(s.name ? { name: s.name } : {}), url: s.url, ...(typeof s.tier === 'number' ? { tier: s.tier } : {}) });
      }
    }
  }
  return [...acc.values()]
    .map(({ c, ids, trackers, sources }) => ({
      ...c,
      trackers: [...trackers].sort(),
      eventIds: ids.sort((x, y) => y.date.localeCompare(x.date) || x.key.localeCompare(y.key)).slice(0, MAX_EVENT_IDS).map((x) => x.key),
      sources: [...sources.values()].sort((x, y) => (x.tier ?? 9) - (y.tier ?? 9) || x.url.localeCompare(y.url)).slice(0, MAX_SOURCES),
    }))
    .sort((a, b) => a.month.localeCompare(b.month) || b.events - a.events || a.term.localeCompare(b.term));
}

/** Window totals per term (several months), the figures the lookup bar reads. */
export function windowTotals(cands: Candidate[]): Map<string, { events: number; trackers: Set<string>; tier12Title: boolean }> {
  const out = new Map<string, { events: number; trackers: Set<string>; tier12Title: boolean }>();
  for (const c of cands) {
    const t = out.get(c.term) ?? { events: 0, trackers: new Set<string>(), tier12Title: false };
    t.events += c.events;
    for (const s of c.trackers) t.trackers.add(s);
    t.tier12Title ||= c.tier12Title;
    out.set(c.term, t);
  }
  return out;
}

/** The lookup bar: >= MIN_EVENTS events, or the title of an event citing a tier 1–2 source. */
export const eligible = (t: { events: number; tier12Title: boolean }): boolean => t.events >= MIN_EVENTS || t.tier12Title;

/**
 * An entity about to be added must not make a name ambiguous: a label or
 * alias another entity already answers to is dropped from it; when its
 * English label is one, it is not added (returns null). The integrity test
 * (tests/ontology-integrity.test.ts) fails on any new ambiguous name.
 */
export function withoutAmbiguousNames(e: Entity, surfaces: Map<string, Set<string>>): Entity | null {
  const taken = (s: string) => {
    const ids = surfaces.get(normalizeName(s));
    return !!ids && [...ids].some((id) => id !== e.id);
  };
  if (taken(e.labels.en)) return null;
  const labels = { ...e.labels };
  for (const l of ['es', 'fr', 'pt'] as const) if (labels[l] && taken(labels[l]!)) delete labels[l];
  const aliases: Entity['aliases'] = {};
  for (const [l, list] of Object.entries(e.aliases ?? {}) as [keyof Entity['aliases'], string[]][]) {
    const kept = (list ?? []).filter((a) => !taken(a));
    if (kept.length) aliases[l] = kept;
  }
  return { ...e, labels, aliases };
}

/** normalised name → entity ids, over labels, aliases and demonyms. */
export function surfaceIndex(entities: Entity[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (s: string | undefined, id: string) => {
    if (!s) return;
    const k = normalizeName(s);
    if (!k) return;
    const set = out.get(k) ?? new Set<string>();
    set.add(id);
    out.set(k, set);
  };
  for (const e of entities) {
    for (const v of Object.values(e.labels)) add(v, e.id);
    for (const list of Object.values(e.aliases ?? {})) for (const v of list ?? []) add(v, e.id);
    for (const list of Object.values(e.demonyms ?? {})) for (const v of list ?? []) add(v, e.id);
  }
  return out;
}

/** One candidate per line, keys in a fixed order: small daily diffs. */
export function serialiseCandidates(month: string, method: string, rows: (Candidate & { status: string; qid?: string; kind?: string; reason?: string })[]): string {
  const lines = rows.map((r) => `    ${JSON.stringify(r)}`);
  return `{\n  "version": 1,\n  "month": ${JSON.stringify(month)},\n  "method": ${JSON.stringify(method)},\n  "candidates": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

/**
 * P31 values of search results that never compete with a match: given and
 * family names, disambiguation pages, taxa (a genus called "Sanaa").
 */
export const NON_COMPETING_CLASSES = new Set(['Q202444', 'Q101352', 'Q11879590', 'Q12308941', 'Q3409032', 'Q4167410', 'Q16521']);

/**
 * P31 values that are never an entity here, though Wikidata's class tree
 * files them under a catalog kind: a time zone reaches "region" ("GMT"
 * became a place), a newspaper reaches "organization".
 */
export const NOT_ENTITY_CLASSES = new Set(['Q12143', 'Q17272482', 'Q11032', 'Q1110794', 'Q1153191', 'Q17232649', 'Q1002697', 'Q5633421']);

export interface DiscoveryResolution {
  qid: string | null;
  kind: EntityKind | null;
  reason: string;
}

/**
 * The catalog's rule (resolveTerm) plus three checks for names seen in only
 * a handful of events, where the catalog's bar (>= 12 events, >= 2
 * trackers) no longer filters out common words. Measured on the first run
 * (2026-12-20): without them "Ebola" became the Ebola River, "GMT" a place,
 * "Gulf" Gulf Province (Papua New Guinea), "Anadolu" Anatolia.
 *  1. Rank: the match is the first or second search result, or everything
 *     ranked above it is a name, a disambiguation page, a taxon, or an
 *     entity the corpus checks already ruled out. A disease, a time zone or
 *     a company ranked first is what the word means.
 *  2. A news medium or an event ranked above it (an excluded class) means
 *     the word names that: "Anadolu" is the agency.
 *  3. When several results of one kind pass (a city and its province:
 *     "Taiz", "Quebec"), the most widely linked is the one taken.
 *  4. Its countries named in at least one of the term's events (below).
 * Time zones and news media never match (NOT_ENTITY_CLASSES, `isOutlet`).
 */
export function resolveForDiscovery(
  term: string,
  results: string[],
  items: Record<string, CachedItem>,
  classes: ClassDepths,
  checks: ResolveChecks,
  isOutlet: (names: string[]) => boolean = () => false,
): DiscoveryResolution {
  const one = results.map((q) => {
    const item = items[q];
    if (item && item.p31.some((c) => NOT_ENTITY_CLASSES.has(c))) return { q, r: { term, qid: null, kind: null, reason: `${q}: a time zone or a news medium, not an entity` } };
    const names = [...Object.values(item?.labels ?? {}), ...Object.values(item?.aliases ?? {}).flat()].filter((x): x is string => !!x);
    if (item && isOutlet(names)) return { q, r: { term, qid: null, kind: null, reason: `${q}: excluded class (a news outlet the corpus cites)` } };
    const r = resolveTerm(term, [q], items, classes, checks);
    // A place named by a one-word alias ("Hodeidah" for Al Hudaydah, "Jazan"
    // for Jazan Province): the catalog wanted a fuller name in the corpus,
    // the queue takes its country named in a quarter of the term's events.
    if (!r.qid && item && r.reason.includes('single-word alias')) {
      const kind = kindOf(item, classes);
      const share = item.countries?.length ? checks.countryShare(term, item.countries) : null;
      if (kind === 'place' && share && share.share >= CONTEXT_MIN_SHARE) {
        return { q, r: { term, qid: q, kind, reason: `search rank 1, place by a one-word alias, its country named in ${Math.round(share.share * 100)} % of the term's events, ${item.sitelinks} sitelinks` } };
      }
    }
    return { q, r };
  });
  const idx = one.findIndex((x) => x.r.qid);
  if (idx < 0) return { qid: null, kind: null, reason: one.map((x) => x.r.reason).join('; ') || 'no search results' };
  const hit = one[idx].r;
  for (let i = 0; i < idx; i++) {
    const { q, r } = one[i];
    const item = items[q];
    if (r.reason.includes('excluded class')) return { qid: null, kind: null, reason: `${q}, ranked above ${hit.qid}, is an excluded class (a medium, an event): the word names that` };
    const nonCompeting = (item?.p31 ?? []).some((c) => NON_COMPETING_CLASSES.has(c));
    const ruledOut = /sitelinks <|its countries appear|without citizenship|single-word alias|not its label|a class, not an individual/.test(r.reason);
    if (idx > 1 && !nonCompeting && !ruledOut) return { qid: null, kind: null, reason: `${hit.qid} is search result ${idx + 1}; ${q} above it (${r.reason.replace(/^Q\d+: /, '')}) is what the word more likely names` };
  }
  // 3. Two results of one kind both match (a city and its province: "Taiz",
  // "Quebec", "Sanaa"): the more widely linked is what the word names.
  let pick = hit;
  for (let i = idx + 1; i < one.length; i++) {
    const r = one[i].r;
    if (r.qid && r.kind === hit.kind && (items[r.qid]?.sitelinks ?? 0) > (items[pick.qid!]?.sitelinks ?? 0)) pick = { ...r, reason: r.reason.replace(/search rank 1/, `search rank ${i + 1}, more linked than ${hit.qid}`) };
  }
  const hitRank = one.findIndex((x) => x.q === pick.qid) + 1;
  // 4. Positive context: when Wikidata gives countries and the term's events
  // can be checked, at least one of them must name one of those countries.
  // resolveTerm lets a country the corpus hardly mentions pass unchecked,
  // which put "Baric" (a surname) in a Slovenian village.
  const countries = items[pick.qid!]?.countries ?? [];
  if (countries.length && pick.kind !== 'organization') {
    const share = checks.countryShare(term, countries);
    if (share && share.share === 0) return { qid: null, kind: null, reason: `${pick.qid}: none of the term's events names its country (${countries.join(', ')})` };
  }
  return { qid: pick.qid, kind: pick.kind, reason: pick === hit ? hit.reason.replace(/search rank 1/, `search rank ${hitRank}`) : pick.reason };
}
