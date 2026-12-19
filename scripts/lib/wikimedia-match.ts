/**
 * wikimedia-match.ts — does a Wikipedia/Commons picture found by text search
 * belong to the event it illustrates?
 *
 * scripts/backfill-wikimedia.ts finds pictures for events without a source
 * image by searching Wikipedia for the event title and taking the top
 * article's lead image. When the search misses, the event gets a confident
 * picture of something else: "Italy declares war on Britain and France"
 * (1940) showed the Napoleonic Wars collage, "Battle of Stalingrad" a 1945
 * photo from the Battle of the Bulge, "Sheinbaum's annual report" the Charlie
 * Kirk shooting scene (production audit, December 2026: at least 5 of 25
 * sampled).
 *
 * The check is lexical and offline. The candidate's words are the article
 * title (from the media item's `source` or `url`) and the file name; the
 * event's are its title, detail and tracker name. Each word is weighted by
 * how rare it is across all event titles (inverse document frequency), so
 * "war", "battle" or "united states" agreeing says little and "Stalingrad"
 * or "Sakarya" agreeing says a lot. A picture is a mismatch when none of the
 * article title, the file name, or both together is covered by the event's
 * words above COVERAGE_MIN, or when the article names a year far
 * from the event's.
 *
 * That first rule let through pictures sharing only a common word with the
 * event (round-2 audits, December 2026: Battle of the Bulge for Stalingrad,
 * Great Wall Motor for the Great Green Wall, Somali Civil War for "Sudan
 * Splits", Greenland crisis for Turkey's S-400). Two more rules:
 *  - the candidate's non-generic words (GENERIC_KEYS drops "battle", "war",
 *    "great", "civil"…) must reach DISTINCT_MIN coverage, unless the article
 *    or file names the event's year;
 *  - an article or file naming a country the event does not (while the
 *    event names another) is a mismatch up to FOREIGN_DISTINCT_MAX.
 * Measured on the 1,346 pictures the first rule kept: 41 more flagged, 37
 * of them wrong by hand (90 %); a sample of 20 still kept had 2 wrong.
 * Lexical still: "USS Panay incident" for the 1941 asset freeze, or Palo
 * Alto for the siege of Fort Texas, share enough to pass.
 *
 * Pure: no I/O.
 */

/** Below this idf-weighted share of the candidate's words found in the event, it is a mismatch. */
export const COVERAGE_MIN = 0.3;
/** An article year this far from the event's year is a different event. */
export const YEAR_GAP_MAX = 12;
/**
 * Below this share of the candidate's non-generic words found in the event,
 * it is a mismatch unless the article or file names the event's year
 * ("Battle of the Bulge" on Stalingrad: only "battle" in common).
 */
export const DISTINCT_MIN = 0.2;
/** A candidate naming a country the event does not is a mismatch up to this distinctive coverage. */
export const FOREIGN_DISTINCT_MAX = 0.5;

const STOPWORDS = new Set(
  (
    'the of and in on at to for from by with into over under about after before during between against ' +
    'a an as is are was were be been its it this that these those his her their our your new first second third ' +
    'de la el los las del y en por para con un una al se que le les des du et au aux da do dos das em ' +
    'list timeline history file page image photo picture jpg jpeg png svg gif tif tiff webm ogv pdf cropped crop ' +
    'restored revision edit version portrait official collage scan map locator px present'
  ).split(/\s+/),
);

