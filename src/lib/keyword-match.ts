import type { TrackerConfig } from './tracker-config';
import type { Candidate } from '../../scripts/hourly-types';
import { COUNTRY_ALIASES, COUNTRY_NAMES } from './country-names';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'as', 'by', 'is', 'was', 'are', 'be', 'been', 'has', 'have',
]);

/** Tokens this common across the active corpus are stripped from indices —
 *  they're tracker-name boilerplate ("history", "tracker", "war", "2025") and
 *  match almost any headline. Tuned against the actual tracker corpus. */
const COMMON_DF_RATIO = 0.05;

/** Tokens appearing in more trackers than this fraction (but still kept) are
 *  treated as "common" hits at scoring time — they contribute marginally,
 *  preventing geographic boilerplate from manufacturing high scores. */
const SPECIFIC_DF_RATIO = 0.025;

/** Minimum corpus size before df ratios apply. Below this, every kept token
 *  is treated as specific (the matcher behaves like single-tracker mode). */
const MIN_CORPUS_FOR_DF = 4;

/** Phrases under this token count are too short to be discriminative on their
 *  own ("United States", "Elon Musk", "Mexico City") and produce false
 *  positives on geographic mentions. They still seed token hits, but don't
 *  trigger the phrase bonus. */
const MIN_PHRASE_TOKENS = 3;

const TIER_MULT: Record<NonNullable<Candidate['sourceTier']> | 'unknown', number> = {
  1: 1.0,
  2: 0.95,
  3: 0.85,
  unknown: 0.75,
};

/**
 * Action thresholds on the deterministic score. One place, three consumers:
 * the light scan (post / queue / discard), the alerts severity mapping and
 * the audit page. Shared so they cannot drift.
 */
export const HIGH_THRESHOLD = 0.85;
/**
 * Defer threshold is intentionally low — the matcher discards aggressively,
 * and even single-hit borderline cases should reach the heavy scan's AI
 * triage rather than being lost. The substance gate keeps direct posts
 * strict; the deferred queue is the heavy scan's input, not a publish channel.
 */
export const MODERATE_THRESHOLD = 0.25;

export interface KeywordIndex {
  trackerSlug: string;
  /** All tokens drawn from keywords + searchContext. */
  tokens: Set<string>;
  /** Multi-word phrases (>= MIN_PHRASE_TOKENS tokens). */
  phrases: string[];
  /**
   * The tracker's own entity names, taken from its slug ("venezuela",
   * "sheinbaum", "gaza", "mh17"), plus the other-language names of a country
   * anchor. See slugAnchors().
   */
  anchors: Set<string>;
  /** Alphanumeric designators in the index ("mh17"). See conflictingCode(). */
  codes: Set<string>;
}

export interface ScoreDetail {
  score: number;
  /**
   * Distinct title tokens that hit a low-DF (specific) tracker token, not
   * counting the words already counted in anchorHits.
   */
  specificHits: number;
  /** Distinct title tokens that hit a higher-DF (common) tracker token. */
  commonHits: number;
  /** Number of long phrases from the index that appear in the title. */
  phraseHits: number;
  /**
   * Distinct anchors (the tracker's own entity names) the title names as a
   * proper noun. Optional so callers that build a detail by hand keep working.
   */
  anchorHits?: number;
  /** The title reports an event (deaths, strikes, arrests, a launch...). */
  event?: boolean;
  /** The title is an explainer, analysis, video, live blog or guide. */
  feature?: boolean;
}

