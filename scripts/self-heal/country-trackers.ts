/**
 * country-trackers.ts — which trackers are "the tracker of a country", and
 * which countries a headline names. Pure: callers pass the tracker configs
 * and the state entities of the ontology catalog (ontology/entities/states.json).
 *
 * A country tracker is one named after its country: its slug is the kebab
 * form of one of the state's labels or aliases (`israel` for Israel, `china`
 * for "China", the Portuguese label of the People's Republic, and
 * `united-kingdom` for the United Kingdom), and its `country` is that state's
 * ISO code. `israel-palestine`, `chernobyl-disaster` or `world-war-1` carry a
 * `country` too, but they are about one story in it, not about the country,
 * so a headline that names Ukraine says nothing about Chernobyl. Closed arcs
 * (an `endDate`, or `ai.pulse: false`) are never country trackers.
 *
 * Two consumers:
 *  - the activity pulse (scripts/self-heal/pulse.ts): events of other
 *    trackers that name a country count towards its country tracker;
 *  - the light scan's country fan-out (src/lib/keyword-match.ts
 *    routeCandidate): an alert-level headline that names a country is also
 *    queued for that country's tracker.
 *
 * Countries are deliberately not ON-11 entity anchors (they are geography and
 * would route everything to the country trackers); this is a narrower path:
 * it never chooses the best tracker, only adds a country tracker beside it.
 */
import { fold } from '../ontology/lib/entity-extract';

export interface CountryTrackerConfig {
  slug: string;
  status?: string;
  country?: string;
  endDate?: string;
  frozen?: unknown;
  ai?: { pulse?: boolean };
}

export interface StateEntity {
  id: string;
  kind?: string;
  iso2?: string;
  labels: Record<string, string | undefined>;
  aliases?: Record<string, string[] | undefined>;
  demonyms?: Record<string, string[] | undefined>;
}

/**
 * A closed arc: a story with an end. It keeps its pages and its regular
 * (slow) cadence, but no world signal pulls it forward and no headline is
 * fanned out to it. `endDate` says so for most; `ai.pulse: false` marks the
 * ones whose tracker.json has no end date (a 1968 massacre, a 2019 battle).
 */
export function isClosedArc(c: Pick<CountryTrackerConfig, 'endDate' | 'ai'>): boolean {
  return (typeof c.endDate === 'string' && c.endDate.trim() !== '') || c.ai?.pulse === false;
}

