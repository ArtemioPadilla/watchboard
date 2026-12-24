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
  /**
   * Catalog entities (Wikidata QIDs, ontology ON-04) that count as anchors
   * for this tracker: the focus entities scripts/lib/entity-anchors.ts picks
   * from the tracker's own events (ON-05). Matched against the entities the
   * light scan extracts from the headline, never by a word of their own.
   */
  entityAnchors?: Set<string>;
  /**
   * The tracker is `temporal: "historical"` (a country's deep history, a
   * closed story). routeCandidate never makes it the best tracker of a
   * headline that a live tracker matches on a name it lacks.
   */
  historical?: boolean;
  /**
   * The tracker is frozen (scripts/lib/freezer.ts): still scored, so new
   * coverage can thaw it, but it loses an exact tie to one that is not —
   * the heavy scan drops updates for a frozen tracker, so a story routed
   * there on a tie was lost.
   */
  frozen?: boolean;
  /**
   * The tracker is a country's own tracker (its slug is the country's name:
   * `ukraine`, `iran`, `india`; scripts/self-heal/country-trackers.ts), as
   * opposed to a conflict or event tracker of that country (`ukraine-war`,
   * `iran-conflict`). routeCandidate gives armed-conflict headlines to the
   * latter and domestic politics to the former when both name the country.
   */
  countryTracker?: boolean;
  /** The tracker covers an armed conflict or security crisis (tracker.json domain `conflict` or `security`). */
  conflictTracker?: boolean;
  /** The slug words that are anchors (`anchors` without other-language names). */
  anchorWords?: string[];
}

/**
 * A catalog entity a headline names, as scripts/lib/entity-anchors.ts
 * extracts it: the entity id and the words the title wrote it with.
 */
