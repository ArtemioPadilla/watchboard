/**
 * actor-resolve.ts — pure decision rules that turn a corpus term and its
 * Wikidata search results into a catalog entity (ON-04). The network half
 * lives in build-entity-catalog.ts; everything here is deterministic over
 * the cached Wikidata answers, so a re-run without network gives the same
 * catalog.
 *
 * Search is name-only and knows nothing about our corpus: "IDF" ranks
 * Île-de-France first, "White House" an alias of Casablanca, "Rubio" a
 * village in Catalonia. So a result must also pass checks against the
 * corpus (`ResolveChecks`): the countries Wikidata gives for it must be
 * talked about in the term's events, an acronym must be an exact-case
 * alias, and an alias that is not the label must be backed by a fuller name
 * of the same item somewhere in the corpus.
 */
import type { EntityKind } from '../../../src/lib/ontology/schemas';
import { normalizeName } from '../../../src/lib/gazetteer';

/** Class roots (P279* targets) and the kind each one implies, in precedence order. */
export const CLASS_ROOTS: { qid: string; kind: EntityKind | 'skip'; label: string }[] = [
  { qid: 'Q5', kind: 'person', label: 'human' },
  { qid: 'Q6256', kind: 'skip', label: 'country (states come from the ISO query)' },
  { qid: 'Q3624078', kind: 'skip', label: 'sovereign state' },
  { qid: 'Q4167410', kind: 'skip', label: 'disambiguation page' },
  { qid: 'Q1190554', kind: 'skip', label: 'occurrence (events are happenings, not entities)' },
  { qid: 'Q1656682', kind: 'skip', label: 'planned event' },
  { qid: 'Q645883', kind: 'skip', label: 'military operation' },
  { qid: 'Q180684', kind: 'skip', label: 'conflict' },
  // News media are attributions ("Al Jazeera reported"), not actors.
  { qid: 'Q192283', kind: 'skip', label: 'news agency' },
  { qid: 'Q11033', kind: 'skip', label: 'mass media' },
  { qid: 'Q1331793', kind: 'skip', label: 'media company' },
  { qid: 'Q1002697', kind: 'skip', label: 'periodical' },
  { qid: 'Q15265344', kind: 'skip', label: 'broadcaster' },
  { qid: 'Q35127', kind: 'skip', label: 'website' },
  { qid: 'Q1127126', kind: 'organization', label: 'military alliance' },
  { qid: 'Q245065', kind: 'organization', label: 'intergovernmental organization' },
  { qid: 'Q484652', kind: 'organization', label: 'international organization' },
  { qid: 'Q772547', kind: 'organization', label: 'armed forces' },
  { qid: 'Q781132', kind: 'organization', label: 'military branch' },
  { qid: 'Q176799', kind: 'organization', label: 'military unit' },
  { qid: 'Q17149090', kind: 'armed_group', label: 'armed organization' },
  { qid: 'Q17127659', kind: 'armed_group', label: 'terrorist organization' },
  { qid: 'Q207320', kind: 'armed_group', label: 'paramilitary organization' },
  { qid: 'Q153936', kind: 'armed_group', label: 'militia' },
  { qid: 'Q1788992', kind: 'armed_group', label: 'criminal organization' },
  { qid: 'Q1260006', kind: 'armed_group', label: 'drug cartel' },
  // Places before organisations: a city reaches "organization" through
  // municipality → local government.
  { qid: 'Q486972', kind: 'place', label: 'human settlement' },
  { qid: 'Q56061', kind: 'place', label: 'administrative territorial entity' },
  { qid: 'Q15324', kind: 'place', label: 'body of water' },
  { qid: 'Q82794', kind: 'place', label: 'region' },
  { qid: 'Q43229', kind: 'organization', label: 'organization' },
  { qid: 'Q2221906', kind: 'place', label: 'geographic location' },
];

/** Classes whose members are international: their P17 is a headquarters, not a context. */
export const INTERNATIONAL_ROOTS = new Set(['Q245065', 'Q1127126', 'Q484652']);

/** Minimum Wikipedia/Wikimedia sitelinks per kind: prominence keeps homonyms out. */
export const MIN_SITELINKS: Record<string, number> = { person: 10, organization: 8, armed_group: 5, place: 15 };

