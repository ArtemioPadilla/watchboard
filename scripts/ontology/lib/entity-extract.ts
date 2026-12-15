/**
 * entity-extract.ts — the deterministic entity extractor of ON-05
 * (plan §6.2 step 2). Pure and offline: alias matching on word boundaries
 * after diacritic folding, longest match first, over an event's title and
 * detail, against the ON-04 catalog.
 *
 * Precision comes from a few fixed rules rather than from a model:
 *  - case: an all-caps alias ("US", "IDF") matches only in capitals; any
 *    other alias must start with a capital in the text, except lowercase
 *    demonyms of other languages ("iraní");
 *  - ambiguity: a surface form two entities share is dropped, unless one of
 *    them has it as a label;
 *  - common words: a one-word alias the corpus writes in lowercase more
 *    often than capitalised ("alliance", "guard") is not used
 *    (`commonWords`, computed by the caller from the corpus);
 *  - surnames: a person's surname alone counts only when the full name is
 *    in the same event, or when the surname is the corpus term that put
 *    the person in the catalog ("Trump", "Netanyahu");
 *  - weak names: "Georgia", "Jordan", "Chad"… count only next to no other
 *    capitalised word and when the tracker is that country or the event
 *    names it another way ("Jordanian", "Amman" does not count);
 *  - a state name right after "New" is a different place ("New Mexico").
 */
import type { Entity } from '../../../src/lib/ontology/schemas';
import { COMMON_WORDS, GAZETTEER_STOPWORDS } from '../../../src/lib/gazetteer';
import { NON_NAME_WORDS, TITLE_WORDS } from './actor-candidates';

export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

export interface Token {
  /** Original text, diacritics folded, case kept. */
  raw: string;
  norm: string;
  start: number;
}

/** Runs of letters and digits; apostrophes, hyphens and dots separate tokens. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const f = fold(text);
  for (const m of f.matchAll(/[\p{L}\p{N}]+/gu)) out.push({ raw: m[0], norm: m[0].toLowerCase(), start: m.index! });
  return out;
}

type Source = 'label' | 'alias' | 'demonym' | 'term' | 'surname';
type CaseRule = 'exact' | 'cap' | 'any';

interface Pattern {
  tokens: string[];
  /** Exact-case tokens for the `exact` rule. */
  rawTokens: string[];
  entity: string;
  source: Source;
  caseRule: CaseRule;
  /** Needs corroboration in the same event (surname without full name, weak state name). */
  weak: boolean;
  /** From an English label or alias (other languages' forms are checked harder). */
  english: boolean;
  surface: string;
}

export interface Matcher {
  index: Map<string, Pattern[]>;
  /** Normalised given names of each person (every word of the label but the last). */
  given: Map<string, string[]>;
  kinds: Map<string, Entity['kind']>;
  iso2: Map<string, string>;
  dropped: { surface: string; entities: string[]; reason: string }[];
}

/** State names that are also common given names or other places. */
export const WEAK_STATE_NAMES = new Set(['georgia', 'jordan', 'chad', 'guinea', 'niger', 'dominica']);
/** All-caps short state aliases worth matching (ISO codes and the like are not). */
export const STATE_ACRONYMS = new Set(['US', 'USA', 'UK', 'UAE', 'DRC', 'PRC', 'ROK', 'DPRK', 'KSA', 'ROC']);
/** Two-letter acronyms of organisations worth matching ("AI", "EP" are not Amnesty or Parliament). */
export const SHORT_ACRONYMS = new Set(['UN', 'EU', 'AU']);
/** Words that turn a preceding name into a news outlet ("Middle East Eye", "Google News"). */
export const MEDIA_WORDS = new Set(['times', 'post', 'daily', 'eye', 'today', 'international', 'independent', 'herald', 'tribune', 'news', 'observer', 'monitor', 'journal', 'hayom', 'gazette', 'express', 'press', 'standard', 'mail', 'telegraph', 'insider', 'review']);
/** "Times of India", "University of Chicago": the place names an institution. */
const OF_INSTITUTION = new Set([...MEDIA_WORDS, 'university', 'college', 'institute', 'bank', 'school', 'museum']);
/** Last words of an organisation's name ("Africa Corps", "Pakistan Army"). */
const ORG_NOUNS = new Set(['corps', 'forces', 'force', 'army', 'navy', 'council', 'ministry', 'party', 'front', 'movement', 'cartel', 'command', 'authority', 'agency', 'company', 'group', 'fc', 'club']);
const PRIORITY: Record<Source, number> = { label: 0, term: 1, alias: 2, demonym: 3, surname: 4 };
const NOT_NAMES = new Set(['the', 'of', 'and', 'for', 'de', 'la', 'el', 'le', 'les', 'los', 'las', 'des', 'du', 'del', 'da', 'do']);