export interface TitleEntity {
  id: string;
  surface: string;
  /** A place: evidence for a tracker, but not somebody two trackers share a story through. */
  place?: true;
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
  /** Entity anchors of this tracker the title names (TitleEntity ids), in title order. */
  entities?: string[];
  /**
   * How many of `anchorHits` are entity anchors the tracker's own tags and
   * searchContext do not name (weaker evidence; see hasSubstance).
   */
  looseHits?: number;
  /** Slug anchors the title names (canonical form), for routeCandidate. */
  named?: string[];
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

/**
 * For a tracker named after one half of a divided name (south-korea): which
 * half a title writes. "North Korea fires ballistic missiles, Seoul says" is
 * not South Korea's story, though both slugs share the word. Both named count
 * as its own.
 */
function halfNamed(slug: string, anchor: string, title: string): 'own' | 'other' | null {
  const m = /^(north|south)-([a-z]+)$/.exec(slug);
  if (!m || m[2] !== anchor) return null;
  const has = (side: string) => new RegExp(`\\b${side}[ -]${anchor}`, 'i').test(title);
  if (has(m[1])) return 'own';
  return has(m[1] === 'north' ? 'south' : 'north') ? 'other' : null;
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
 * What happens in an armed conflict (folded tokens, English and Spanish). Narrower than
 * EVENT_WORDS on purpose: deaths, explosions and accidents happen in peace
 * too ("India coal mine explosion" is no news for india-pakistan-conflict),
 * and so do drones ("Escaped tiger in India captured after a search with
 * drones and elephants").
 */
const CONFLICT_WORDS = new Set([
  'war', 'wars', 'wartime', 'invasion', 'invade', 'invades', 'invaded', 'attack', 'attacks', 'attacked',
  'strike', 'strikes', 'struck', 'airstrike', 'airstrikes', 'missile', 'missiles',
  'bomb', 'bombs', 'bombing', 'bombed', 'shelling', 'shelled', 'artillery', 'frontline', 'front',
  'ceasefire', 'truce', 'offensive', 'fighting',
  'hostage', 'hostages', 'warplanes', 'intercepted', 'intercepts', 'downed', 'downs', 'shootdown',
  'peacekeepers', 'peacekeeper', 'peacekeeping', 'raid', 'raids', 'besiege', 'besieged', 'occupied',
  'guerra', 'ataque', 'ataques', 'bombardeo', 'bombardeos', 'misil', 'misiles', 'combates',
]);

/**
 * Those who fight and what they fight with. They make a headline one of armed
 * conflict only when nothing in it says court or protest (CIVIL_WORDS): "Lebanon
 * judge issues arrest warrant for ex-army chief over Beirut blast" is a
 * matter of justice, and went out as an alert of the 2026 war (2026-12-21).
 */
const FORCE_WORDS = new Set([
  'troops', 'soldiers', 'soldier', 'military', 'army', 'militants', 'militant', 'militia', 'militias',
  'weapons', 'weapon', 'insurgents', 'rebels', 'separatists', 'clashes',
  'commander', 'commanders', 'brigadier',
  'tropas', 'soldados', 'militares', 'ejercito', 'enfrentamientos', 'armas',
]);

/** "Kyiv car bomb kills general", never "general election" or "attorney general". */
const GENERAL_KILLED = /\b(?:kill\w*|dead|dies|died|assassinat\w*)\b.*\bgeneral\b|\bgeneral\b.*\b(?:kill\w*|dead|dies|died|assassinat\w*)\b/;

/** A death told with the person's age, the form of an obituary. */
const OBITUARY = /\b(?:dies|died|dead) (?:at|aged) \d{2,3}\b|\b(?:muere|fallece|murio|fallecio)\b.*\ba los \d{2,3} anos\b/;

/** "Muere Fulano, de 'MasterChef'…": a person's death with no violence in the headline. */
const DEATH_OF_SOMEBODY = /^(?:muere|fallece|murio|fallecio)\s+(?!en\b|al menos\b|un[ao]?\b|\d)/;
const VIOLENT = /\b(?:asesin\w*|baleado|balazos|tiros|tiroteo|disparos|ataque|atentado|enfrentamiento|bombardeo|emboscada|abatido|explosion)\b/;

/** "13 year old Iranian girl invades pitch to hug favourite player" is no invasion. */
const PITCH_INVASION = /\binva\w+ (?:the |la )?(?:pitch|field|court|stage|cancha|escenario)\b|\bpitch inva\w+/;

/**
 * Words of domestic politics, institutions and the economy (folded tokens,
 * English and Spanish): the country's own tracker is their home. Not
 * "president" (every "US President Trump said…" headline has it) nor
 * "resigns" (executives resign too).
 */
const DOMESTIC_WORDS = new Set([
  'parliament', 'parliamentary', 'election', 'elections', 'electoral', 'vote', 'votes', 'voters',
  'ballot', 'referendum', 'cabinet', 'coalition', 'opposition',
  'minister', 'ministers', 'premier', 'budget', 'court', 'judge', 'judges', 'law', 'laws', 'bill',
  'senate', 'congress', 'lawmakers', 'legislature', 'protest', 'protests', 'protesters', 'reform',
  'reforms', 'corruption', 'impeachment', 'governor', 'mayor', 'inflation',
  'economy', 'tax', 'taxes', 'constitution', 'constitutional', 'pardon', 'amnesty', 'party',
  'congreso', 'senado', 'eleccion', 'elecciones', 'gabinete', 'presupuesto', 'reforma', 'corte',
  'juez', 'ley', 'diputados', 'gobernador', 'alcalde', 'protestas',
  'impuestos', 'inflacion', 'economia', 'partido',
]);

/**
 * Courts, police and protest: a country's own business even when soldiers are
 * in the story. French too: France 24 and RFI are among the scan's accounts.
 */
const CIVIL_WORDS = new Set([
  'court', 'judge', 'judges', 'warrant', 'warrants', 'prosecutor', 'prosecutors', 'trial',
  'indicted', 'indicts', 'convicted', 'sentenced', 'arrests', 'arrested', 'inquiry', 'murder', 'verdict',
  'protest', 'protests', 'protesters', 'demonstrate', 'demonstrators',
  'corte', 'juez', 'justicia', 'fiscalia', 'protestas',
  'justice', 'judiciaire', 'juge', 'manifestation',
]);

/** What a headline is about, for the country-vs-conflict routing rule. */
export function headlineKind(title: string): 'conflict' | 'domestic' | 'neutral' {
  const text = fold(title).toLowerCase();
  if (PITCH_INVASION.test(text)) return 'neutral';
  const tokens = [...titleFeatures(title).distinct];
  if (tokens.some((t) => CONFLICT_WORDS.has(t))) return 'conflict';
  if (GENERAL_KILLED.test(text) && !/\b(?:general election|(?:attorney|secretary|solicitor|director)[- ]general)\b/.test(text)) return 'conflict';
  if (tokens.some((t) => CIVIL_WORDS.has(t))) return 'domestic';
  if (tokens.some((t) => FORCE_WORDS.has(t))) return 'conflict';
  return tokens.some((t) => DOMESTIC_WORDS.has(t)) ? 'domestic' : 'neutral';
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

/**
 * Nouns that report an event's size or kind without naming where or who
 * (with EVENT_WORDS): in a tracker's tags they are evidence only when the
 * headline is about the tracker's own place. See `foreignStory`.
 */
const EVENT_NOUNS = new Set([
  'toll', 'casualties', 'victims', 'fatalities', 'survivors', 'rescue', 'rescuers',
  'trapped', 'missing', 'explosives', 'factory', 'plant', 'mine', 'miners', 'blasts',
]);

/**
 * Anchor hits that count toward `hits`: slug anchors alone stop at 2 (the
 * two words of "Saudi Arabia" are one name), and an entity anchor can add a
 * third ("Houthis" in a Saudi Arabia headline), which saturates the match
 * like three specific tokens.
 */
const ANCHOR_CAP = 3;

/** At most this much is added to a score to rank trackers by raw evidence when the rest saturates. */
const TIE_BREAK_WEIGHT = 0.01;

type TrackerLike = Pick<TrackerConfig, 'slug'> & {
  keywords?: string[];
  searchContext?: string;
  /** Entity ids that anchor this tracker (scripts/lib/entity-anchors.ts). */
  focusEntities?: string[];
  /** See KeywordIndex.historical. */
  historical?: boolean;
  /** See KeywordIndex.frozen. Truthy = frozen (tracker.json's marker object works too). */
  frozen?: unknown;
  /** See KeywordIndex.countryTracker. */
  countryTracker?: boolean;
  /** See KeywordIndex.conflictTracker. */
  conflictTracker?: boolean;
};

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
      anchorWords: slugWords(t.slug).filter((w) => (slugDf.get(w) ?? 0) <= MAX_ANCHOR_SLUG_DF),
      codes: codesOf(r.tokens),
      ...(t.focusEntities?.length ? { entityAnchors: new Set(t.focusEntities) } : {}),
      ...(t.historical ? { historical: true } : {}),
      ...(t.frozen ? { frozen: true } : {}),
      ...(t.countryTracker ? { countryTracker: true } : {}),
      ...(t.conflictTracker ? { conflictTracker: true } : {}),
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
    anchorWords: slugWords(tracker.slug),
    codes: codesOf(r.tokens),
    ...(tracker.focusEntities?.length ? { entityAnchors: new Set(tracker.focusEntities) } : {}),
    ...(tracker.historical ? { historical: true } : {}),
    ...(tracker.frozen ? { frozen: true } : {}),
    ...(tracker.countryTracker ? { countryTracker: true } : {}),
    ...(tracker.conflictTracker ? { conflictTracker: true } : {}),
  };
}

interface TitleFeatures { distinct: Set<string>; event: boolean; feature: boolean; proper: string[]; countries: Set<string> }

/**
 * Everything about a title that does not depend on the tracker. The light
 * scan scores each candidate against every tracker in a row, so one cached
 * entry saves recomputing it ~120 times.
 */
function countriesNamed(text: string): Set<string> {
  const proper = [...properNouns(text)];
  return new Set([...COUNTRY_TOKENS].filter((c) => proper.some((w) => namesAnchor(w, c))));
}

/**
 * The words a headline is routed by. Google News ends every title with the
 * outlet's name; a country in it says where the paper is, not where the story
 * is, once the headline names another: "Three Russian workers die at
 * Bangladesh nuclear plant… - The Times of India" was an alert of india. With
 * no country in the headline the outlet's stays: "…protest blocks Tel Aviv
 * highway - The Times of Israel" is a story of Israel.
 */
export function routingTitle(c: Pick<Candidate, 'title' | 'source'>): string {
  if (!/^google-news/.test(c.source ?? '')) return c.title;
  const m = /^(.+?)\s+[-–—]\s+([^-–—]{2,60})$/.exec(c.title);
  if (!m) return c.title;
  const own = countriesNamed(m[1]);
  const outlet = countriesNamed(m[2]);
  return own.size > 0 && [...outlet].some((x) => !own.has(x)) ? m[1] : c.title;
}

let lastTitle: { title: string; features: TitleFeatures } | null = null;
function titleFeatures(title: string): TitleFeatures {
  if (lastTitle?.title === title) return lastTitle.features;
  const distinct = new Set(tokenize(title));
  const proper = [...properNouns(title)];
  const countries = countriesNamed(title);
  const features = {
    distinct,
    event: isEvent(distinct),
    feature: isFeature(title),
    proper,
    countries,
  };
  lastTitle = { title, features };
  return features;
}

/**
 * Score a candidate against a tracker index. Returns a ScoreDetail so callers
 * can route on substance (specificHits, phraseHits, anchorHits), not just the
 * scalar score. Empty indices return zero unconditionally.
 *
 *   hits   = specificHits + min(3, min(2, slugAnchors) + entityAnchors) + (anchorHits > 0 && event ? 1 : 0)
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
 * - Entity anchors (ontology ON-11): each focus entity of the tracker that
 *   `titleEntities` names is one more anchor, like a slug anchor ("Hamas",
 *   "Nicolás Maduro", "Rapid Support Forces"); its words no longer count as
 *   plain token hits, and an entity whose words a slug anchor already
 *   counted adds nothing. Without `titleEntities` the score is what it was.
 *
 * Tier weight is multiplicative: a candidate with no matched tokens scores 0,
 * not the tier floor. Common tokens (high DF) contribute marginally so that
 * long lists of generic terms can't manufacture a high score.
 */
export function scoreCandidateDetailed(
  candidate: Candidate,
  index: KeywordIndex,
  corpus?: Map<string, KeywordIndex>,
  titleEntities?: readonly TitleEntity[],
): ScoreDetail {
  const zero: ScoreDetail = { score: 0, specificHits: 0, commonHits: 0, phraseHits: 0, anchorHits: 0 };
  const anchors = index.anchors ?? new Set<string>();
  const entityAnchors = index.entityAnchors;
  if (index.tokens.size === 0 && index.phrases.length === 0 && anchors.size === 0 && !entityAnchors?.size) return zero;
  const title = routingTitle(candidate);
  const { distinct, event, feature, proper, countries } = titleFeatures(title);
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
      const half = halfNamed(index.trackerSlug, a, title);
      if (half === 'other') continue;
      // "North Korea" is two words of one name, like "Saudi Arabia": two hits.
      anchorHits += half === 'own' ? 2 : 1;
      named.add(a);
      for (const alias of COUNTRY_ALIAS_TOKENS.get(a) ?? []) named.add(alias);
    }
  }