export interface CachedItem {
  p31: string[];
  sitelinks: number;
  /** Has P279 (subclass of): a class such as "ministry", not an individual. */
  isClass?: boolean;
  countries?: string[];
  coords?: { lat: number; lon: number };
  labels?: Partial<Record<'en' | 'es' | 'fr' | 'pt', string>>;
  aliases?: Partial<Record<'en' | 'es' | 'fr' | 'pt', string[]>>;
  description?: string;
  descriptionEs?: string;
}

/**
 * Class depths: class QID → { root QID: fewest P279 steps from the class to
 * the root (0 = the class is the root) }, up to MAX_CLASS_DEPTH steps.
 * Wikidata's upper ontology is tangled (organisation reaches "occurrence",
 * a ministry reaches "region"), so the nearest root wins, not the first one
 * reached at any depth.
 */
export type ClassDepths = Record<string, Record<string, number>>;
export const MAX_CLASS_DEPTH = 3;

export function rootDepths(item: Pick<CachedItem, 'p31'>, classes: ClassDepths): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of item.p31) {
    for (const [root, d] of Object.entries(classes[c] ?? {})) if (!out.has(root) || d < out.get(root)!) out.set(root, d);
  }
  return out;
}

export function reachedRoots(item: Pick<CachedItem, 'p31'>, classes: ClassDepths): Set<string> {
  return new Set(rootDepths(item, classes).keys());
}

/** Kind of an item: the nearest class root its P31 values reach; ties go to CLASS_ROOTS order. */
export function kindOf(item: Pick<CachedItem, 'p31'>, classes: ClassDepths): EntityKind | 'skip' | null {
  const depths = rootDepths(item, classes);
  let best: { kind: EntityKind | 'skip'; depth: number } | null = null;
  for (const root of CLASS_ROOTS) {
    const d = depths.get(root.qid);
    if (d === undefined) continue;
    if (!best || d < best.depth) best = { kind: root.kind, depth: d };
  }
  return best?.kind ?? null;
}

/** Every normalised name an item answers to, in any of the four languages. */
export function namesOf(item: CachedItem): Set<string> {
  const out = new Set<string>();
  for (const l of Object.values(item.labels ?? {})) if (l) out.add(normalizeName(l));
  for (const list of Object.values(item.aliases ?? {})) for (const a of list ?? []) out.add(normalizeName(a));
  return out;
}

const rawNames = (item: CachedItem): string[] => [
  ...Object.values(item.labels ?? {}).filter((x): x is string => !!x),
  ...Object.values(item.aliases ?? {}).flatMap((x) => x ?? []),
];

const INITIALS_SKIP = new Set(['of', 'the', 'and', 'for', 'de', 'del', 'la', 'el', 'des', 'du', 'on', 'in', '&']);

/** "World Health Organization" → "WHO", "Israel Defense Forces" → "IDF". */
export function initialsOf(label: string): string {
  return label
    .replace(/\([^)]*\)/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w && !INITIALS_SKIP.has(w.toLowerCase()))
    .map((w) => w[0].toUpperCase())
    .join('');
}

export const isAcronym = (term: string): boolean => /^[A-Z0-9&-]{2,7}s?$/.test(term) && /[A-Z]{2}/.test(term);

/**
 * How the term names the item: as its label or alias, as a person's
 * surname (the last one or two words of the English label: "Netanyahu" ↔
 * "Benjamin Netanyahu"), or not at all. Search is a prefix match, so without
 * this "Gaza" would accept anything starting with Gaza. An acronym must be
 * an exact-case alias ("ISIS" is not the goddess Isis).
 */
export function termNames(term: string, item: CachedItem, kind: EntityKind): 'label' | 'alias' | 'surname' | null {
  const t = normalizeName(term);
  if (!t) return null;
  if (isAcronym(term)) {
    if (rawNames(item).some((n) => n === term || n.includes(`(${term})`))) return item.labels?.en === term ? 'label' : 'alias';
    if (kind === 'person' || !item.labels?.en) return null;
    const bare = term.replace(/s$/, '');
    const label = item.labels.en;
    const unprefixed = label.replace(/^(United States|U\.S\.|US)\s+/, '');
    return initialsOf(label) === bare || initialsOf(unprefixed) === bare ? 'alias' : null;
  }
  if (Object.values(item.labels ?? {}).some((l) => l && normalizeName(l) === t)) return 'label';
  if (namesOf(item).has(t)) return 'alias';
  if (kind === 'person' && item.labels?.en) {
    const words = normalizeName(item.labels.en).split(' ');
    for (const n of [1, 2]) if (words.length > n && words.slice(-n).join(' ') === t && t.length >= 4) return 'surname';
  }
  return null;
}