export interface MatcherInput {
  entities: Entity[];
  /** Corpus terms that resolved to an entity in the ON-04 audit (accepted or merged). */
  terms?: { term: string; id: string }[];
  /** Normalised one-word forms the corpus mostly writes in lowercase. */
  commonWords?: Set<string>;
  /** Surfaces never matched for an entity (ontology/entities/overrides.json `dropSurfaces`), any case. */
  dropSurfaces?: { id: string; surface: string }[];
}

export function buildMatcher({ entities, terms = [], commonWords = new Set(), dropSurfaces = [] }: MatcherInput): Matcher {
  const drop = new Set(dropSurfaces.map((d) => `${d.id}|${tokenize(d.surface).map((t) => t.norm).join(' ')}`));
  const kinds = new Map(entities.map((e) => [e.id, e.kind]));
  const iso2 = new Map(entities.filter((e) => e.iso2).map((e) => [e.id, e.iso2!]));
  const termSurnames = new Map<string, Set<string>>();
  for (const t of terms) {
    const set = termSurnames.get(t.id) ?? new Set();
    set.add(fold(t.term).toLowerCase());
    termSurnames.set(t.id, set);
  }
  const candidates = new Map<string, Pattern[]>(); // key: tokens joined + case rule
  const dropped: Matcher['dropped'] = [];
  const add = (entity: Entity, surfaceRaw: string, source: Source, opts: { weak?: boolean; english?: boolean } = {}) => {
    const weakOverride = opts.weak;
    let surface = surfaceRaw.trim().replace(/^(the|les|le|la|el|los|las|o|a|os|as)\s+/i, '');
    if (!surface) return;
    const toks = tokenize(surface);
    if (!toks.length || toks.length > 8) return;
    const rawTokens = toks.map((t) => t.raw);
    const tokens = toks.map((t) => t.norm);
    const joined = tokens.join(' ');
    if (drop.has(`${entity.id}|${joined}`)) return;
    const allCaps = /^[\p{Lu}\p{N}.&\s-]+$/u.test(fold(surface)) && /\p{Lu}.*\p{Lu}/u.test(fold(surface));
    if (allCaps) {
      if (entity.kind === 'state' && !STATE_ACRONYMS.has(rawTokens.join(''))) return;
      if (rawTokens.join('').length < 2) return;
      if (entity.kind !== 'state' && rawTokens.join('').length === 2 && !SHORT_ACRONYMS.has(rawTokens.join(''))) return;
    } else {
      // "Dan" (Denmark), "Fla" (Florida): short non-acronym forms collide with names.
      if (joined.replace(/ /g, '').length < 4 && source !== 'label') return;
      if (joined.replace(/ /g, '').length < 3) return;
      if (tokens.length === 1 && (COMMON_WORDS.has(joined) || GAZETTEER_STOPWORDS.has(joined) || commonWords.has(joined) || NOT_NAMES.has(joined))) return;
      if (tokens.every((t) => NOT_NAMES.has(t) || /^\d+$/.test(t))) return;
    }
    const caseRule: CaseRule = allCaps ? 'exact' : /^\p{Ll}/u.test(fold(surface)) && source === 'demonym' ? 'any' : 'cap';
    const weak = weakOverride ?? (entity.kind === 'state' && tokens.length === 1 && WEAK_STATE_NAMES.has(joined));
    const key = `${joined}|${caseRule === 'exact' ? rawTokens.join(' ') : '*'}`;
    const list = candidates.get(key) ?? [];
    if (list.some((p) => p.entity === entity.id && PRIORITY[p.source] <= PRIORITY[source])) return;
    list.push({ tokens, rawTokens, entity: entity.id, source, caseRule, weak, english: opts.english ?? true, surface });
    candidates.set(key, list);
  };
  for (const e of entities) {
    for (const [lang, l] of Object.entries(e.labels)) if (l) add(e, l, 'label', { english: lang === 'en' });
    for (const [lang, list] of Object.entries(e.aliases ?? {})) for (const a of list ?? []) add(e, a, 'alias', { english: lang === 'en' });
    for (const [lang, list] of Object.entries(e.demonyms ?? {})) for (const d of list ?? []) add(e, d, 'demonym', { english: lang === 'en' });
    if (e.kind === 'person') {
      const words = e.labels.en.split(/\s+/).filter((w) => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w));
      const known = termSurnames.get(e.id) ?? new Set();
      for (const n of [1, 2]) {
        if (words.length <= n) continue;
        const sur = words.slice(-n).join(' ');
        if (fold(sur).length < 4) continue;
        add(e, sur, 'surname', { weak: !known.has(fold(sur).toLowerCase()) });
      }
    }
  }
  for (const t of terms) {
    const e = entities.find((x) => x.id === t.id);
    if (e) add(e, t.term, 'term', { weak: false });
  }
  const index = new Map<string, Pattern[]>();
  for (const [key, list] of candidates) {
    const best = Math.min(...list.map((p) => PRIORITY[p.source]));
    const top = list.filter((p) => PRIORITY[p.source] === best);
    const ids = [...new Set(top.map((p) => p.entity))];
    if (ids.length > 1) {
      dropped.push({ surface: top[0].surface, entities: ids.sort(), reason: 'shared by several entities' });
      continue;
    }
    // Keep the strongest pattern for the entity.
    const p = top.sort((a, b) => Number(a.weak) - Number(b.weak))[0];
    const first = p.tokens[0];
    const arr = index.get(first) ?? [];
    arr.push(p);
    index.set(first, arr);
    void key;
  }
  for (const arr of index.values()) arr.sort((a, b) => b.tokens.length - a.tokens.length || PRIORITY[a.source] - PRIORITY[b.source]);
  dropped.sort((a, b) => a.surface.localeCompare(b.surface));
  const given = new Map(entities.filter((e) => e.kind === 'person').map((e) => [e.id, tokenize(e.labels.en).slice(0, -1).map((t) => t.norm)]));
  return { index, given, kinds, iso2, dropped };
}