  // Entity anchors add only the evidence the tracker's own words did not
  // already give. An entity whose words a slug anchor counted ("Gaza City"
  // after gaza-war's "gaza") or that the tracker's tags name as specific
  // tokens ("Kim Jong Un": "kim", "jong" for north-korea) adds nothing; any
  // other is one anchor hit, replacing the common-token hits of its words.
  // Every one is reported in `entities`, so routing can reach the other
  // trackers it anchors.
  const isSpecific = (tok: string): boolean => !useDf || (df!.get(tok) ?? 1) <= specificCutoff;
  const entities: string[] = [];
  let entityHits = 0;
  // Entity anchors none of whose words the tracker's tags and searchContext
  // contain ("Nasdaq" for global-recession-risk): weaker, see hasSubstance.
  let looseHits = 0;
  if (entityAnchors?.size && titleEntities?.length) {
    for (const te of titleEntities) {
      if (!entityAnchors.has(te.id) || entities.includes(te.id)) continue;
      entities.push(te.id);
      const words = tokenize(te.surface);
      if (words.some((w) => named.has(w) || (index.tokens.has(w) && isSpecific(w)))) continue;
      for (const w of words) named.add(w);
      entityHits++;
      if (!words.some((w) => index.tokens.has(w))) looseHits++;
    }
  }

