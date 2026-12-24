/**
 * video-caption.ts — the text that goes out with the daily video briefs.
 *
 * One module for the Bluesky post text and the Telegram caption of both
 * briefs (breaking and progress). The Telegram caption used to be built by
 * ~40 lines of JavaScript inline in daily-video.yml (`node -e "…"`), twice,
 * with no test; the Bluesky text listed every headline in full and cut the
 * last one at 300 graphemes ("• Iran His…", audit 2026-12-14, item 2).
 *
 * Rules (copy standard of the 2026-12-15 round):
 *  - Fit by dropping whole items, never by cutting a word or a sentence.
 *  - Headlines in sentence case: the trackers write Title Case and sometimes
 *    ALL CAPS ("NASA DETAILS BATTERY ENGINEERING…"). `sentenceCase` lowers
 *    the common words and keeps acronyms and proper nouns, deciding with a
 *    lexicon built from the trackers' own prose (see `buildCaseLexicon`).
 *  - Every item links to the most specific page: the event page when the
 *    selection matched the headline to an event, else the tracker page.
 *  - The English channels get English only (owner decision 2026-12-14); the
 *    AI label stays, as the last line.
 *  - Spanish (2026-12-15), for the SEPARATE Spanish channels only:
 *    `buildBlueskyVideoTextEs` / `buildTelegramVideoCaptionEs` use the
 *    trackers' own current Spanish headlines (`headlineEs`, copied by
 *    video/src/data/fetch-breaking.ts from a current data-es/meta.json) and
 *    nothing else — an item without one is left out, never quoted in English;
 *    links go to the /es/ tracker pages; the Spanish AI label.
 *
 * CLI (daily-video.yml, right after the render):
 *   npx tsx scripts/lib/video-caption.ts --kind breaking|progress [--lang es] \
 *     --data video/src/data/breaking.json --out /tmp/telegram-caption-breaking.txt
 * With `--lang es` and no Spanish headline in the brief it writes nothing and
 * exits 4 (nothing to say in Spanish).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { disclosureLine, shortDisclosureLine } from '../../src/lib/ai-disclosure.js';
import { eventPermalink } from '../../src/lib/event-slug.js';

export const SITE = 'https://watchboard.dev';
export const BLUESKY_MAX_GRAPHEMES = 300;
/** Telegram's limit for a media caption, in visible characters (after HTML parsing). */
export const TELEGRAM_CAPTION_LIMIT = 1024;

/** breaking: the daily brief (legacy cut and the brief format); progress: the progress brief; deepdive: one story explained (video/src/formats). */
export type BriefKind = 'breaking' | 'progress' | 'deepdive';

export interface BriefItem {
  slug: string;
  name: string;
  headline: string;
  /** The tracker's current Spanish headline, when it has one (Spanish channels only). */
  headlineEs?: string;
  /** Set by the selection (video/src/data/fetch-breaking.ts) when the headline is a known event. */
  eventId?: string;
  /** The event's date, YYYY-MM-DD — part of its permalink. */
  eventDate?: string;
}

export interface VideoBrief {
  date: string;
  trackers: BriefItem[];
}

// ── Sentence case ────────────────────────────────────────────────────────────

/** What the corpus says about one word: lowercase and capitalised mid-sentence counts, and the usual capitalised form. */
export interface WordEvidence {
  lower: number;
  caps: number;
  /** The most frequent capitalised spelling ("NASA", "Artemis"), when `caps > 0`. */
  form?: string;
}

/** Casing evidence from the trackers' own prose (see `buildCaseLexicon`). */
export interface CaseLexicon {
  evidence(word: string): WordEvidence | undefined;
}

const EMPTY_LEXICON: CaseLexicon = { evidence: () => undefined };

/** Short words lowercased in any headline, whatever the corpus says. */
const FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'as', 'at', 'by', 'for', 'from', 'in', 'into',
  'of', 'off', 'on', 'onto', 'over', 'per', 'to', 'up', 'via', 'with', 'within', 'without', 'after',
  'before', 'amid', 'against', 'about', 'above', 'below', 'between', 'despite', 'during', 'than',
  'through', 'toward', 'towards', 'under', 'until', 'upon', 'while', 'is', 'are', 'was', 'were', 'be',
  'been', 'its', 'their', 'his', 'her', 'it', 'this', 'that', 'these', 'those', 'has', 'have', 'had',
  'will', 'new', 'not', 'more', 'out', 'says', 'say', 'said',
]);