export const kebab = (s: string): string =>
  fold(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Every name a state answers to, for slug matching (labels and aliases, all languages). */
function allNames(s: StateEntity): string[] {
  const out: string[] = [];
  for (const l of Object.values(s.labels)) if (l) out.push(l);
  for (const list of Object.values(s.aliases ?? {})) for (const a of list ?? []) out.push(a);
  return out;
}

/**
 * ISO code → the active, non-frozen, open country tracker of that state.
 * At most one per state (the first slug in input order wins; in practice
 * there is one).
 */
export function countryTrackers(trackers: readonly CountryTrackerConfig[], states: readonly StateEntity[]): Map<string, string> {
  const byIso = new Map<string, StateEntity>();
  for (const s of states) if (s.iso2 && (s.kind === undefined || s.kind === 'state')) byIso.set(s.iso2, s);
  const out = new Map<string, string>();
  for (const t of trackers) {
    if (t.status !== 'active' || t.frozen || isClosedArc(t) || !t.country) continue;
    const s = byIso.get(t.country);
    if (!s || out.has(t.country)) continue;
    if (allNames(s).some((n) => kebab(n) === t.slug)) out.set(t.country, t.slug);
  }
  return out;
}

/**
 * Names that make a headline "about" a state: labels and demonyms in the four
 * languages, aliases of two words or more ("Great Britain", "Estado de
 * Israel"), capitalised one-word aliases of four letters or more ("Britain")
 * and upper-case codes of three letters or more ("USA", "PRC"). Two-letter
 * codes ("IL", "US") and lower-case aliases ("cn") are left out: in a
 * headline they are mostly something else.
 */
export function headlineSurfaces(s: StateEntity): string[] {
  const out = new Set<string>();
  const add = (v: string | undefined) => {
    const t = v?.trim().replace(/^the\s+/i, '');
    if (t) out.add(t);
  };
  for (const l of Object.values(s.labels)) add(l);
  for (const list of Object.values(s.demonyms ?? {})) for (const d of list ?? []) add(d);
  for (const list of Object.values(s.aliases ?? {})) {
    for (const a of list ?? []) {
      const words = a.trim().split(/\s+/);
      if (words.length >= 2) add(a);
      else if (/^[A-Z]{3,}$/.test(a)) add(a);
      else if (/^\p{Lu}\p{Ll}{3,}$/u.test(a)) add(a);
    }
  }
  return [...out];
}

/**
 * Places that contain a country's name and are not that country. Matched
 * first (longest wins), they consume the text so "New Mexico" never reads
 * as Mexico.
 */
export const NOT_COUNTRY_PHRASES: readonly string[] = ['New Mexico', 'Nuevo México', 'Nuevo Mexico', 'Novo México', 'Nouveau-Mexique'];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface CountryMatcher {
  /** ISO codes of the states a text names, in text order, each once. */
  (text: string): string[];
}

/**
 * A country named as the one that blames another for what happened in a third:
 * "U.S. says Russia behind blasts at a Serbian explosives factory", "U.S. Is
 * Said to Blame Russian Spies for Deadly Serbian Factory Explosions" (the
 * light scan queued both for united-states, 2026-12-19). The text right after
 * the name: up to three words (officials, 's foreign ministry) and a verb of
 * blaming, or "says/said … behind / responsible", no punctuation in between.
 * Kept narrow on purpose: "Israel says it struck…", "Ukraine says Russia
 * launched 300 drones", "Russian officials said a drone hit…" are not this.
 */
const BLAME_AFTER =
  /^(?:['’]s)?(?:\s+[\p{L}.-]+){0,3}?\s+(?:(?:is|are|was|were)\s+said\s+to\s+blame|blames?|blamed|accuses?|accused|(?:says?|said|claims?|claimed|alleges?|alleged)\s+(?:[^,;:]{0,60}?\s)?(?:was\s+|were\s+|is\s+|are\s+)?(?:behind|responsible\s+for))(?![\p{L}\p{N}])/iu;

/** Whether the mention ending at `end` of `text` names who blames, not what happened. */
export function isBlamerMention(text: string, end: number): boolean {
  return BLAME_AFTER.test(text.slice(end, end + 120));
}

/**
 * Matcher over the states that have a country tracker (pass `onlyIsos`) or
 * over every state. Case as written (proper nouns; Spanish and Portuguese
 * demonyms are lower case in the catalog and in text alike), diacritics
 * folded on both sides, whole words only, longest name first.
 */
export function buildCountryMatcher(
  states: readonly StateEntity[],
  onlyIsos?: ReadonlySet<string>,
  opts: { skipAttributors?: boolean } = {},
): CountryMatcher {
  const surfaceIso = new Map<string, string>();
  for (const s of states) {
    if (!s.iso2 || (onlyIsos && !onlyIsos.has(s.iso2))) continue;
    for (const v of headlineSurfaces(s)) {
      const f = fold(v);
      // A surface two states share ("Congo") names neither.
      if (surfaceIso.has(f) && surfaceIso.get(f) !== s.iso2) surfaceIso.set(f, '');
      else surfaceIso.set(f, s.iso2);
    }
  }
  for (const p of NOT_COUNTRY_PHRASES) surfaceIso.set(fold(p), '\u0000');
  const alts = [...surfaceIso.keys()].filter((k) => surfaceIso.get(k)).sort((a, b) => b.length - a.length).map(escapeRe);
  if (!alts.length) return () => [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts.join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  return (text: string): string[] => {
    const all: string[] = [];
    const out: string[] = [];
    const folded = fold(text ?? '');
    for (const m of folded.matchAll(re)) {
      const iso = surfaceIso.get(m[0]);
      if (!iso || iso === '\u0000') continue;
      if (!all.includes(iso)) all.push(iso);
      if (out.includes(iso)) continue;
      if (opts.skipAttributors && isBlamerMention(folded, m.index! + m[0].length)) continue;
      out.push(iso);
    }
    // A state named only as the one blaming is left out when two other
    // states are named (the accused and where it happened); with fewer, it
    // may be where it happened ("Pakistan blames India for Balochistan attack").
    return opts.skipAttributors && out.length >= 2 ? out : all;
  };
}