  // Another country's story: the title names a country, the tracker is about
  // a country (one of its slug anchors), the title names none of the
  // tracker's anchors or entities, and the tracker matches it only on words
  // that report what happened ("death", "toll", "explosion"). Those say
  // nothing about where: they put "Death toll rises to 33 in India coal mine
  // explosion" on the Serbia explosives-factory tracker as an alert
  // (2026-12-17). They then count as common. A tracker with one word of its
  // own subject ("Houthi" for yemen-conflict) keeps them.
  const ownCountries = [...anchors].filter((a) => COUNTRY_TOKENS.has(a));
  const isEventTok = (tok: string) => EVENT_WORDS.has(tok) || EVENT_NOUNS.has(tok);
  const foreignStory =
    countries.size > 0 && ownCountries.length > 0 && anchorHits === 0 && entityHits === 0 &&
    ![...distinct].some((tok) => index.tokens.has(tok) && !named.has(tok) && !isEventTok(tok) && isSpecific(tok));

  let specificHits = 0;
  let commonHits = 0;
  let geoHits = 0;
  for (const tok of distinct) {
    if (!index.tokens.has(tok)) continue;
    // Already counted as an anchor; a name is one piece of evidence.
    if (named.has(tok)) continue;
    if (foreignStory && isEventTok(tok)) { commonHits++; continue; }
    const specific = !useDf || (df!.get(tok) ?? 1) <= specificCutoff;
    if (!specific) { commonHits++; continue; }
    specificHits++;
    if (COUNTRY_TOKENS.has(tok)) geoHits++;
  }