/** Always capitalised: a corpus "may" or "march" must not lower a date. */
const ALWAYS_CAPITALISED = new Set([
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov',
  'dec', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);

/** Acronyms an ALL CAPS headline cannot reveal and a small corpus may not contain. */
const KNOWN_ACRONYMS = new Set([
  'US', 'USA', 'UK', 'UN', 'EU', 'AU', 'NATO', 'NASA', 'ESA', 'FDA', 'WHO', 'IAEA', 'IMF', 'ICC', 'ICJ',
  'AI', 'GDP', 'CEO', 'IDF', 'RSF', 'SAF', 'ISS', 'COP', 'OPEC', 'CDC', 'CRISPR', 'DNA', 'RNA', 'CSIS',
  'BRICS', 'ASEAN', 'UNESCO', 'UNICEF', 'WFP', 'UNHCR', 'OCHA', 'GW', 'GWH', 'EV', 'EVS', 'CIA', 'FBI',
]);

/**
 * Names of more than one word whose second word is common on its own
 * ("United States", not "United states"). Matched case-insensitively and
 * written as listed, before any word is looked up.
 */
export const NAMED_PHRASES = [
  'United States', 'United Kingdom', 'United Nations', 'United Arab Emirates', 'European Union',
  'European Commission', 'European Parliament', 'Security Council', 'General Assembly', 'White House',
  'Supreme Court', 'Supreme Leader', 'Prime Minister', 'Middle East', 'Gaza Strip', 'West Bank',
  'Red Sea', 'Black Sea', 'South China Sea', 'Cold War', 'World War', 'World Cup', 'Coast Guard',
  'New Delhi', 'New York', 'New Zealand', 'New Jersey', 'New Mexico', 'Papua New Guinea', 'South Africa',
  'North Korea', 'South Korea', 'Saudi Arabia', 'Hong Kong', 'Sri Lanka', 'Costa Rica', 'Puerto Rico',
  'El Salvador', 'Burkina Faso', 'Ivory Coast', 'South Sudan', 'Horn of Africa', 'Sahel', 'Wall Street',
  'Federal Reserve', 'State Department', 'Pentagon', 'Kremlin', 'Vatican', 'Hamas', 'Hezbollah',
  'Houthis', 'Constitutional Court', 'National Assembly', 'Congress', 'Senate', 'Parliament',
];

const WORD_CORE = /^([^\p{L}\p{N}]*)([\p{L}\p{N}][\p{L}\p{N}'’.&-]*[\p{L}\p{N}]|[\p{L}\p{N}])([^\p{L}\p{N}]*)$/u;

function splitCore(token: string): { pre: string; core: string; post: string } | null {
  const m = token.match(WORD_CORE);
  return m ? { pre: m[1], core: m[2], post: m[3] } : null;
}

/** "Riyadh's" → "Riyadh": the possessive does not change how a name is written. */
function stem(part: string): { base: string; tail: string } {
  const m = part.match(/^(.+?)(['’][sS]|['’])$/);
  return m ? { base: m[1], tail: m[2] } : { base: part, tail: '' };
}

const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/**
 * Builds the lexicon from prose (event `detail` text, digest summaries): for
 * each word, how often it appears lowercase versus capitalised when it is not
 * the first word of a sentence or of a quotation. Prose is written in
 * sentence case, so a common word shows up lowercase and a name does not.
 */
export function buildCaseLexicon(texts: Iterable<string>): CaseLexicon {
  const lower = new Map<string, number>();
  const caps = new Map<string, Map<string, number>>();
  for (const text of texts) {
    if (typeof text !== 'string') continue;
    let sentenceStart = true;
    for (const token of text.split(/\s+/)) {
      if (!token) continue;
      const parts = splitCore(token);
      const startsHere = sentenceStart;
      sentenceStart = /[.!?:;]["'’”)]*$/.test(token) || /^[-•–—]$/.test(token);
      if (!parts || startsHere || /^["“'‘(]/.test(parts.pre)) continue;
      for (const piece of parts.core.split('-')) {
        const { base } = stem(piece);
        if (!base || /\d/.test(base) || !/\p{L}/u.test(base)) continue;
        const key = base.toLowerCase();
        if (base === key) {
          lower.set(key, (lower.get(key) ?? 0) + 1);
        } else {
          const forms = caps.get(key) ?? new Map<string, number>();
          forms.set(base, (forms.get(base) ?? 0) + 1);
          caps.set(key, forms);
        }
      }
    }
  }
  return {
    evidence(word: string) {
      const key = word.toLowerCase();
      const l = lower.get(key) ?? 0;
      const forms = caps.get(key);
      const c = forms ? [...forms.values()].reduce((a, b) => a + b, 0) : 0;
      if (l === 0 && c === 0) return undefined;
      const form = forms ? [...forms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] : undefined;
      return { lower: l, caps: c, ...(form ? { form } : {}) };
    },
  };
}

type HeadlineStyle = 'caps' | 'title' | 'sentence';

function headlineStyle(words: string[]): HeadlineStyle {
  const lettered = words.map((w) => splitCore(w)?.core ?? '').filter((c) => /\p{L}{2,}/u.test(c));
  if (lettered.length >= 3 && lettered.filter(isUpper).length / lettered.length >= 0.75) return 'caps';
  const content = lettered.slice(1).filter((c) => c.length >= 4 && !FUNCTION_WORDS.has(c.toLowerCase()));
  if (content.length >= 2 && content.filter((c) => /^\p{Lu}/u.test(c)).length / content.length >= 0.6) return 'title';
  return 'sentence';
}

/** A headline typed in capitals, with whatever acronyms of its own: "NATO MEMBERS RAISE SPENDING", not "NATO, US and UK sign". */
export function isAllCaps(headline: string): boolean {
  return headlineStyle(cleanHeadline(headline).split(' ')) === 'caps' && !/\p{Ll}{4,}/u.test(headline);
}

/**
 * Inflected forms a corpus may lack even when it has the base word:
 * "Unveils" → unveil, "Fortifies" → fortify, "Imposed" → impose, "Defueling" → defuel.
 */
function stems(word: string): string[] {
  const w = word.toLowerCase();
  const out: string[] = [];
  if (w.endsWith('ies') && w.length > 4) out.push(`${w.slice(0, -3)}y`);
  if (w.endsWith('es') && w.length > 4) out.push(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) out.push(w.slice(0, -1));
  if (w.endsWith('ed') && w.length > 4) out.push(w.slice(0, -2), w.slice(0, -1));
  if (w.endsWith('ing') && w.length > 5) out.push(w.slice(0, -3), `${w.slice(0, -3)}e`);
  if (w.startsWith('un') && w.length > 5) out.push(w.slice(2));
  return out;
}

/** A word whose base form the corpus writes lowercase, seen at least this often. */
const STEM_MIN_LOWER = 2;
/** Capitalised evidence this thin loses to a lowercase stem ("Unveils" quoted once in a headline). */
const THIN_CAPS = 2;

/**
 * Lowercase or keep, by the corpus:
 *  - the word is lowercase mid-sentence at least as often as capitalised → lower;
 *  - the word is unknown, or capitalised only once or twice, and one of its
 *    stems is a common lowercase word → lower (headline verbs: "Unveils");
 *  - anything else → keep (a name, or no evidence either way).
 */
function corpusSaysLower(base: string, lexicon: CaseLexicon): boolean {
  const ev = lexicon.evidence(base);
  if (ev && ev.lower >= ev.caps) return true;
  if (ev && ev.caps > THIN_CAPS) return false;
  return stems(base).some((s) => {
    const e = lexicon.evidence(s);
    return FUNCTION_WORDS.has(s) || (!!e && e.lower >= STEM_MIN_LOWER && e.lower > e.caps);
  });
}

function casePart(part: string, style: HeadlineStyle, first: boolean, lexicon: CaseLexicon): string {
  const { base, tail } = stem(part);
  if (!/\p{L}/u.test(base)) return part;
  const key = base.toLowerCase();
  const tailOut = style === 'caps' ? tail.toLowerCase() : tail;
  // Ordinals ("12TH") are words; anything else with a digit (CTX310, M23,
  // COP17) is a code, written as its owner writes it.
  if (/^\d+(st|nd|rd|th)$/i.test(base)) return key + tailOut;
  if (/\d/.test(base)) return part;
  if (ALWAYS_CAPITALISED.has(key)) return capitalise(base) + tailOut;
  if (style === 'caps') {
    if (KNOWN_ACRONYMS.has(base.toUpperCase())) return base.toUpperCase() + tailOut;
    const ev = lexicon.evidence(base);
    if (ev?.form && ev.caps > ev.lower) return ev.form + tailOut;
    if (first) return capitalise(base) + tailOut;
    if (FUNCTION_WORDS.has(key) || corpusSaysLower(base, lexicon)) return key + tailOut;
    // Unknown in an all-caps headline: three letters or fewer is read as an
    // acronym, anything longer as a name — "Artemis" read as a name is a
    // smaller error than "artemis".
    return (base.length <= 3 ? base.toUpperCase() : capitalise(base)) + tailOut;
  }
  // Mixed case past the first letter (iPhone, McDonald, NUEVAYoL) and
  // acronyms (FDA, US) are written the way their owner writes them.
  if (/\p{L}.*\p{Lu}/u.test(base)) return part;
  if (first) return base.charAt(0).toUpperCase() + base.slice(1) + tailOut;
  if (FUNCTION_WORDS.has(key) || corpusSaysLower(base, lexicon)) return key + tailOut;
  // Capitalised in the corpus, or never seen: keep it. A name lowered
  // ("riyadh") reads as an error; a common word left capitalised does not.
  return part;
}

/** Token positions covered by a NAMED_PHRASES entry, with the casing to write. */
function protectedPhrases(cores: string[]): Map<number, string> {
  const out = new Map<number, string>();
  const keys = cores.map((c) => stem(c).base.toLowerCase());
  for (const phrase of NAMED_PHRASES) {
    const words = phrase.split(' ');
    const lowered = words.map((w) => w.toLowerCase());
    for (let i = 0; i + words.length <= keys.length; i++) {
      if (lowered.every((w, j) => keys[i + j] === w)) words.forEach((w, j) => out.set(i + j, w));
    }
  }
  return out;
}

/**
 * Sentence case for a headline, deterministically: the first word
 * capitalised, common words lowered, acronyms (FDA, US), mixed-case names
 * (iPhone, CTX310), multi-word names (NAMED_PHRASES) and words the lexicon
 * knows as capitalised kept. A headline already in sentence case is
 * returned as it is (first letter raised). Not a grammar: an unknown
 * capitalised word is kept as a name.
 */
export function sentenceCase(headline: string, lexicon: CaseLexicon = EMPTY_LEXICON): string {
  const text = cleanHeadline(headline);
  if (!text) return text;
  const tokens = text.split(' ');
  const style = headlineStyle(tokens);
  if (style === 'sentence') return text.charAt(0).toUpperCase() + text.slice(1);
  const split = tokens.map(splitCore);
  const named = protectedPhrases(split.map((p) => p?.core ?? ''));
  let first = true;
  return tokens
    .map((token, t) => {
      const parts = split[t];
      if (!parts) return token;
      const isFirst = first;
      first = false;
      const name = named.get(t);
      if (name) {
        const { tail } = stem(parts.core);
        return parts.pre + name + (style === 'caps' ? tail.toLowerCase() : tail) + parts.post;
      }
      const cased = parts.core
        .split('-')
        .map((piece, i) => casePart(piece, style, isFirst && i === 0, lexicon))
        .join('-');
      return parts.pre + cased + parts.post;
    })
    .join(' ');
}

/** Headlines are data: drop markup (a `<br>` reached one hero headline) and collapse spacing. */
export function cleanHeadline(headline: string): string {
  return String(headline ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── Links ────────────────────────────────────────────────────────────────────

/** The most specific page for an item: its event page, else its tracker page. */
export function itemUrl(item: BriefItem, site: string = SITE): string {
  if (item.eventId && item.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(item.eventDate)) {
    return `${site}${eventPermalink(item.slug, item.eventDate, item.eventId)}`;
  }
  return `${site}/${item.slug}/`;
}

/** "https://watchboard.dev/x/" → "watchboard.dev/x/" (Bluesky's facet detection links it). */
const bare = (url: string) => url.replace(/^https?:\/\//, '');

/**
 * How a link is shown in a Bluesky post. An event permalink is ~100
 * characters, a third of the post, so it is shown the way Bluesky's own app
 * shows a long link — host and the start of the path, then "…" — and the
 * post carries a link facet to the full URL (`blueskyLinkFacet`). A tracker
 * page is short enough to show whole.
 */
export function blueskyLinkDisplay(url: string): string {
  const shown = bare(url);
  const m = shown.match(/^([^/]+\/[^/]+\/events\/)/);
  return m ? `${m[1]}\u2026` : shown;
}

const utf8 = new TextEncoder();

/**
 * The link facet for `display` in `text`, pointing at `url` — byte offsets,
 * as the AT Protocol counts them. Null when `display` is not in the text.
 */
export function blueskyLinkFacet(text: string, display: string, url: string): {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: 'app.bsky.richtext.facet#link'; uri: string }>;
} | null {
  const at = text.lastIndexOf(display);
  if (at < 0) return null;
  const byteStart = utf8.encode(text.slice(0, at)).length;
  return {
    index: { byteStart, byteEnd: byteStart + utf8.encode(display).length },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri: url }],
  };
}

/**
 * The link a Bluesky video post carries for `brief`: the lead item's page, as
 * `buildBlueskyVideoText` chose it. The facet's URL carries
 * utm_source=bluesky&utm_medium=video (the text shows the bare page), so
 * video clicks are told apart from queue posts (2026-12 audit: they had none).
 */
export function blueskyLeadLink(text: string, brief: VideoBrief, kind: BriefKind = 'breaking'): { display: string; url: string } | null {
  for (const t of brief.trackers) {
    const url = itemUrl(t);
    const display = blueskyLinkDisplay(url);
    if (text.includes(`\n${display}\n`)) return { display, url: withUtm(url, kind, 'bluesky') };
  }
  return null;
}

// ── Bluesky ──────────────────────────────────────────────────────────────────

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export function graphemeLength(text: string): number {
  return [...segmenter.segment(text)].length;
}

/** "A", "A and B", "A, B and C". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const endSentence = (s: string) => (/[.!?…]["'’”)]?$/.test(s) ? s : `${s}.`);

const BLUESKY_LEAD: Record<BriefKind, string> = {
  breaking: "📊 Today's brief",
  progress: "🌱 Today's progress brief",
  deepdive: '🔎 Explained',
};

/**
 * The Bluesky post that carries the video, always within 300 graphemes:
 *
 *   📊 Today's brief: <lead headline, sentence case>. Also: <A> and <B>.
 *
 *   watchboard.dev/<lead slug>/events/…   (linked to the event page)
 *   AI-generated summary · watchboard.dev/methodology
 *
 * Fitting drops the "Also" names from the end, then tries the next item as
 * the lead, then falls back to the tracker names alone. Nothing is cut.
 */
export function buildBlueskyVideoText(
  brief: VideoBrief,
  kind: BriefKind = 'breaking',
  lexicon: CaseLexicon = EMPTY_LEXICON,
  max: number = BLUESKY_MAX_GRAPHEMES,
): string {
  const label = shortDisclosureLine({ locale: 'en' });
  const lead = BLUESKY_LEAD[kind];
  const items = brief.trackers.filter((t) => cleanHeadline(t.headline) || t.name);
  const compose = (body: string, link: string) => `${body}\n\n${blueskyLinkDisplay(link)}\n${label}`;
  const fits = (s: string) => graphemeLength(s) <= max;

  for (let l = 0; l < items.length; l++) {
    const leadItem = items[l];
    const headline = cleanHeadline(leadItem.headline);
    if (!headline) continue;
    const others = items.filter((_, i) => i !== l).map((t) => cleanHeadline(t.name)).filter(Boolean);
    const sentence = endSentence(`${lead}: ${sentenceCase(headline, lexicon)}`);
    for (let n = others.length; n >= 0; n--) {
      const also = n > 0 ? ` Also: ${listNames(others.slice(0, n))}.` : '';
      const text = compose(`${sentence}${also}`, itemUrl(leadItem));
      if (fits(text)) return text;
    }
  }
  // No headline fits: the names alone, then fewer of them, then the bare link.
  const names = items.map((t) => cleanHeadline(t.name)).filter(Boolean);
  for (let n = names.length; n >= 1; n--) {
    const text = compose(`${lead}: ${listNames(names.slice(0, n))}.`, items.length === 1 ? itemUrl(items[0]) : SITE);
    if (fits(text)) return text;
  }
  return compose(`${lead}.`, SITE);
}

// ── Telegram ─────────────────────────────────────────────────────────────────

export function escapeHtml(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Visible length of a Telegram HTML caption: tags removed, entities counted once. */
export function visibleLength(html: string): number {
  return [...html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_')].length;
}

/** "#SaudiArabia" from "saudi-arabia". */
export function slugTag(slug: string): string {
  return '#' + slug.split('-').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-14" → "Dec 14, 2026"; anything else as it is. */
export function displayDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

/** Click attribution, in the href only (the visible text stays short). */
export function withUtm(url: string, kind: BriefKind, source = 'telegram'): string {
  const u = new URL(url);
  u.searchParams.set('utm_source', source);
  u.searchParams.set('utm_medium', 'video');
  u.searchParams.set('utm_campaign', kind === 'progress' ? 'progress-brief' : kind === 'deepdive' ? 'explainer' : 'daily-brief');
  return u.toString();
}

const TELEGRAM_TITLE: Record<BriefKind, string> = {
  breaking: '🔴 <b>Watchboard daily brief</b>',
  progress: '🌱 <b>Watchboard progress brief</b>',
  deepdive: '🔎 <b>Watchboard explainer</b>',
};

/**
 * The Telegram caption (parse_mode HTML) for the video, before the AI label
 * that `labelVideoCaption` (telegram-video.ts) inserts above the hashtags.
 * One line per item — the tracker name linked to its most specific page and
 * the headline in sentence case — and up to four tracker hashtags plus
 * #Watchboard. Room for the label is reserved here: past the limit the
 * hashtags go first, then whole items from the end, never part of one.
 */
export function buildTelegramVideoCaption(
  brief: VideoBrief,
  kind: BriefKind = 'breaking',
  lexicon: CaseLexicon = EMPTY_LEXICON,
  limit: number = TELEGRAM_CAPTION_LIMIT,
): string {
  const title = `${TELEGRAM_TITLE[kind]} · ${escapeHtml(displayDate(brief.date))}`;
  const lines = brief.trackers
    .filter((t) => cleanHeadline(t.headline))
    .map((t) => {
      const href = escapeHtml(withUtm(itemUrl(t), kind));
      const name = escapeHtml(cleanHeadline(t.name) || t.slug);
      return `• <b><a href="${href}">${name}</a></b>: ${escapeHtml(endSentence(sentenceCase(t.headline, lexicon)))}`;
    });
  const home = `<a href="${escapeHtml(withUtm(`${SITE}/`, kind))}">watchboard.dev</a>`;
  const tags: string[] = [];
  for (const t of brief.trackers) {
    const tag = slugTag(t.slug);
    if (tag.length > 1 && !tags.some((x) => x.toLowerCase() === tag.toLowerCase())) tags.push(tag);
    if (tags.length >= 4) break;
  }
  const hashtags = [...tags, '#Watchboard'].join(' ');
  const labelLength = visibleLength(disclosureLine({ format: 'html' })) + 2; // its own paragraph
  const compose = (n: number, withTags: boolean) =>
    [title, lines.slice(0, n).join('\n'), home, ...(withTags ? [hashtags] : [])].filter(Boolean).join('\n\n');
  const fits = (s: string) => visibleLength(s) + labelLength <= limit;

  if (fits(compose(lines.length, true))) return compose(lines.length, true);
  for (let n = lines.length; n >= 1; n--) {
    if (fits(compose(n, false))) return compose(n, false);
  }
  return compose(0, false);
}

// ── Spanish (separate Spanish channels) ──────────────────────────────────────

const ES_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** "2026-12-14" → "14 dic 2026". */
export function displayDateEs(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${Number(m[3])} ${ES_MONTHS[Number(m[2]) - 1]} ${m[1]}` : date;
}

/** The items that have something to say in Spanish, with their Spanish headline. */
export function spanishItems(brief: VideoBrief): BriefItem[] {
  return brief.trackers.filter((t) => cleanHeadline(t.headlineEs ?? ''));
}

/** The tracker's Spanish page (every non-draft tracker has one); event pages exist only in English. */
export function itemUrlEs(item: BriefItem, site: string = SITE): string {
  return `${site}/es/${item.slug}/`;
}

/** "A", "A y B", "A, B y C". */
export function listNamesEs(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

const BLUESKY_LEAD_ES: Record<BriefKind, string> = {
  breaking: '📊 Resumen de hoy',
  progress: '🌱 Avances de hoy',
  deepdive: '🔎 Explicado',
};

/**
 * The Spanish account's video post, within 300 graphemes:
 *
 *   📊 Resumen de hoy: <Spanish headline>. También: <A> y <B>.
 *
 *   watchboard.dev/es/<slug>/
 *   <Spanish AI label>
 *
 * Only items with a Spanish headline; fitted like the English one (names
 * dropped from the end, then another lead), never cut. Null when no item has
 * a Spanish headline: there is nothing to post in Spanish.
 */
export function buildBlueskyVideoTextEs(brief: VideoBrief, kind: BriefKind = 'breaking', max: number = BLUESKY_MAX_GRAPHEMES): string | null {
  const items = spanishItems(brief);
  if (!items.length) return null;
  const label = shortDisclosureLine({ locale: 'es' });
  const lead = BLUESKY_LEAD_ES[kind];
  const compose = (body: string, link: string) => `${body}\n\n${bare(link)}\n${label}`;
  const fits = (s: string) => graphemeLength(s) <= max;
  for (let l = 0; l < items.length; l++) {
    const sentence = endSentence(`${lead}: ${cleanHeadline(items[l].headlineEs!)}`);
    const others = items.filter((_, i) => i !== l).map((t) => cleanHeadline(t.name)).filter(Boolean);
    for (let n = others.length; n >= 0; n--) {
      const also = n > 0 ? ` También: ${listNamesEs(others.slice(0, n))}.` : '';
      const text = compose(`${sentence}${also}`, itemUrlEs(items[l]));
      if (fits(text)) return text;
    }
  }
  const names = items.map((t) => cleanHeadline(t.name)).filter(Boolean);
  for (let n = names.length; n >= 1; n--) {
    const text = compose(`${lead}: ${listNamesEs(names.slice(0, n))}.`, items.length === 1 ? itemUrlEs(items[0]) : `${SITE}/es/`);
    if (fits(text)) return text;
  }
  return compose(`${lead}.`, `${SITE}/es/`);
}

/** The link the Spanish Bluesky video post shows: the lead item's /es/ page (utm_source=bluesky_es in the facet). */
export function blueskyLeadLinkEs(text: string, brief: VideoBrief, kind: BriefKind = 'breaking'): { display: string; url: string } | null {
  for (const t of spanishItems(brief)) {
    const url = itemUrlEs(t);
    if (text.includes(`\n${bare(url)}\n`)) return { display: bare(url), url: withUtm(url, kind, 'bluesky_es') };
  }
  return null;
}

const TELEGRAM_TITLE_ES: Record<BriefKind, string> = {
  breaking: '🔴 <b>Resumen diario de Watchboard</b>',
  progress: '🌱 <b>Resumen de avances de Watchboard</b>',
  deepdive: '🔎 <b>Explicado por Watchboard</b>',
};

/**
 * The Spanish channel's video caption (parse_mode HTML), before the Spanish
 * AI label that `labelVideoCaption(…, 'es')` adds. One line per item with a
 * Spanish headline — the tracker name linked to its /es/ page and the
 * headline — then watchboard.dev/es and #Watchboard. Past the limit whole
 * items go from the end. Null when no item has a Spanish headline.
 */
export function buildTelegramVideoCaptionEs(
  brief: VideoBrief,
  kind: BriefKind = 'breaking',
  limit: number = TELEGRAM_CAPTION_LIMIT,
): string | null {
  const items = spanishItems(brief);
  if (!items.length) return null;
  const title = `${TELEGRAM_TITLE_ES[kind]} · ${escapeHtml(displayDateEs(brief.date))}`;
  const lines = items.map((t) => {
    const href = escapeHtml(withUtm(itemUrlEs(t), kind, 'telegram_es'));
    return `• <b><a href="${href}">${escapeHtml(cleanHeadline(t.name) || t.slug)}</a></b>: ${escapeHtml(endSentence(cleanHeadline(t.headlineEs!)))}`;
  });
  const home = `<a href="${escapeHtml(withUtm(`${SITE}/es/`, kind, 'telegram_es'))}">watchboard.dev/es</a>`;
  const labelLength = visibleLength(disclosureLine({ format: 'html', locale: 'es' })) + 2;
  const compose = (n: number) => [title, lines.slice(0, n).join('\n'), home, '#Watchboard'].filter(Boolean).join('\n\n');
  for (let n = lines.length; n >= 1; n--) {
    if (visibleLength(compose(n)) + labelLength <= limit) return compose(n);
  }
  return compose(0);
}

/** What the caption says when the brief's data cannot be read: no headline is better than a wrong one. */
export function fallbackTelegramCaption(kind: BriefKind, date: string): string {
  return `${TELEGRAM_TITLE[kind]} · ${escapeHtml(displayDate(date))}\n\n<a href="${SITE}/">watchboard.dev</a>\n\n#Watchboard`;
}

// ── Lexicon from the repo ────────────────────────────────────────────────────

/**
 * The trackers' recent prose: event `detail` text from the newest
 * `filesPerTracker` daily partitions of every tracker (about 0.3 s on the
 * 135 trackers of 2026-12), plus the newest digest summaries.
 */
export function loadCaseLexicon(trackersDir: string = resolve('trackers'), filesPerTracker = 30): CaseLexicon {
  const texts: string[] = [];
  if (!existsSync(trackersDir)) return EMPTY_LEXICON;
  for (const slug of readdirSync(trackersDir)) {
    const eventsDir = join(trackersDir, slug, 'data', 'events');
    if (existsSync(eventsDir)) {
      const files = readdirSync(eventsDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(-filesPerTracker);
      for (const f of files) {
        try {
          const events = JSON.parse(readFileSync(join(eventsDir, f), 'utf8'));
          if (Array.isArray(events)) for (const e of events) if (typeof e?.detail === 'string') texts.push(e.detail);
        } catch { /* unreadable partition: less evidence, not a failure */ }
      }
    }
    try {
      const digests = JSON.parse(readFileSync(join(trackersDir, slug, 'data', 'digests.json'), 'utf8'));
      if (Array.isArray(digests)) for (const d of digests.slice(0, 5)) if (typeof d?.summary === 'string') texts.push(d.summary);
    } catch { /* no digests */ }
  }
  return buildCaseLexicon(texts);
}

/** Reads a brief file (breaking.json / breaking-data-progress.json) into the shape the builders take. */
export function readBrief(path: string): VideoBrief {
  const d = JSON.parse(readFileSync(path, 'utf8'));
  if (!d || typeof d.date !== 'string' || !Array.isArray(d.trackers)) throw new Error(`${path}: no date/trackers`);
  return {
    date: d.date,
    trackers: d.trackers
      .filter((t: unknown): t is Record<string, unknown> => !!t && typeof t === 'object')
      .map((t: Record<string, unknown>) => ({
        slug: String(t.slug ?? ''),
        name: String(t.name ?? t.slug ?? ''),
        headline: String(t.headline ?? ''),
        ...(typeof t.headlineEs === 'string' && t.headlineEs.trim() ? { headlineEs: t.headlineEs.trim() } : {}),
        ...(typeof t.eventId === 'string' ? { eventId: t.eventId } : {}),
        ...(typeof t.eventDate === 'string' ? { eventDate: t.eventDate } : {}),
      })),
  };
}

// ── CLI ──────────────────────────────────────────────────────────────────────

/** Exit status of `--lang es` when no item has a Spanish headline (as narrate-elevenlabs.ts). */
export const NOTHING_IN_SPANISH = 4;

function main(argv: string[]): number {
  const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const k = flag('--kind');
  const kind: BriefKind = k === 'progress' || k === 'deepdive' ? k : 'breaking';
  const data = flag('--data');
  const out = flag('--out');
  const date = flag('--date') ?? new Date().toISOString().slice(0, 10);
  if (!data || !out) {
    console.error('usage: video-caption.ts --kind breaking|progress|deepdive [--lang es] --data <brief.json> --out <caption.txt>');
    return 2;
  }
  if (flag('--lang') === 'es') {
    let es: string | null = null;
    try {
      es = buildTelegramVideoCaptionEs(readBrief(data), kind);
    } catch (err) {
      console.log(`::warning::Spanish caption not built — ${(err as Error).message}`);
      return NOTHING_IN_SPANISH;
    }
    if (!es) {
      console.log('::notice::No item of the brief has a current Spanish headline — no Spanish caption');
      return NOTHING_IN_SPANISH;
    }
    writeFileSync(out, es);
    console.log(es);
    return 0;
  }
  let caption: string;
  try {
    caption = buildTelegramVideoCaption(readBrief(data), kind, loadCaseLexicon());
    console.log(`Caption built from ${data} (${visibleLength(caption)} visible chars before the AI label)`);
  } catch (err) {
    caption = fallbackTelegramCaption(kind, date);
    console.log(`::warning::Caption fell back to the minimal one — ${(err as Error).message}`);
  }
  writeFileSync(out, caption);
  console.log(caption);
  return 0;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