/**
 * Strip diacritics so "Peña" and "pena", "México" and "mexico", "Calderón"
 * and "calderon" are the same token. Spanish feeds and English tags spell the
 * same names both ways: without folding, "Paraguay's Peña resigns" matched
 * the "Peña Nieto" tag of pena-nieto-presidency and missed the
 * "santiago-pena" tag of paraguay-pena-impeachment.
 */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function tokenize(text: string): string[] {
  return fold(text)
    .toLowerCase()
    .replace(/[^a-z0-9\sÀ-ſ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/* ------------------------------------------------------------------ */
/* Anchors: a tracker's own entity names                               */
/* ------------------------------------------------------------------ */

/**
 * Slug words that name a kind of story, not an entity. Everything else in a
 * slug is the tracker's subject: "venezuela", "sheinbaum", "gaza", "mh17".
 * "trump" is here on purpose: it is in a large share of all headlines, and
 * an anchor with an event word is enough to queue a candidate.
 */
const ANCHOR_GENERIC = new Set([
  'africa', 'airspace', 'americas', 'asia', 'attack', 'battery', 'border',
  'breakthroughs', 'cancer', 'civil', 'cleanup', 'climate', 'collapse',
  'conflict', 'conquest', 'crises', 'crisis', 'defense', 'digital', 'disaster',
  'disasters', 'disclosure', 'drought', 'earthquake', 'energy', 'escalation',
  'europe', 'european', 'food', 'fragmentation', 'fuel', 'fusion', 'gene',
  'global', 'good', 'health', 'history', 'horn', 'impeachment', 'inclusion',
  'incursions', 'independence', 'insurgency', 'interventions', 'kingdom',
  'narco', 'nino', 'north', 'ocean', 'october', 'outbreak', 'pact',
  'pandemic', 'peace', 'political', 'presidencies', 'presidency', 'processes',
  'quantum', 'recession', 'recovery', 'reforestation', 'resurgence',
  'revolution', 'risk', 'rupture', 'russian', 'security', 'september',
  'shootdown', 'solutions', 'south', 'southeast', 'species', 'states', 'super',
  'tech', 'tensions', 'theory', 'therapy', 'trade', 'transition', 'trump',
  'union', 'united', 'uprising', 'world', 'youth',
]);

/** A slug word shared by more trackers than this names a family, not one subject. */
const MAX_ANCHOR_SLUG_DF = 3;

/** Single-word country names (English, folded) → their single-word aliases. */
const COUNTRY_ALIAS_TOKENS: Map<string, string[]> = (() => {
  const out = new Map<string, string[]>();
  for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
    const names = [name, ...(COUNTRY_ALIASES[code] ?? [])]
      .map((n) => fold(n).toLowerCase())
      // Four letters at least: "Irã" folds to "ira", which is not Iran.
      .filter((n) => /^[a-z]{4,}$/.test(n));
    for (const n of names) out.set(n, [...new Set([...(out.get(n) ?? []), ...names])]);
  }
  return out;
})();

/**
 * Countries that tracker tags name but country-names.ts (a table of the
 * countries trackers are *about*) does not list.
 */
const EXTRA_COUNTRY_WORDS = [
  'italy', 'portugal', 'greece', 'romania', 'netherlands', 'belgium', 'switzerland',
  'austria', 'sweden', 'norway', 'denmark', 'finland', 'ireland', 'poland', 'hungary',
  'czechia', 'slovakia', 'serbia', 'croatia', 'bulgaria', 'kosovo', 'turkey', 'canada',
  'australia', 'morocco', 'algeria', 'tunisia', 'kenya', 'uganda', 'rwanda', 'tanzania',
  'eritrea', 'niger', 'chad', 'qatar', 'kuwait', 'oman', 'jordan', 'bahrain', 'emirates',
  'uruguay', 'paraguay', 'peru', 'ecuador', 'guatemala', 'honduras', 'nicaragua',
  'panama', 'thailand', 'cambodia', 'malaysia', 'singapore', 'bangladesh', 'nepal',
  'moldova', 'lithuania', 'latvia', 'estonia', 'britain',
];

/** Every single-word country name we know, folded. Geography, not subject. */
const COUNTRY_TOKENS = new Set([...COUNTRY_ALIAS_TOKENS.keys(), ...EXTRA_COUNTRY_WORDS]);

function slugWords(slug: string): string[] {
  return slug
    .toLowerCase()
    .split('-')
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !ANCHOR_GENERIC.has(w));
}

/** Anchors for one slug; `slugDf` (word → number of slugs) drops shared words. */
function slugAnchors(slug: string, slugDf?: Map<string, number>): Set<string> {
  const out = new Set<string>();
  for (const w of slugWords(slug)) {
    if (slugDf && (slugDf.get(w) ?? 0) > MAX_ANCHOR_SLUG_DF) continue;
    out.add(w);
    for (const alias of COUNTRY_ALIAS_TOKENS.get(w) ?? []) out.add(alias);
  }
  return out;
}

/**
 * Words the title writes as a proper noun (initial capital), folded and
 * lowercased. Three-letter words count only in capitals ("ICE", "BTS", not
 * "ice"), the case that made "who" match the WHO before the substance gate.
 */
function properNouns(title: string): Set<string> {
  const out = new Set<string>();
  for (const w of fold(title).split(/[^A-Za-z0-9]+/)) {
    if (w.length < 3 || !/^[A-Z]/.test(w)) continue;
    if (w.length === 3 && w !== w.toUpperCase()) continue;
    out.add(w.toLowerCase());
  }
  return out;
}

const DEMONYM_SUFFIXES = new Set(['', 'n', 'an', 'ian', 'ean', 'i', 'ese', 'ns', 'ans', 'ians', 'eans', 'is']);

/**
 * "venezuelan" names Venezuela, "ukrainian" Ukraine, "israeli" Israel. The
 * stem drops a final vowel and must stay four letters long, so "pope" never
 * matches "pop" and "india" never matches "indiana".
 */
function namesAnchor(word: string, anchor: string): boolean {
  if (word === anchor) return true;
  const stem = anchor.replace(/[aeo]$/, '');
  if (stem.length < 4 || !word.startsWith(stem)) return false;
  return DEMONYM_SUFFIXES.has(word.slice(stem.length));
}

/* ------------------------------------------------------------------ */
/* Codes: MH17 is not MH370                                            */
/* ------------------------------------------------------------------ */

const CODE_RE = /^([a-z]+)(\d+)$/;

function codesOf(tokens: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const t of tokens) if (CODE_RE.test(t)) out.add(t);
  return out;
}