  const titleLower = fold(title.toLowerCase());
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
  const slugHits = anchorHits;
  anchorHits = slugHits + entityHits;
  const hits = specificHits + Math.min(ANCHOR_CAP, Math.min(2, slugHits) + entityHits) + (anchorHits > 0 && event ? 1 : 0);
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
  const evidence = Math.min(1, (specificHits + 2 * (slugHits + entityHits) - looseHits + phraseHits) / 10);
  const base = match * tierMult * (breaking ? 1 : NOT_BREAKING_FACTOR);

  return {
    score: base > 0 ? Math.min(1, base + evidence * TIE_BREAK_WEIGHT) : 0,
    specificHits,
    commonHits,
    phraseHits,
    anchorHits,
    event,
    feature,
    ...(entities.length ? { entities, looseHits } : {}),
    ...(slugHits ? { named: [...anchors].filter((a) => named.has(a)) } : {}),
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
 *
 * An entity anchor (ON-11) that the tracker's own tags and searchContext do
 * not name ("Nasdaq" for global-recession-risk) is a weaker name than the
 * tracker's own: it passes with an event word or a second anchor, not with
 * one plain token. "Nasdaq rallies in tech turnaround" is market chatter,
 * not news. One the tags name ("Elon Musk", tag "Musk") counts in full.
 */
export function hasSubstance(
  detail: Pick<ScoreDetail, 'specificHits' | 'phraseHits'> & { anchorHits?: number; looseHits?: number; event?: boolean },
): boolean {
  const anchors = detail.anchorHits ?? 0;
  const own = anchors - (detail.looseHits ?? 0);
  return (
    detail.specificHits >= 2 ||
    (detail.specificHits >= 1 && detail.phraseHits >= 1) ||
    anchors >= 2 ||
    (anchors >= 1 && detail.event === true) ||
    (own >= 1 && (detail.specificHits >= 1 || detail.phraseHits >= 1))
  );
}

export type RouteDecision = 'alert' | 'queue' | 'discard';

export interface RouteResult {
  decision: RouteDecision;
  /** Best-scoring tracker, '' when nothing scored above zero. */
  tracker: string;
  detail: ScoreDetail;
  /**
   * Other trackers the candidate is queued for (ontology ON-11): those that
   * have an entity the best tracker matched on among their own entity
   * anchors, highest score first. Empty for a discard. The public alert,
   * its cooldown and its dedupe stay with `tracker` alone: one alert per
   * story, however many trackers follow the entity.
   */
  alsoTrackers: string[];
  /**
   * The country trackers among `alsoTrackers` (country fan-out): an
   * alert-level headline that names a country is also queued for the
   * tracker of that country (`israel` beside israel-palestine). Already
   * merged into `alsoTrackers`; listed apart for the audit note.
   */
  countryTrackers: string[];
}

/** At most this many extra trackers per candidate (an anchor entity has at most ANCHOR_MAX_TRACKERS). */
export const MAX_ALSO_TRACKERS = 3;
/** At most this many country trackers added by the country fan-out. */
export const MAX_COUNTRY_TRACKERS = 2;

/**
 * Country fan-out (self-heal, 2026-12-19): an `alert` decision — score at
 * least HIGH_THRESHOLD with substance — that names a country is also queued
 * for that country's tracker, in title order, at most MAX_COUNTRY_TRACKERS,
 * never the best tracker nor one already in `alsoTrackers`. Countries are
 * not entity anchors (they are geography and would route everything to the
 * country trackers); this never chooses the best tracker and never adds an
 * alert: the heavy scan's triage decides whether the story is news for the
 * country tracker too. `countryTrackers` is the caller's list of the country
 * trackers the headline names, in title order (scripts/self-heal/country-trackers.ts),
 * already limited to open, active, unfrozen trackers.
 */
export function countryFanout(
  decision: RouteDecision,
  best: string,
  alsoTrackers: readonly string[],
  countryTrackers: readonly string[] | undefined,
): string[] {
  if (decision !== 'alert' || !countryTrackers?.length) return [];
  const out: string[] = [];
  for (const slug of countryTrackers) {
    if (out.length >= MAX_COUNTRY_TRACKERS) break;
    if (slug === best || alsoTrackers.includes(slug) || out.includes(slug)) continue;
    out.push(slug);
  }
  return out;
}

/**
 * Trackers other than `best` whose entity anchors include one of `entities`,
 * by score (highest first, then in `indices` order).
 */
export function focusTrackersOf(
  entities: readonly string[] | undefined,
  best: string,
  indices: Map<string, KeywordIndex>,
  scores: Map<string, number> = new Map(),
): string[] {
  if (!entities?.length) return [];
  const out: string[] = [];
  for (const [slug, index] of indices) {
    if (slug === best || !index.entityAnchors) continue;
    if (entities.some((id) => index.entityAnchors!.has(id))) out.push(slug);
  }
  const order = new Map(out.map((s, i) => [s, i]));
  return out
    .sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0) || order.get(a)! - order.get(b)!)
    .slice(0, MAX_ALSO_TRACKERS);
}