/** Corpus checks injected by the caller (see the module comment). */
export interface ResolveChecks {
  /** Share of the term's events that mention one of these states, and the same share over the whole corpus. */
  countryShare(term: string, stateQids: string[]): { share: number; base: number } | null;
  /** Does one of these names (case kept, diacritics folded) occur anywhere in the corpus? */
  occursInCorpus(names: string[]): boolean;
}

export const CONTEXT_MIN_SHARE = 0.25;
export const CONTEXT_LIFT_MIN_SHARE = 0.1;
export const CONTEXT_LIFT = 2;

export interface Resolution {
  term: string;
  qid: string | null;
  kind: EntityKind | null;
  reason: string;
}

function checkContext(term: string, qid: string, item: CachedItem, kind: EntityKind, classes: ClassDepths, checks: ResolveChecks): string | null {
  const roots = reachedRoots(item, classes);
  const international = [...INTERNATIONAL_ROOTS].some((r) => roots.has(r));
  const countries = item.countries ?? [];
  if (kind === 'person' && !countries.length) return `${qid}: person without citizenship (P27) to check against the corpus`;
  if (countries.length && !international) {
    const s = checks.countryShare(term, countries);
    // A country nobody mentions (base < 0.5 %) says nothing either way.
    if (s && s.base >= 0.005) {
      const ok = s.share >= CONTEXT_MIN_SHARE || (s.share >= CONTEXT_LIFT_MIN_SHARE && s.share >= CONTEXT_LIFT * s.base);
      if (!ok) return `${qid}: its countries appear in ${(s.share * 100).toFixed(0)}% of the term's events (corpus ${(s.base * 100).toFixed(0)}%)`;
    }
  }
  return null;
}

/**
 * Pick the item a term refers to: the first search result (Wikidata's own
 * ranking) that classifies into a catalog kind, is an individual rather
 * than a class, clears the sitelink bar, is named by the term and passes
 * the corpus checks. States are skipped (they come from the ISO query).
 */
export function resolveTerm(
  term: string,
  results: string[],
  items: Record<string, CachedItem>,
  classes: ClassDepths,
  checks: ResolveChecks,
  pinned?: string,
): Resolution {
  if (pinned) {
    const item = items[pinned];
    const kind = item ? kindOf(item, classes) : null;
    if (!item || !kind || kind === 'skip') return { term, qid: null, kind: null, reason: `pinned ${pinned} has no usable class` };
    return { term, qid: pinned, kind, reason: 'pinned in overrides.json' };
  }
  const why: string[] = [];
  for (const qid of results) {
    const item = items[qid];
    if (!item) { why.push(`${qid}: not fetched`); continue; }
    const kind = kindOf(item, classes);
    if (kind === 'skip') { why.push(`${qid}: excluded class`); continue; }
    if (!kind) { why.push(`${qid}: no catalog class`); continue; }
    if (item.isClass) { why.push(`${qid}: a class, not an individual`); continue; }
    if (item.sitelinks < (MIN_SITELINKS[kind] ?? 10)) { why.push(`${qid}: ${item.sitelinks} sitelinks < ${MIN_SITELINKS[kind]}`); continue; }
    const how = termNames(term, item, kind);
    if (!how) { why.push(`${qid}: term is not its label, alias or surname`); continue; }
    if (how === 'alias' && !term.includes(' ') && !isAcronym(term)) {
      const fuller = rawNames(item).filter((n) => n.trim().includes(' ') && n.length > term.length);
      if (!checks.occursInCorpus(fuller)) { why.push(`${qid}: single-word alias and no fuller name of it in the corpus`); continue; }
    }
    // A distinctive exact label ("SpaceX", "Amnesty International") needs no
    // context; a plain word ("Rubio", "Orbán") must still pass it.
    const distinctive = item.labels?.en === term && (term.includes(' ') || /.\p{Lu}|\d/u.test(term));
    const ctx = distinctive ? null : checkContext(term, qid, item, kind, classes, checks);
    if (ctx) { why.push(ctx); continue; }
    return { term, qid, kind, reason: `search rank ${results.indexOf(qid) + 1}, ${kind} by ${how}, ${item.sitelinks} sitelinks` };
  }
  return { term, qid: null, kind: null, reason: why.join('; ') || 'no search results' };
}