export interface Mention {
  entity: string;
  surface: string;
  source: Source;
  field: 'title' | 'detail';
  /** Token offset in the field. */
  at: number;
  weak: boolean;
}

function matchField(m: Matcher, text: string, field: Mention['field']): Mention[] {
  const toks = tokenize(text);
  const out: Mention[] = [];
  for (let i = 0; i < toks.length; ) {
    const cands = m.index.get(toks[i].norm);
    let hit: Pattern | null = null;
    if (cands) {
      for (const p of cands) {
        const n = p.tokens.length;
        if (i + n > toks.length) continue;
        let ok = true;
        for (let k = 0; k < n && ok; k++) if (toks[i + k].norm !== p.tokens[k]) ok = false;
        if (!ok) continue;
        // Contiguity: the matched tokens must not span a sentence break.
        const span = text.length ? fold(text).slice(toks[i].start, toks[i + n - 1].start + toks[i + n - 1].raw.length) : '';
        if (/[.!?;:]\s/.test(span)) continue;
        if (p.caseRule === 'exact' && !p.rawTokens.every((r, k) => toks[i + k].raw === r)) continue;
        if (p.caseRule === 'cap' && !/^\p{Lu}/u.test(toks[i].raw)) continue;
        const kind = m.kinds.get(p.entity);
        if (kind === 'state' && i > 0 && toks[i - 1].raw === 'New') continue;
        const prev = toks[i - 1];
        const next = toks[i + n];
        const capWord = (t?: Token) => !!t && /^\p{Lu}/u.test(t.raw) && !NOT_NAMES.has(t.norm);
        const afterBreak = !prev || /[.!?:;—–-]\s*$/.test(fold(text).slice(prev.start + prev.raw.length, toks[i].start));
        // "Frank Rubio", "Melania Trump": a first name that is not this person's makes it someone else.
        if (field === 'detail' && kind === 'person' && n === 1 && capWord(prev) && !afterBreak && !TITLE_WORDS.has(prev.norm) && !NON_NAME_WORDS.has(prev.norm)) {
          const given = (m.given.get(p.entity) ?? []);
          if (!given.includes(prev.norm)) continue;
        }
        if (next && /^\p{Lu}/u.test(next.raw) && MEDIA_WORDS.has(next.norm)) continue;
        if ((kind === 'state' || kind === 'place') && prev?.norm === 'of' && i >= 2 && OF_INSTITUTION.has(toks[i - 2].norm) && /^\p{Lu}/u.test(toks[i - 2].raw)) continue;
        if (/^-class\b/i.test(fold(text).slice(toks[i + n - 1].start + toks[i + n - 1].raw.length))) continue;
        if (kind === 'place') {
          if (next && ORG_NOUNS.has(next.norm) && /^\p{Lu}/u.test(next.raw)) continue;
          // In running text a place followed by a name is part of that name ("Middle East Eye"),
          // and one preceded by a name is a surname ("Manuel Guerrero").
          if (field === 'detail' && capWord(next)) continue;
          if (field === 'detail' && n === 1 && capWord(prev) && !afterBreak && !TITLE_WORDS.has(prev.norm) && !NON_NAME_WORDS.has(prev.norm)) continue;
        }
        // "Mauricio Pochettino": another language's name for a state or place, followed by a name.
        if (field === 'detail' && n === 1 && !p.english && (kind === 'state' || kind === 'place') && capWord(next)) continue;
        // "Georgia", "Jordan", "Chad" next to another capitalised word are part of a longer name.
        if (p.weak && p.source !== 'surname' && ((!afterBreak && capWord(prev)) || capWord(next))) continue;
        hit = p;
        break;
      }
    }
    if (hit) {
      out.push({ entity: hit.entity, surface: toks.slice(i, i + hit.tokens.length).map((t) => t.raw).join(' '), source: hit.source, field, at: i, weak: hit.weak });
      i += hit.tokens.length;
    } else i++;
  }
  return out;
}