/** Share of a tracker's slug anchors the title names ("india-pakistan" on an India-only headline: 1/2). */
function namedShare(index: KeywordIndex, d: ScoreDetail): number {
  const words = index.anchorWords ?? [];
  if (!words.length) return 0;
  const named = new Set(d.named ?? []);
  return words.filter((w) => named.has(w)).length / words.length;
}

/**
 * Exact ties (same evidence, same score: "India coal mine blast" names India
 * for india, india-youth-uprising and india-pakistan-conflict alike) used to
 * go to the first tracker in scan order. Now an unfrozen tracker beats a
 * frozen one, then, between two trackers the title names, the one whose
 * slug it names in full beats one it names in part; otherwise the first stays.
 */
function winsTie(index: KeywordIndex, d: ScoreDetail, bestIndex: KeywordIndex | undefined, best: ScoreDetail): boolean {
  if (!bestIndex) return true;
  if (!!index.frozen !== !!bestIndex.frozen) return !index.frozen;
  // Only between two trackers the title routes to by name: a tracker matched
  // on its subject words ("El Niño … flood") keeps a tie against one whose
  // slug a source suffix happens to name ("Fox").
  if (!d.named?.length || !best.named?.length) return false;
  return namedShare(index, d) > namedShare(bestIndex, best);
}