/** Lower-case, diacritics folded, apostrophes dropped, split on anything that is not a letter or digit. */
export function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // "Dir'iyah", "Scott's": an apostrophe joins, it does not split.
    .replace(/['\u2019]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Comparable key for a word: stopwords, short words and numbers drop out;
 * long words keep their first 6 letters so "Russia"/"Russian",
 * "Ukraine"/"Ukrainian", "Somali"/"Somalia" meet.
 */
export function key(word: string): string | undefined {
  if (word.length < 3 || STOPWORDS.has(word) || /^\d+$/.test(word) || /^\d+(?:st|nd|rd|th|px)$/.test(word)) return undefined;
  const w = word.length > 4 ? word.replace(/s$/, '') : word;
  return w.length > 6 ? w.slice(0, 6) : w;
}

export function keys(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of words(text)) {
    const k = key(w);
    if (k) out.add(k);
  }
  return out;
}

/** Years (1000–2099) written in a text. */
export function years(text: string): number[] {
  return [...text.matchAll(/(?<!\d)(1\d{3}|20\d{2})(?!\d)/g)].map((m) => Number(m[1]));
}

/** Year spans named in a title: "2009–present" → [2009, ∞), "1939–1945" → [1939, 1945], "1945" → [1945, 1945]. */
export function yearSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  const rest = text.replace(/(?<!\d)(1\d{3}|20\d{2})\s*[–—-]\s*(1\d{3}|20\d{2}|present)(?!\d)/gi, (_, a: string, b: string) => {
    spans.push([Number(a), /present/i.test(b) ? Infinity : Number(b)]);
    return ' ';
  });
  for (const y of years(rest)) spans.push([y, y]);
  return spans;
}

function spanGap(year: number, [from, to]: [number, number]): number {
  return year < from ? from - year : year > to ? year - to : 0;
}

/** Document frequency of each key over a corpus of texts (event titles). */
export class DocFreq {
  private readonly df = new Map<string, number>();
  private n = 0;
  add(text: string): void {
    this.n++;
    for (const k of keys(text)) this.df.set(k, (this.df.get(k) ?? 0) + 1);
  }
  idf(k: string): number {
    return Math.log((this.n + 1) / ((this.df.get(k) ?? 0) + 1)) + 1;
  }
  get size(): number {
    return this.n;
  }
}

export interface WikimediaCandidate {
  url?: string;
  source?: string;
  thumbnail?: string;
}

