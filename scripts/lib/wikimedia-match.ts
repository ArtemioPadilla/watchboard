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
 * It is lexical, so it misses a wrong picture whose article shares a rare
 * word with the event (Great Wall Motor for the Great Green Wall, Battle of
 * the Bulge for Stalingrad: "battle" is common but not worthless). Tuned on
 * one hand-labelled sample and measured on another (December 2026: 27 of 29
 * flagged pictures really were wrong).
 *
 * Pure: no I/O.
 */

/** Below this idf-weighted share of the candidate's words found in the event, it is a mismatch. */
export const COVERAGE_MIN = 0.3;
/** An article year this far from the event's year is a different event. */
export const YEAR_GAP_MAX = 12;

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
  /** idf-weighted share of the article title's words found in the event. */
  articleCoverage: number;
  /** Same over article title + file name. */
  combinedCoverage: number;
  /** Same over the file name alone (a right picture on an oddly named article: a painter's page for a battle painting). */
  fileCoverage: number;
  /** Human-readable reason when suspect. */
  reason?: string;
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
  return { suspect: false, articleCoverage, combinedCoverage, fileCoverage };
}