/**
 * The light scan's routing decision as a pure function: pick the
 * best-scoring tracker (the first one wins a tie, so pass the indices in the
 * scan's order), then alert / queue / discard on the thresholds and the
 * substance gate, and list the other trackers that follow an entity the
 * best tracker matched on (`alsoTrackers`, ON-11), plus, for an alert, the
 * country trackers the headline names (`countryFanout`). scripts/hourly-light-scan.ts
 * calls it with the headline's entities (scripts/lib/entity-anchors.ts) and
 * country trackers; the labelled fixture in tests/fixtures/scan-scoring
 * measures this function without the country list, so the best tracker and
 * the decision are the same either way.
 */
export function routeCandidate(
  candidate: Candidate,
  indices: Map<string, KeywordIndex>,
  titleEntities?: readonly TitleEntity[],
  countryTrackers?: readonly string[],
): RouteResult {
  let best: ScoreDetail = { score: 0, specificHits: 0, commonHits: 0, phraseHits: 0 };
  let tracker = '';
  const scores = new Map<string, number>();
  const details = new Map<string, ScoreDetail>();
  for (const [slug, index] of indices) {
    const d = scoreCandidateDetailed(candidate, index, indices, titleEntities);
    scores.set(slug, d.score);
    details.set(slug, d);
    if (d.score > best.score || (d.score > 0 && d.score === best.score && winsTie(index, d, indices.get(tracker), best))) {
      best = d;
      tracker = slug;
    }
  }
  // A historical tracker (a country's deep history) is not the best tracker
  // of a headline that a live tracker with substance matches on a name the
  // historical one does not: "Two UN peacekeepers killed by Israeli artillery
  // fire in southern Syria" belongs to syria, not to the Land of Israel's
  // history, which named only "Israeli" (2026-12-16). The live tracker's own
  // score decides alert or queue. The historical tracker can still get the
  // story as an extra (the country fan-out). Not for domestic politics on a
  // country's own tracker (see below): "Brazilian President Lula said Brazil,
  // Canada and Mexico…" is Brazil's story, not mexico's: one country's
  // tracker never hands a headline to another's unless it is armed conflict.
  const kind = tracker ? headlineKind(routingTitle(candidate)) : 'neutral';
  let switched = false;
  const keepCountry = kind === 'domestic' && !!indices.get(tracker)?.countryTracker;
  if (tracker && !keepCountry && indices.get(tracker)?.historical) {
    const mine = new Set(best.named ?? []);
    let live: { slug: string; d: ScoreDetail } | null = null;
    for (const [slug, index] of indices) {
      if (slug === tracker || index.historical) continue;
      // Another country's own tracker only for armed conflict (where it
      // happened): a country tracker keeps a headline about itself that
      // names a partner ("Brazil, Canada and Mexico launched…").
      if (index.countryTracker && indices.get(tracker)?.countryTracker && kind !== 'conflict') continue;
      const d = details.get(slug)!;
      if (d.score < MODERATE_THRESHOLD || !hasSubstance(d)) continue;
      if (!(d.named ?? []).some((a) => !mine.has(a))) continue;
      if (!live || d.score > live.d.score) live = { slug, d };
    }
    if (live) {
      best = live.d;
      tracker = live.slug;
      switched = true;
    }
  }
  // Country tracker or conflict tracker (2026-12-20): of the 36 alerts of
  // 13–20 Dec, `ukraine` (the country) took two war headlines from
  // ukraine-war on a tie, and `iran` (its deep history) two from
  // iran-conflict. Between trackers whose slugs name the same country,
  // an armed-conflict headline goes to the live conflict tracker (domain
  // conflict or security), and domestic politics to the country's own tracker.
  // The rule changes where a story goes, not whether it alerts: the score is
  // the story's best (both trackers name the same country, and the
  // new one has substance of its own).
  //
  // Since 2026-12-22 (T2) a war headline also leaves the country tracker for a
  // conflict tracker that follows somebody the headline names ("Trump says
  // Russia's Putin has agreed to a holiday ceasefire" → ukraine-war), or that
  // it would alert on its own evidence ("Houthi-run media blames Saudi Arabia
  // for deadly strikes on Yemen's capital" → yemen-conflict). Between several,
  // the one that person or group is most central to: the Houthis come first in
  // yemen-conflict and further down in the Mecca defense pact. Politics goes
  // home the same way ("Eisenkot's cabinet approves…" → israel).
  const bestIdx = tracker ? indices.get(tracker) : undefined;
  if (bestIdx && (kind === 'conflict' ? bestIdx.countryTracker : !switched && kind === 'domestic' && !bestIdx.countryTracker)) {
    // The same country in both slugs (ukraine / ukraine-war).
    const mine = new Set(best.named ?? []);
    const places = new Set(titleEntities?.filter((e) => e.place).map((e) => e.id));
    const who = new Set((best.entities ?? []).filter((id) => !places.has(id)));
    const sharesName = (d: ScoreDetail) => (d.named ?? []).some((x) => mine.has(x));
    const sharesWho = (d: ScoreDetail) => (d.entities ?? []).some((x) => who.has(x));
    const shares = (d: ScoreDetail) => sharesName(d) || sharesWho(d) || (kind === 'conflict' && d.score >= HIGH_THRESHOLD && d.specificHits >= 2);
    /** Smaller is closer: same country, then how high the tracker's focus list has who the headline names. */
    const distance = (slug: string, d: ScoreDetail): number => {
      if (sharesName(d)) return -1;
      const list = [...(indices.get(slug)!.entityAnchors ?? [])];
      return Math.min(Infinity, ...(d.entities ?? []).filter((x) => who.has(x)).map((x) => list.indexOf(x)));
    };
    const closer = (slug: string, d: ScoreDetail, than: { slug: string; d: ScoreDetail }): boolean => {
      const [a, b] = [distance(slug, d), distance(than.slug, than.d)];
      if (a !== b) return a < b;
      // Nobody in common: the words of its own subject decide, not the
      // capital it also follows ("Riyadh" for the Mecca defense pact).
      if (a === Infinity && d.specificHits !== than.d.specificHits) return d.specificHits > than.d.specificHits;
      return d.score > than.d.score;
    };
    let pick: { slug: string; d: ScoreDetail } | null = null;
    for (const [slug, index] of indices) {
      if (slug === tracker || index.frozen) continue;
      if (kind === 'conflict' ? !index.conflictTracker || index.historical : !index.countryTracker) continue;
      const d = details.get(slug)!;
      if (d.score < MODERATE_THRESHOLD || !hasSubstance(d) || !shares(d)) continue;
      if (!pick || closer(slug, d, pick)) pick = { slug, d };
    }
    if (pick) {
      best = { ...pick.d, score: Math.max(pick.d.score, best.score) };
      tracker = pick.slug;
    }
  }
  const substance = hasSubstance(best);
  let decision: RouteDecision = 'discard';
  // "Muere Daniel Betancourth, de 'MasterChef' y 'La Voz Ecuador', a los 46
  // años" is not news of the country's narco conflict: a death with an age on
  // it waits for the heavy scan when all there is for it is a conflict tracker.
  // With or without the age, unless the topic follows whoever died.
  const folded = fold(candidate.title).toLowerCase();
  const obituary = indices.get(tracker)?.conflictTracker === true && (OBITUARY.test(folded) ||
    (DEATH_OF_SOMEBODY.test(folded) && !VIOLENT.test(folded) && !best.entities?.length));
  if (tracker && substance && best.score >= HIGH_THRESHOLD && !obituary) decision = 'alert';
  else if (tracker && substance && best.score >= MODERATE_THRESHOLD) decision = 'queue';
  const alsoTrackers = decision === 'discard' ? [] : focusTrackersOf(best.entities, tracker, indices, scores);
  const countries = countryFanout(decision, tracker, alsoTrackers, countryTrackers);
  return { decision, tracker, detail: best, alsoTrackers: [...alsoTrackers, ...countries], countryTrackers: countries };
}