export interface Extraction {
  entities: string[];
  /** Entity named first in the title, when it opens the title. */
  agent?: string;
  mentions: Mention[];
}

/**
 * Entities of one event. `trackerCountry` (ISO alpha-2) corroborates a
 * weak state name ("Georgia" in a Georgia tracker).
 */
export function extractEntities(m: Matcher, ev: { title: string; detail: string }, trackerCountry?: string): Extraction {
  const all = [...matchField(m, ev.title, 'title'), ...matchField(m, ev.detail, 'detail')];
  const strong = new Set(all.filter((x) => !x.weak).map((x) => x.entity));
  const kept = all.filter((x) => {
    if (!x.weak) return true;
    if (strong.has(x.entity)) return true;
    if (x.source !== 'surname' && trackerCountry && m.iso2.get(x.entity) === trackerCountry.toUpperCase()) return true;
    return false;
  });
  const entities: string[] = [];
  for (const x of kept) if (!entities.includes(x.entity)) entities.push(x.entity);
  const firstTitle = kept.find((x) => x.field === 'title');
  const agent = firstTitle && firstTitle.at === 0 && m.kinds.get(firstTitle.entity) !== 'place' ? firstTitle.entity : undefined;
  return { entities, ...(agent ? { agent } : {}), mentions: kept };
}

/**
 * One-word forms the corpus mostly writes in lowercase: counted on detail
 * text, ignoring the first word of each sentence.
 */
export function lowercaseDominant(texts: string[]): Set<string> {
  const lower = new Map<string, number>();
  const upper = new Map<string, number>();
  for (const t of texts) {
    const f = fold(t);
    for (const m of f.matchAll(/(?<![.!?]\s)(?<=\s)[\p{L}]+/gu)) {
      const w = m[0];
      const n = w.toLowerCase();
      const target = /^\p{Lu}/u.test(w) ? upper : lower;
      target.set(n, (target.get(n) ?? 0) + 1);
    }
  }
  const out = new Set<string>();
  for (const [w, l] of lower) if (l > (upper.get(w) ?? 0)) out.add(w);
  return out;
}