/**
 * A title naming a sibling designator — same letters, other number — is
 * about a different entity: "MH370 search resumes" is not MH17 news, however
 * many of the words around it ("Malaysia Airlines flight") the MH17 tracker
 * shares. Returns true when the title names such a sibling and not the
 * tracker's own code.
 */
function conflictingCode(titleTokens: Set<string>, codes: Set<string>): boolean {
  if (codes.size === 0) return false;
  for (const own of codes) if (titleTokens.has(own)) return false;
  for (const t of titleTokens) {
    const m = CODE_RE.exec(t);
    if (!m) continue;
    for (const own of codes) {
      const o = CODE_RE.exec(own)!;
      if (o[1] === m[1] && o[2] !== m[2]) return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Event and feature signals                                           */
/* ------------------------------------------------------------------ */

/**
 * Words that report something happening, English and Spanish (the two
 * languages of the scan's feeds; folded, so "explosión" is "explosion"). An alert needs one: a headline naming the
 * tracker's subject three times over ("Pope Leo XIV thanks the faithful at
 * the Vatican") is news about the subject, not breaking news.
 */
const EVENT_WORDS = new Set([
  // violence and casualties
  'kill', 'kills', 'killed', 'killing', 'dead', 'death', 'deaths', 'die', 'dies',
  'died', 'wounded', 'injured', 'injuring', 'attack', 'attacks', 'attacked',
  'strike', 'strikes', 'struck', 'airstrike', 'airstrikes', 'bombing',
  'bombed', 'bombs', 'shelling', 'shelled', 'shot', 'shooting',
  'missile', 'missiles', 'explosion', 'explosions', 'exploded', 'blast',
  'clashes', 'massacre', 'hostage', 'hostages', 'kidnapped', 'invasion',
  'invades', 'invaded', 'coup', 'assassinated', 'executed', 'incursion',
  'intercepted', 'downed',
  // disasters and accidents
  'earthquake', 'quake', 'tsunami', 'eruption', 'flood', 'floods', 'flooding',
  'landslide', 'wildfire', 'wildfires', 'fire', 'crash', 'crashes', 'crashed',
  'collapse', 'collapsed', 'collapses', 'sank', 'sunk',
  // state action
  'arrest', 'arrests', 'arrested', 'detained', 'detains', 'captured',
  'captures', 'seized', 'seizes', 'raid', 'raided', 'raids', 'resigns',
  'resigned', 'impeaches', 'impeached', 'ousted', 'removed', 'elected',
  'wins', 'declares', 'declared', 'emergency', 'evacuate', 'evacuated',
  'evacuation', 'troops', 'deploys', 'deployed', 'ceasefire', 'blockade',
  'launches', 'launched', 'diagnosed', 'hospitalized', 'hospitalised',
  // Spanish
  'muertos', 'muerto', 'muere', 'mueren', 'mata', 'matan', 'asesinado',
  'asesinan', 'ataque', 'ataques', 'atacan', 'bombardeo',
  'sismo', 'terremoto', 'detienen', 'detenido', 'detenida', 'captura',
  'capturan', 'arrestan', 'allanan', 'cateo', 'renuncia', 'destituye',
  'destituido', 'golpe', 'emergencia', 'evacuan', 'secuestro',
  'rehenes', 'heridos', 'balacera', 'enfrentamiento', 'enfrentamientos',
  'derriban', 'incendio',
]);

/**
 * Explainers, analysis, video, live blogs, guides and question headlines.
 * They can be on topic — the heavy scan may still want them — but they are
 * never breaking news, and the audit found them among the alerts ("What is
 * adenocarcinoma? Here's what to know about Pope Leo XIV's...").
 */
const FEATURE_PATTERNS: RegExp[] = [
  /^(?:(?:breaking|new|now|just in|flash|exclusive|scoop)\b[\s:\-–—]*)?(?:watch|video|analysis|opinion|explainer|explained|live|podcast|photos|in pictures|inside|factbox|q&a|timeline|how|why|what|who is|who are|the big picture|guia|analisis|en vivo|en video|claves)\b/i,
  /\b(?:what we know|what to know|here'?s what|why it matters|explained|live updates|in pictures|lo que sabemos|lo que se sabe|esto sigue|minuto a minuto)\b/i,
  /\?/,
  /¿/,
];

function isFeature(title: string): boolean {
  const t = fold(title).trim();
  return FEATURE_PATTERNS.some((re) => re.test(t));
}

function isEvent(titleTokens: Set<string>): boolean {
  for (const t of titleTokens) if (EVENT_WORDS.has(t)) return true;
  return false;
}

/**
 * Factor applied to a score the title cannot back as breaking news (no event
 * word, or an explainer). It keeps every such score under HIGH_THRESHOLD — the
 * top score is 1.0 at tier 1, 0.83 after the factor and 0.84 with the
 * tie-break — so the light scan queues instead of alerting,
 * and the alerts panel shows it as "elevated", not "critical". Being one
 * factor for every tracker, it does not change which tracker ranks first.
 */
const NOT_BREAKING_FACTOR = 0.83;

/** At most this much is added to a score to rank trackers by raw evidence when the rest saturates. */
const TIE_BREAK_WEIGHT = 0.01;

type TrackerLike = Pick<TrackerConfig, 'slug'> & { keywords?: string[]; searchContext?: string };

function rawIndex(tracker: TrackerLike): { tokens: Set<string>; phrases: string[] } {
  const tokens = new Set<string>();
  const phrases: string[] = [];
  const sources: string[] = [];
  if (tracker.keywords?.length) sources.push(...tracker.keywords);
  if (tracker.searchContext) sources.push(tracker.searchContext);
  for (const s of sources) {
    tokenize(s).forEach((t) => tokens.add(t));
    // searchContext is typically a comma/semicolon-separated list of topics.
    // A 10+ token blob never matches a headline verbatim, so split it into
    // segments first — each segment is a realistic candidate phrase.
    for (const segment of s.split(/[,;]/)) {
      const norm = fold(segment.trim().toLowerCase());
      if (norm && tokenize(norm).length >= MIN_PHRASE_TOKENS) phrases.push(norm);
    }
  }
  return { tokens, phrases };
}

/**
 * Build per-tracker indices with corpus-aware document frequency. Tokens
 * appearing in > COMMON_DF_RATIO of trackers are stripped (they're noise);
 * tokens above SPECIFIC_DF_RATIO are kept but flagged "common" at scoring time.
 *
 * Use this in production. The single-tracker buildKeywordIndex() is kept for
 * tests and tools that don't have the full corpus.
 */
export function buildKeywordIndices(trackers: TrackerLike[]): Map<string, KeywordIndex> {
  const raws = new Map<string, { tokens: Set<string>; phrases: string[] }>();
  const df = new Map<string, number>();
  for (const t of trackers) {
    const r = rawIndex(t);
    raws.set(t.slug, r);
    for (const tok of r.tokens) df.set(tok, (df.get(tok) ?? 0) + 1);
  }
  const slugDf = new Map<string, number>();
  for (const t of trackers) {
    for (const w of new Set(slugWords(t.slug))) slugDf.set(w, (slugDf.get(w) ?? 0) + 1);
  }
  const n = trackers.length || 1;
  // Floor at 1 so unique tokens are never stripped, regardless of corpus size.
  const stripAt = Math.max(1, n * COMMON_DF_RATIO);
  const out = new Map<string, KeywordIndex>();
  for (const t of trackers) {
    const r = raws.get(t.slug)!;
    const filtered = new Set<string>();
    for (const tok of r.tokens) {
      if ((df.get(tok) ?? 0) <= stripAt) filtered.add(tok);
    }
    out.set(t.slug, {
      trackerSlug: t.slug,
      tokens: filtered,
      phrases: r.phrases,
      anchors: slugAnchors(t.slug, slugDf),
      codes: codesOf(r.tokens),
    });
  }
  // Stash df on the map itself so scoreCandidate can resolve specific vs common
  (out as unknown as { __df: Map<string, number>; __n: number }).__df = df;
  (out as unknown as { __df: Map<string, number>; __n: number }).__n = n;
  return out;
}

/**
 * Build a single-tracker index. NO corpus awareness — every kept token is
 * treated as specific. Use buildKeywordIndices() in production.
 */
export function buildKeywordIndex(tracker: TrackerLike): KeywordIndex {
  const r = rawIndex(tracker);
  return {
    trackerSlug: tracker.slug,
    tokens: r.tokens,
    phrases: r.phrases,
    anchors: slugAnchors(tracker.slug),
    codes: codesOf(r.tokens),
  };
}

interface TitleFeatures { distinct: Set<string>; event: boolean; feature: boolean; proper: string[] }

/**
 * Everything about a title that does not depend on the tracker. The light
 * scan scores each candidate against every tracker in a row, so one cached
 * entry saves recomputing it ~120 times.
 */
let lastTitle: { title: string; features: TitleFeatures } | null = null;
function titleFeatures(title: string): TitleFeatures {
  if (lastTitle?.title === title) return lastTitle.features;
  const distinct = new Set(tokenize(title));
  const features = {
    distinct,
    event: isEvent(distinct),
    feature: isFeature(title),
    proper: [...properNouns(title)],
  };
  lastTitle = { title, features };
  return features;
}

/**
 * Score a candidate against a tracker index. Returns a ScoreDetail so callers
 * can route on substance (specificHits, phraseHits, anchorHits), not just the
 * scalar score. Empty indices return zero unconditionally.
 *
 *   hits   = specificHits + min(2, anchorHits) + (anchorHits > 0 && event ? 1 : 0)
 *   match  = min(1, min(1, hits / 3) + min(1, phraseHits) * 0.3 + min(1, commonHits / 4) * 0.1)
 *   base   = match * tierMult * (breaking ? 1 : NOT_BREAKING_FACTOR)
 *   score  = base + up to TIE_BREAK_WEIGHT for raw evidence (0 when base is 0)
 *
 * where `breaking` = the title has an event word and is not a feature.
 *
 * - Country names are geography, not subject: when every specific hit is a
 *   country name and the title names no anchor, the hits count as common.
 *   "Portugal draw Netherlands in Nations League, Spain meet France" hit
 *   three tags of europe-climate-crisis-2026 and alerted at 0.95.
 * - A title naming a sibling code of the tracker's own ("MH370" against
 *   "mh17") scores zero for that tracker.
 *
 * Tier weight is multiplicative: a candidate with no matched tokens scores 0,
 * not the tier floor. Common tokens (high DF) contribute marginally so that
 * long lists of generic terms can't manufacture a high score.
 */
export function scoreCandidateDetailed(
  candidate: Candidate,
  index: KeywordIndex,
  corpus?: Map<string, KeywordIndex>,
): ScoreDetail {
  const zero: ScoreDetail = { score: 0, specificHits: 0, commonHits: 0, phraseHits: 0, anchorHits: 0 };
  const anchors = index.anchors ?? new Set<string>();
  if (index.tokens.size === 0 && index.phrases.length === 0 && anchors.size === 0) return zero;
  const { distinct, event, feature, proper } = titleFeatures(candidate.title);
  if (distinct.size === 0) return zero;
  if (conflictingCode(distinct, index.codes ?? new Set())) return { ...zero, event, feature };

  const cdf = (corpus as unknown as { __df?: Map<string, number>; __n?: number } | undefined);
  const df = cdf?.__df;
  const n = cdf?.__n ?? 0;
  const useDf = !!df && n >= MIN_CORPUS_FOR_DF;
  // Treat any token appearing in at most `specificCutoff` trackers as specific.
  // Floor at 1 so a unique token is always specific even in a tiny corpus.
  const specificCutoff = Math.max(1, Math.floor(n * SPECIFIC_DF_RATIO));

  // Anchors are matched per name, not per word form: "Venezuela" and
  // "Venezuelan" in one title are one anchor hit, and so are a country and
  // its other-language names ("ukraine", "ucrania").
  const named = new Set<string>();
  let anchorHits = 0;
  if (anchors.size > 0) {
    for (const a of anchors) {
      if (named.has(a)) continue;
      if (!proper.some((w) => namesAnchor(w, a))) continue;
      anchorHits++;
      named.add(a);
      for (const alias of COUNTRY_ALIAS_TOKENS.get(a) ?? []) named.add(alias);
    }
  }

  let specificHits = 0;
  let commonHits = 0;
  let geoHits = 0;
  for (const tok of distinct) {
    if (!index.tokens.has(tok)) continue;
    // Already counted as an anchor; a name is one piece of evidence.
    if (named.has(tok)) continue;
    const specific = !useDf || (df!.get(tok) ?? 1) <= specificCutoff;
    if (!specific) { commonHits++; continue; }
    specificHits++;
    if (COUNTRY_TOKENS.has(tok)) geoHits++;
  }

  const titleLower = fold(candidate.title.toLowerCase());
  const phraseHits = index.phrases.reduce(
    (acc, p) => (titleLower.includes(p) ? acc + 1 : acc),
    0,
  );

  if (geoHits > 0 && geoHits === specificHits && anchorHits === 0 && phraseHits === 0) {
    commonHits += specificHits;
    specificHits = 0;
  }

  // 3 hits saturate. Each anchor the title names is a hit (at most two:
  // "Paraguay" and "Peña"), replacing the plain token hit on the same word,
  // and an anchor named alongside an event is one more ("airstrikes on sites
  // in Venezuela"). So anchor + event alone reaches the queue, not an alert:
  // "Yemen's Taiz faces deadly siege" and "Drone attack ... kills 153" look
  // the same to a keyword matcher, and the alert needs one more piece of
  // evidence. Phrases add up to 0.3; common tokens contribute marginally
  // (0.10 cap) so geo boilerplate can't push past the threshold on its own.
  const hits = specificHits + Math.min(2, anchorHits) + (anchorHits > 0 && event ? 1 : 0);
  const match = Math.min(
    1,
    Math.min(1, hits / 3) +
      Math.min(1, phraseHits) * 0.3 +
      Math.min(1, commonHits / 4) * 0.1,
  );

  const tierKey = candidate.sourceTier ?? 'unknown';
  const tierMult = TIER_MULT[tierKey];
  const breaking = event && !feature;

  // Saturated scores tie, and the light scan keeps the first tracker on a
  // tie, which is alphabetical by tracker name: "Enrique Peña Nieto
  // Presidency" took every Paraguay story. Up to 0.01 on top ranks
  // by the evidence itself, so the tracker named twice wins. It only ever
  // adds, so no candidate falls under a threshold it used to clear.
  const evidence = Math.min(1, (specificHits + 2 * anchorHits + phraseHits) / 10);
  const base = match * tierMult * (breaking ? 1 : NOT_BREAKING_FACTOR);

  return {
    score: base > 0 ? Math.min(1, base + evidence * TIE_BREAK_WEIGHT) : 0,
    specificHits,
    commonHits,
    phraseHits,
    anchorHits,
    event,
    feature,
  };
}

/** Back-compat scalar score wrapper. */
export function scoreCandidate(
  candidate: Candidate,
  index: KeywordIndex,
  corpus?: Map<string, KeywordIndex>,
): number {
  return scoreCandidateDetailed(candidate, index, corpus).score;
}

/**
 * Whether a match is backed by enough evidence to route on, independent of the
 * scalar score.
 *
 * A single matched token clears the light scan's defer threshold on its own
 * (0.26 to 0.33 at tier 2). That is not evidence: index tokens are
 * lowercased, so domain acronyms collide with ordinary English words and match
 * headlines that have nothing to do with the tracker ("car" for CAR-T therapy,
 * "who" for the WHO, "system" for a payment system).
 *
 * Two distinct specific tokens, or one specific token plus a long phrase, is
 * the bar. An anchor — the tracker's own name, written as a proper noun —
 * counts as one of the two, and also passes with an event word ("airstrikes
 * on sites in Venezuela"); two anchors ("Paraguay", "Peña") pass alone. An
 * anchor alone does not: "Sheinbaum" or "Gaza" in a headline is a mention,
 * and over the 15k titles of the Oct–Dec triage logs it would have queued 44%
 * more candidates. Both the alert path and the defer path use it.
 */
export function hasSubstance(
  detail: Pick<ScoreDetail, 'specificHits' | 'phraseHits'> & { anchorHits?: number; event?: boolean },
): boolean {
  const anchors = detail.anchorHits ?? 0;
  return (
    detail.specificHits >= 2 ||
    (detail.specificHits >= 1 && detail.phraseHits >= 1) ||
    anchors >= 2 ||
    (anchors >= 1 && (detail.event === true || detail.specificHits >= 1 || detail.phraseHits >= 1))
  );
}

export type RouteDecision = 'alert' | 'queue' | 'discard';

export interface RouteResult {
  decision: RouteDecision;
  /** Best-scoring tracker, '' when nothing scored above zero. */
  tracker: string;
  detail: ScoreDetail;
}

/**
 * The light scan's routing decision as a pure function: pick the
 * best-scoring tracker (the first one wins a tie, so pass the indices in the
 * scan's order), then alert / queue / discard on the thresholds and the
 * substance gate. scripts/hourly-light-scan.ts inlines the same steps; the
 * labelled fixture in tests/fixtures/scan-scoring measures this function.
 */
export function routeCandidate(
  candidate: Candidate,
  indices: Map<string, KeywordIndex>,
): RouteResult {
  let best: ScoreDetail = { score: 0, specificHits: 0, commonHits: 0, phraseHits: 0 };
  let tracker = '';
  for (const [slug, index] of indices) {
    const d = scoreCandidateDetailed(candidate, index, indices);
    if (d.score > best.score) {
      best = d;
      tracker = slug;
    }
  }
  const substance = hasSubstance(best);
  let decision: RouteDecision = 'discard';
  if (tracker && substance && best.score >= HIGH_THRESHOLD) decision = 'alert';
  else if (tracker && substance && best.score >= MODERATE_THRESHOLD) decision = 'queue';
  return { decision, tracker, detail: best };
}