/** True for media written by the text-search backfill: a Wikipedia article (or Commons file) picture. */
export function isSearchBackfilled(m: WikimediaCandidate): boolean {
  if (!m.thumbnail || !/^https:\/\/upload\.wikimedia\.org\//.test(m.thumbnail)) return false;
  return /^(?:Wikipedia|Wikimedia Commons) \/ /.test(m.source ?? '');
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The article title the picture came from ("Battle of the Bulge"), or the Commons file title. */
export function articleTitle(m: WikimediaCandidate): string {
  const fromSource = (m.source ?? '').replace(/^(?:Wikipedia|Wikimedia Commons) \/ /, '');
  const fromUrl = (m.url ?? '').match(/\/wiki\/([^?#]+)/)?.[1] ?? '';
  return safeDecode(fromSource || fromUrl).replace(/_/g, ' ').replace(/^File:/, '').trim();
}

/** The picture's file name without the thumbnail width prefix or extensions ("117th Infantry ... St. Vith 1945"). */
export function fileTitle(thumbnail: string | undefined): string {
  if (!thumbnail) return '';
  const last = thumbnail.split('?')[0].split('/').pop() ?? '';
  return safeDecode(last)
    .replace(/^(?:page\d+-)?\d+px-/, '')
    .replace(/(\.[a-z0-9]{2,4})+$/i, '')
    .replace(/_/g, ' ')
    .replace(/\(\d{6,}\)/g, ' ');
}

export interface EventText {
  title?: string;
  detail?: string;
  year?: string;
  /** Tracker name and slug: "Sudan Conflict sudan-conflict". */
  tracker?: string;
}

export interface MatchVerdict {
  suspect: boolean;
  /**
   * Best idf-weighted share of the non-generic words (GENERIC_KEYS) of the
   * article title, the file name, or both, found in the event's own title
   * and detail; null when neither has a non-generic word.
   */
  distinctCoverage?: number | null;
  /** idf-weighted share of the article title's words found in the event. */
  articleCoverage: number;
  /** Same over article title + file name. */
  combinedCoverage: number;
  /** Same over the file name alone (a right picture on an oddly named article: a painter's page for a battle painting). */
  fileCoverage: number;
  /** Human-readable reason when suspect. */
  reason?: string;
}

/**
 * Keys that name a kind of event or institution, not which one: "Battle of
 * the Bulge" shares only "battle" with "Battle of Stalingrad", "Somali Civil
 * War" only "civil war" with a Sudan event (web audit, round 2). They still
 * count in the coverage above; the distinctive check below ignores them.
 */
export const GENERIC_KEYS = new Set(
  [
    'battle', 'war', 'wars', 'great', 'civil', 'crisis', 'conflict', 'campaign', 'siege', 'invasion', 'attack', 'attacks',
    'offensive', 'massacre', 'protest', 'protests', 'revolution', 'uprising', 'movement', 'election', 'elections', 'referendum',
    'relations', 'history', 'united', 'states', 'state', 'national', 'nation', 'republic', 'government', 'president',
    'presidency', 'prime', 'minister', 'army', 'military', 'forces', 'north', 'south', 'east', 'west', 'northern', 'southern',
    'eastern', 'western', 'central', 'empire', 'kingdom', 'treaty', 'agreement', 'operation', 'incident', 'disaster',
    'program', 'programme', 'party', 'independence', 'occupation', 'coup', 'assassination', 'bombing', 'bombings', 'shooting',
    'anniversary', 'commemorative', 'international', 'world', 'people', 'city', 'province', 'region', 'district', 'river',
    'island', 'islands', 'sea', 'ocean', 'county', 'act', 'law', 'policy', 'reform', 'reforms', 'economy', 'economic',
    'trade', 'deal', 'summit', 'talks', 'peace', 'ceasefire', 'center', 'centre', 'agency', 'ministry', 'council', 'house',
    'court', 'supreme', 'federal', 'royal', 'imperial', 'infantry', 'division', 'regiment', 'troops', 'soldiers', 'killed',
    'deaths', 'death', 'crash', 'fire', 'flood', 'storm', 'outbreak', 'epidemic', 'pandemic', 'vaccine', 'mission', 'launch',
    'space', 'test', 'tests', 'nuclear', 'missile', 'atomic', 'cabinet', 'parliament', 'congress', 'senate', 'front',
  ]
    .map((w) => key(w))
    .filter((k): k is string => !!k),
);

/**
 * Countries and demonyms an article title names (Somali, Greenland): an
 * article about another country than the event's is another story.
 */
const COUNTRY_WORDS: Array<{ country: string; names: Set<string> }> = [
  ['Afghanistan', 'Afghan'], ['Albania', 'Albanian'], ['Algeria', 'Algerian'], ['Angola', 'Angolan'], ['Argentina', 'Argentine', 'Argentinian'],
  ['Armenia', 'Armenian'], ['Australia', 'Australian'], ['Austria', 'Austrian'], ['Azerbaijan', 'Azerbaijani'], ['Bangladesh', 'Bangladeshi'],
  ['Belarus', 'Belarusian'], ['Belgium', 'Belgian'], ['Bolivia', 'Bolivian'], ['Bosnia', 'Bosnian'], ['Brazil', 'Brazilian'], ['Bulgaria', 'Bulgarian'],
  ['Burkina', 'Burkinabe'], ['Cambodia', 'Cambodian'], ['Cameroon', 'Cameroonian'], ['Canada', 'Canadian'], ['Chad', 'Chadian'], ['Chile', 'Chilean'],
  ['China', 'Chinese'], ['Colombia', 'Colombian'], ['Congo', 'Congolese'], ['Croatia', 'Croatian'], ['Cuba', 'Cuban'], ['Cyprus', 'Cypriot'],
  ['Denmark', 'Danish'], ['Ecuador', 'Ecuadorian'], ['Egypt', 'Egyptian'], ['Eritrea', 'Eritrean'], ['Ethiopia', 'Ethiopian'], ['Finland', 'Finnish'],
  ['France', 'French'], ['Georgia', 'Georgian'], ['Germany', 'German'], ['Ghana', 'Ghanaian'], ['Greece', 'Greek'], ['Greenland', 'Greenlandic'],
  ['Guatemala', 'Guatemalan'], ['Haiti', 'Haitian'], ['Honduras', 'Honduran'], ['Hungary', 'Hungarian'], ['India', 'Indian'], ['Indonesia', 'Indonesian'],
  ['Iran', 'Iranian'], ['Iraq', 'Iraqi'], ['Ireland', 'Irish'], ['Israel', 'Israeli'], ['Italy', 'Italian'], ['Japan', 'Japanese'], ['Jordan', 'Jordanian'],
  ['Kazakhstan', 'Kazakh'], ['Kenya', 'Kenyan'], ['Korea', 'Korean'], ['Kosovo', 'Kosovar'], ['Kuwait', 'Kuwaiti'], ['Lebanon', 'Lebanese'], ['Libya', 'Libyan'],
  ['Mali', 'Malian'], ['Mexico', 'Mexican'], ['Moldova', 'Moldovan'], ['Mongolia', 'Mongolian'], ['Morocco', 'Moroccan'], ['Mozambique', 'Mozambican'],
  ['Myanmar', 'Burma', 'Burmese'], ['Nepal', 'Nepali', 'Nepalese'], ['Netherlands', 'Dutch'], ['Nicaragua', 'Nicaraguan'], ['Niger', 'Nigerien'],
  ['Nigeria', 'Nigerian'], ['Norway', 'Norwegian'], ['Pakistan', 'Pakistani'], ['Palestine', 'Palestinian'], ['Panama', 'Panamanian'], ['Peru', 'Peruvian'],
  ['Philippines', 'Filipino', 'Philippine'], ['Poland', 'Polish'], ['Portugal', 'Portuguese'], ['Qatar', 'Qatari'], ['Romania', 'Romanian'],
  ['Russia', 'Russian'], ['Rwanda', 'Rwandan'], ['Saudi', 'Saudi'], ['Senegal', 'Senegalese'], ['Serbia', 'Serbian'], ['Somalia', 'Somali'],
  ['Spain', 'Spanish'], ['Sudan', 'Sudanese'], ['Sweden', 'Swedish'], ['Switzerland', 'Swiss'], ['Syria', 'Syrian'], ['Taiwan', 'Taiwanese'],
  ['Thailand', 'Thai'], ['Tunisia', 'Tunisian'], ['Turkey', 'Turkish', 'Türkiye'], ['Uganda', 'Ugandan'], ['Ukraine', 'Ukrainian'],
  ['Venezuela', 'Venezuelan'], ['Vietnam', 'Vietnamese'], ['Yemen', 'Yemeni'], ['Zimbabwe', 'Zimbabwean'],
].map(([country, ...rest]) => ({ country, names: new Set([country, ...rest].map((w) => words(w).join(' '))) }));

/** Countries a text names, by name or demonym. */
export function countriesNamed(text: string): string[] {
  // Whole words, not the six-letter keys: "Francesca" is not France.
  const ws = new Set(words(text));
  return COUNTRY_WORDS.filter((c) => [...c.names].some((n) => ws.has(n) || ws.has(`${n}s`))).map((c) => c.country);
}

/** Same key, or one a prefix of the other ("peru"/"peruvi", "korea"/"korean"). */
function found(k: string, event: Set<string>): boolean {
  if (event.has(k)) return true;
  if (k.length < 4) return false;
  for (const e of event) if (e.length >= 4 && (e.startsWith(k) || k.startsWith(e))) return true;
  return false;
}

function coverage(cand: Set<string>, event: Set<string>, df: DocFreq): number {
  let total = 0;
  let hit = 0;
  for (const k of cand) {
    const w = df.idf(k);
    total += w;
    if (found(k, event)) hit += w;
  }
  return total === 0 ? 0 : hit / total;
}

/** Event year from its `year` field ("Jun 10, 1940", "1946–present", "988"). */
export function eventYear(year: string | undefined): number | undefined {
  if (!year) return undefined;
  const m = year.match(/(?<!\d)(\d{3,4})(?!\d)/);
  return m ? Number(m[1]) : undefined;
}

const distinct = (ks: Set<string>): Set<string> => new Set([...ks].filter((k) => !GENERIC_KEYS.has(k)));

/** The distinctive-word coverage of a candidate (see MatchVerdict.distinctCoverage). */
export function distinctCoverage(m: WikimediaCandidate, ev: EventText, df: DocFreq): number | null {
  const eventKeys = keys(`${ev.title ?? ''} ${ev.detail ?? ''} ${ev.tracker ?? ''}`);
  const a = distinct(keys(articleTitle(m)));
  const f = distinct(keys(fileTitle(m.thumbnail)));
  const sets = [a, f, new Set([...a, ...f])].filter((x) => x.size > 0);
  return sets.length ? Math.max(...sets.map((x) => coverage(x, eventKeys, df))) : null;
}

/** Countries the article title or file name names that the event (title, detail, tracker) does not, when the event names others. */
export function foreignCountries(m: WikimediaCandidate, ev: EventText): string[] {
  const inArticle = countriesNamed(`${articleTitle(m)} ${fileTitle(m.thumbnail)}`);
  if (!inArticle.length) return [];
  const inEvent = new Set(countriesNamed(`${ev.title ?? ''} ${ev.detail ?? ''} ${ev.tracker ?? ''}`));
  if (!inEvent.size || inArticle.some((c) => inEvent.has(c))) return [];
  return inArticle;
}

export function matchWikimedia(m: WikimediaCandidate, ev: EventText, df: DocFreq): MatchVerdict {
  const article = articleTitle(m);
  const file = fileTitle(m.thumbnail);
  const eventKeys = keys(`${ev.title ?? ''} ${ev.detail ?? ''} ${ev.tracker ?? ''}`);
  const a = keys(article);
  const f = keys(file);
  const af = new Set([...a, ...f]);
  const articleCoverage = coverage(a, eventKeys, df);
  const combinedCoverage = coverage(af, eventKeys, df);
  const fileCoverage = coverage(f, eventKeys, df);
  const best = Math.max(articleCoverage, combinedCoverage, fileCoverage);

  const ey = eventYear(ev.year);
  const articleYears = years(article);
  const spans = yearSpans(article);
  if (ey !== undefined && spans.length > 0 && spans.every((sp) => spanGap(ey, sp) > YEAR_GAP_MAX)) {
    const textYears = years(`${ev.title ?? ''} ${ev.detail ?? ''}`);
    if (!articleYears.some((y) => textYears.includes(y))) {
      return { suspect: true, articleCoverage, combinedCoverage, fileCoverage, reason: `wikimedia-mismatch: article "${article}" is about ${articleYears.join('/')}, event is ${ey}` };
    }
  }
  if (best < COVERAGE_MIN) {
    return {
      suspect: true,
      articleCoverage,
      combinedCoverage,
      fileCoverage,
      reason: `wikimedia-mismatch: article "${article}" shares too little with the event (${Math.round(best * 100)}%)`,
    };
  }
  // Round 2 (web audit, December 2026): words like "battle", "war", "great"
  // carried "Battle of the Bulge" onto Stalingrad and "Somali Civil War" onto
  // a Sudan event. The non-generic words must agree too, unless the article
  // or the file names the event's own year.
  const distinctCov = distinctCoverage(m, ev, df);
  const yearAgrees = ey !== undefined && [...articleYears, ...years(file)].includes(ey);
  const base = { articleCoverage, combinedCoverage, fileCoverage, distinctCoverage: distinctCov };
  if (distinctCov !== null && distinctCov < DISTINCT_MIN && !yearAgrees) {
    return { suspect: true, ...base, reason: `wikimedia-mismatch: article "${article}" shares only generic words with the event (${Math.round(distinctCov * 100)}% of the distinctive ones)` };
  }
  // An article or file about another country ("Somali Civil War", "Great Wall
  // Motor … Hebei, China", "Greenland crisis") than the one the event names.
  const foreign = foreignCountries(m, ev);
  if (foreign.length && distinctCov !== null && distinctCov <= FOREIGN_DISTINCT_MAX) {
    return { suspect: true, ...base, reason: `wikimedia-mismatch: article "${article}" is about ${foreign.join('/')}, which the event does not name` };
  }
  return { suspect: false, ...base };
}
