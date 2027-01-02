/**
 * alert-format.ts — the public text of a light-scan alert (C-05) and the
 * rule that decides whether an alert may be public at all.
 *
 * The light scan used to post "⚡ Breaking (slug, score 0.95)" followed by
 * the headline: an internal slug and an internal keyword score shown to the
 * public channel, no source name, no tier, and the same "Breaking" word for a
 * Reuters wire and an anonymous OSINT Telegram channel. The 2026-12 audit
 * (audits/notificaciones.md) found tier-4 channels (tg:disclosetv,
 * tg:insiderpaper, osinttechnical) going out as "Breaking".
 *
 * Since C-05 an alert never shows the slug-as-label or the score, and names
 * its publisher with the tier from the fixed table in src/lib/source-tiers.ts
 * (the light scan is keyword-only, no model involved, so it says
 * "automated", not "AI").
 *
 * The 2026-12-14 communications audit found the C-05 layout still added
 * nothing of Watchboard's own: a warning label on top, then the outlet's
 * headline with its own short link ("… reut.rs/3YuJUFp"), 26 Bluesky alerts
 * and 0 interactions. So the message now leads with the cleaned headline
 * (cleanHeadline), adds one line of context taken only from the tracker's
 * own data when there is any (pickAlertContext: a matching KPI with its
 * as-of date, or the tracker's latest event), links the tracker (Bluesky: as
 * a link card with its OG image), and keeps the honesty line last:
 * "Automated alert, not yet verified · <publisher> (tier N) · source".
 * One language per message (2026-12-15): an English headline gets the
 * English labels and goes to the English channels; a Spanish headline gets
 * Spanish labels ("Alerta automática, sin verificar · <medio> (tier N) ·
 * fuente"), the /es/ tracker page and `langs: ['es']`, and goes only to the
 * separate Spanish channels (scripts/lib/spanish-channels.ts) — never to the
 * English ones, whose audience came for English (owner decision 2026-12-14).
 * The Spanish context line comes only from a served Spanish translation of
 * the tracker's KPIs: no English line in a Spanish message. To fit a limit the context line goes first, then whole
 * sentences of the headline, then whole words: a word is never cut.
 *
 * And an alert is public only when its publisher is tier 1–2, or when at
 * least two independent publishers carry the same story. Everything else is
 * still queued for the heavy scan; it just does not reach the channel.
 *
 * Pure: no I/O. The posting lives in scripts/hourly-light-scan.ts.
 */
import {
  blueskyDomainHandle,
  classifySource,
  hostOf,
  majorOutletForHost,
  majorOutletForName,
  type Tier,
} from '../../src/lib/source-tiers.js';
import { guessLang } from '../../src/lib/coverage/text.js';
import { esShortDate, spanishTrackerUrl } from './spanish-channels.js';

export const SITE_URL = 'https://watchboard.dev';

/** Highest (weakest) tier a lone publisher may have and still alert publicly. */
export const PUBLIC_MAX_TIER: Tier = 2;
/** Independent publishers needed for an alert whose own source is tier 3–4. */
export const CORROBORATION_MIN_SOURCES = 2;
/** Weakest tier a publisher may have and still count as corroboration. */
export const CORROBORATION_MAX_TIER: Tier = 3;

export type AlertLang = 'en' | 'es';

export interface AlertPublisher {
  /** Display name: "Reuters", "@disclosetv (Telegram)", "bnonews.com". */
  name: string;
  /** Tier of what the alert links to, per the source-tier table (never better than the feed's hint). */
  tier: Tier;
  /** Aggregator the item was found through, when the link is an aggregator's. */
  via?: string;
  /**
   * Tier of the outlet named as the reporter. Equal to `tier` except for an
   * aggregator item, whose link is tier 4 while the outlet it names may be a
   * major outlet; used only to count corroboration, never displayed.
   */
  outletTier: Tier;
  /** Identity for counting independent publishers (lowercased outlet). */
  key: string;
}

/** The fields of a candidate the formatter reads. */
export interface AlertSource {
  title: string;
  url: string;
  source?: string;
  sourceTier?: 1 | 2 | 3;
}

const worse = (a: Tier, b: Tier | undefined): Tier => (b !== undefined && b > a ? b : a);

/**
 * Google News titles end in " - Outlet". The outlet is who reported it; the
 * aggregator is only where the scan found it.
 */
export function splitOutletSuffix(title: string): { headline: string; outlet: string | null } {
  const m = title.match(/^(.*\S)\s+[-–—]\s+([^-–—]{2,60})$/);
  if (!m) return { headline: title, outlet: null };
  return { headline: m[1], outlet: m[2].trim() };
}

function aggregatorName(host: string | null): string {
  if (host && /(^|\.)news\.google\.com$|(^|\.)google\.com$/.test(host)) return 'Google News';
  if (host && /yahoo\.com$/.test(host)) return 'Yahoo News';
  if (host && /msn\.com$/.test(host)) return 'MSN';
  return host ?? 'aggregator';
}

/**
 * Who published a candidate, and at what tier. Decided from the URL, so it
 * also works for a retried alert that kept only its URL and title.
 *
 *   - bsky.app/profile/<handle>/…  A domain handle is that domain's account
 *     (Bluesky verifies it), so reuters.com is Reuters at tier 2. A
 *     *.bsky.social handle is an ordinary account: social, tier 4.
 *   - t.me/<channel>/…  A channel name proves nothing on its own. A channel
 *     named after a listed major outlet keeps tier 2; any other is tier 4.
 *   - news.google.com: Google News names the publisher in the item (the
 *     " - Outlet" title tail it appends from its <source> element). When
 *     that is a listed major outlet, the alert is that outlet's at tier 2,
 *     "via Google News" (2026-12-19: the Kerch bridge strike reported by the
 *     Kyiv Post was withheld as tier 4). Any other aggregator, and a Google
 *     News item naming an unlisted outlet, stays tier 4.
 *   - anything else goes through classifySource(); aggregators stay tier 4.
 *
 * The feed registry's hint (`sourceTier`) can only make the tier worse: the
 * table caps what the curated list claims.
 */
export function publisherOf(c: AlertSource): AlertPublisher {
  const host = hostOf(c.url);
  let path: string[] = [];
  try { path = new URL(c.url).pathname.split('/').filter(Boolean); } catch { /* not a URL */ }

  if (host === 'bsky.app' && path[0] === 'profile' && path[1]) {
    const handle = blueskyDomainHandle(c.url);
    if (!handle) {
      const raw = path[1].toLowerCase();
      return { name: `@${raw} (Bluesky)`, tier: 4, outletTier: 4, key: raw };
    }
    const cls = classifySource({ url: `https://${handle}/` });
    const outlet = majorOutletForHost(handle);
    const tier = worse(cls.bestTier, c.sourceTier);
    return { name: outlet?.name ?? handle, tier, outletTier: tier, key: (outlet?.name ?? handle).toLowerCase() };
  }

  if ((host === 't.me' || host === 'telegram.me') && path[0]) {
    const channel = (path[0] === 's' ? path[1] : path[0]) ?? '';
    const outlet = majorOutletForName(channel);
    if (outlet) {
      const tier = worse(2, c.sourceTier);
      return { name: `${outlet.name} (Telegram)`, tier, outletTier: tier, key: outlet.name.toLowerCase() };
    }
    return { name: `@${channel} (Telegram)`, tier: 4, outletTier: 4, key: channel.toLowerCase() };
  }

  const cls = classifySource({ url: c.url });
  if (cls.kind === 'aggregator') {
    const via = aggregatorName(host);
    const { outlet } = splitOutletSuffix(c.title);
    const named = outlet ? majorOutletForName(outlet) : null;
    const outletTier: Tier = named ? 2 : 4;
    const name = named?.name ?? outlet ?? via;
    const tier: Tier = named && via === 'Google News' && host !== 'google.com' ? worse(outletTier, c.sourceTier) : 4;
    return { name, via, tier, outletTier, key: name.toLowerCase() };
  }
  if (cls.kind === 'social' || cls.kind === 'reference') {
    const name = host ?? c.source ?? 'unknown';
    return { name, tier: 4, outletTier: 4, key: name.toLowerCase() };
  }
  if (!host) {
    // Not checkable by the table: trust nothing better than the feed's hint.
    const tier = c.sourceTier ?? 4;
    const name = c.source ?? 'unknown';
    return { name, tier, outletTier: tier, key: name.toLowerCase() };
  }
  const outlet = majorOutletForHost(host);
  const name = outlet?.name ?? (host === 'gdacs.org' || host.endsWith('.gdacs.org') ? 'GDACS' : host);
  const tier = worse(cls.bestTier, c.sourceTier);
  return { name, tier, outletTier: tier, key: name.toLowerCase() };
}

/**
 * Whether an alert may go to the public channels: its own publisher is tier
 * 1–2, or `independentSources` (distinct publishers at tier ≤ 3 carrying the
 * same story, this one included when it qualifies) reaches the minimum.
 */
export function isPublicAlert(pub: AlertPublisher, independentSources: number): boolean {
  if (pub.tier <= PUBLIC_MAX_TIER) return true;
  return independentSources >= CORROBORATION_MIN_SOURCES;
}

/**
 * Distinct publishers among `sameStory` that count as corroboration (outlet
 * tier ≤ CORROBORATION_MAX_TIER). Pass the candidate itself in the list.
 */
export function countIndependentSources(sameStory: AlertSource[]): number {
  const keys = new Set<string>();
  for (const c of sameStory) {
    const p = publisherOf(c);
    if (p.outletTier <= CORROBORATION_MAX_TIER) keys.add(p.key);
  }
  return keys.size;
}

const ES_MARKERS = /\b(el|la|los|las|del|que|por|para|con|una|tras|según|sobre|ante|entre|sus|más|año|años|también)\b/gi;
const EN_MARKERS = /\b(the|of|and|to|is|for|on|with|after|as|by|from|at|says|over|into|its|was|were|has|have)\b/gi;

/**
 * The language of a headline, or null when it is neither English nor Spanish:
 * no channel of ours speaks it, so it waits for the heavy scan. Le Monde's
 * French went out as English twice and as Spanish once (22 and 23 Dec 2026),
 * because only those two were told apart.
 */
export function headlineLang(c: { title: string; source?: string; language?: string }): AlertLang | null {
  if (c.language === 'es' || c.source === 'google-news-mx') return 'es';
  if (c.language === 'en') return 'en';
  if (c.language) return null;
  const lang = guessLang(c.title);
  if (lang === 'fr' || lang === 'pt' || (splitOutletSuffix(c.title).headline.match(/[^\p{Script=Latin}\P{L}]/gu) ?? []).length > 10) return null;
  if (lang === 'es' || guessAlertLang(c) === 'es') return 'es';
  // Words Latin languages share ("en", "de", "la") and not one of English:
  // which of them it is cannot be told, but it is not English.
  if (lang === null && !EN_MARKERS_ANY.test(c.title) && (c.title.match(LATIN_MARKERS) ?? []).length >= 2) return null;
  return 'en';
}
const EN_MARKERS_ANY = /\b(?:the|of|and|to|is|for|on|with|after|as|by|from|at|says|over|in|its|was|were|has|have|amid)\b/i;
const LATIN_MARKERS = /\b(?:en|de|la|le|les|des|du|et|que|da|do|dos|em|di|della|il)\b/gi;

/** English or Spanish, for the labels and Bluesky's `langs`. */
export function guessAlertLang(c: { title: string; source?: string; language?: string }): AlertLang {
  if (c.language === 'es' || c.source === 'google-news-mx') return 'es';
  if (c.language === 'en') return 'en';
  const es = (c.title.match(ES_MARKERS) ?? []).length + (/[¿¡ñ]/i.test(c.title) ? 2 : 0);
  const en = (c.title.match(EN_MARKERS) ?? []).length;
  return es >= 2 && es > en ? 'es' : 'en';
}

// ── Headline cleaning ────────────────────────────────────────────────────────

/**
 * Length at which src/lib/realtime-sources.ts cuts Bluesky and Telegram post
 * text into a candidate title. A title this long may end mid-sentence.
 */
export const RAW_TITLE_MAX = 280;

/** Shorteners and link hosts that publishers append to their own posts. */
const BARE_LINK = /(?:^|\s)(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*/gi;
const URL_ANYWHERE = /\s*https?:\/\/\S*/gi;
/** "JUST IN -", "BREAKING:", "NEW 🚨" — capitals, or any case followed by a separator. */
const LEAD_MARKER_CAPS = /^(?:(?:JUST IN|BREAKING NEWS|BREAKING|NEW|ALERT|DEVELOPING|URGENT|UPDATE|FLASH)(?=[\s:\-–—|]|$)\s*[:\-–—|]?\s*)+/;
const LEAD_MARKER_ANY = /^(?:(?:just in|breaking news|breaking|developing|urgent)\s*[:\-–—|]\s*)+/i;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;

/** Strip " - Reuters", " | AP News" when the tail names an outlet (or always, for an aggregator's title). */
function stripOutletSuffix(title: string, publisher?: AlertPublisher): string {
  let out = title;
  if (publisher?.via) {
    // Google News titles always end in " - Outlet"; a tagline after the outlet
    // ("ABC News - Breaking News, Latest News and Videos") goes with it below.
    out = splitOutletSuffix(out).headline;
  }
  for (let i = 0; i < 2; i++) {
    const m = out.match(/^(.*\S)\s+[-–—|]\s+([^-–—|]{2,60})$/);
    if (!m) break;
    const tail = m[2].trim();
    const named = majorOutletForName(tail)
      || (publisher && tail.toLowerCase() === publisher.name.toLowerCase())
      || /^(?:AP News|AP|Reuters|BBC News|Al Jazeera English)$/i.test(tail);
    if (!named) break;
    out = m[1];
  }
  return out;
}

function cleanParagraph(p: string, publisher?: AlertPublisher): string {
  let s = p
    // "READ: <link>" and "Follow @X for more news" before spaces collapse:
    // the double space is what tells a sign-off from a headline ending in "follow".
    .replace(/\s*\bREAD:\s*\S*/g, ' ')
    .replace(/(?:\s{2,}|(?<=[.!?”"’)])\s+)Follow\b(?:\s+(?:us|@\w+)[^\n]*)?\s*$/, '')
    .replace(URL_ANYWHERE, ' ')
    .replace(BARE_LINK, ' ')
    .replace(EMOJI, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(LEAD_MARKER_CAPS, '').replace(LEAD_MARKER_ANY, '');
  // A trailing run of hashtags is a tag list; an inline one is a word.
  s = s.replace(/(?:\s*#[\p{L}\p{N}_]+)+\s*$/u, '').replace(/(^|\s)#(?=\p{L})/gu, '$1');
  // What a removed link leaves behind: "Read here:", "More:", a "@handle" sign-off.
  s = s.replace(/(?:\s+@\w+)+\s*$/, '')
    .replace(/\s*\b(?:Read|Read more|Read here|More|More here|Details|Watch here|Listen here)\s*:\s*$/i, '');
  s = stripOutletSuffix(s.trim(), publisher);
  return s.replace(/\s*[:|\-–—]\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** "CNN’s Gage Goulding reports.": who presents the video. */
const BYLINE = /(?<=[.!?”"])\s+[A-Z][\p{L}’'.]*(?:\s[A-Z][\p{L}’'.]*){1,4} reports\.?\s*$/u;

/**
 * Where a post turns from the background to the news: "Thousands of North
 * Korean troops have been sent to fight alongside Russia. Now, a monument in
 * Russia is honoring those killed": the alert gave the first sentence alone,
 * known for two years (24 Dec 2026).
 */
const NEWS_TURN = /^(?:But )?(?:Now|Ahora),?\s/;

const SENTENCE_END = /[.!?…]["”’')\]]?$/;

/**
 * The headline as a reader should see it: no outlet suffix, no short link,
 * no "JUST IN -" / "BREAKING:", no hashtag list, no "Follow @… for more",
 * no "READ: <link>", one line. A multi-paragraph post keeps its first
 * paragraph when that is a sentence of its own, and the second with it when
 * that is where the news comes (NEWS_TURN). A title the realtime poller
 * cut at RAW_TITLE_MAX loses its unfinished last sentence, or its unfinished
 * last word (marked "…"), so a word is never shown cut in half.
 * Falls back to the flattened raw title if cleaning would leave nothing.
 */
export function cleanHeadline(title: string, publisher?: AlertPublisher): string {
  const raw = title.replace(/\r/g, '');
  const paras = raw.split(/\n\s*\n/).map((p) => cleanParagraph(p, publisher)).filter(Boolean);
  if (paras.length === 0) return raw.replace(/\s+/g, ' ').trim();
  const turn = paras.findIndex((p, i) => i > 0 && NEWS_TURN.test(p));
  let out = paras[0].split(' ').length < 6 ? paras.join(' ') : paras.slice(0, turn + 1 || 1).join(' ');
  if (turn > 0) out = out.replace(BYLINE, '');

  const rawTail = raw.trimEnd().split(/\s+/).pop() ?? '';
  const cutByPoller = raw.length >= RAW_TITLE_MAX && out === paras.join(' ') && out.endsWith(rawTail) && !SENTENCE_END.test(out);
  if (cutByPoller) {
    const sentences = splitSentences(out);
    out = sentences.length > 1 ? sentences.slice(0, -1).join(' ') : `${out.replace(/\s+\S+$/, '')}…`;
  }
  return out;
}

/** Sentences of a headline; the last one may lack its full stop. */
export function splitSentences(s: string): string[] {
  return s.match(/[^.!?…]+(?:[.!?…]+["”’')\]]?(?=\s|$)|$)\s*/g)?.map((x) => x.trim()).filter(Boolean) ?? [s];
}

/**
 * Shorten to at most `max` units of `measure` without cutting a word: whole
 * sentences first, then whole words with "…". Never returns an empty string
 * when the first word fits.
 */
export function fitHeadline(headline: string, max: number, measure: (s: string) => number = graphemeLength): string {
  if (measure(headline) <= max) return headline;
  let sentences = splitSentences(headline);
  const turn = sentences.findIndex((s, i) => i > 0 && NEWS_TURN.test(s));
  if (turn > 0) {
    // The background goes before the news does.
    sentences = sentences.slice(turn);
    headline = sentences.join(' ');
    if (measure(headline) <= max) return headline;
  }
  for (let n = sentences.length - 1; n >= 1; n--) {
    const s = sentences.slice(0, n).join(' ');
    if (measure(s) <= max) return s;
  }
  const words = headline.split(' ');
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (measure(`${next}…`) > max) break;
    out = next;
  }
  return out ? `${out.replace(/[\s,;:\-–—]+$/, '')}…` : '';
}

// ── Watchboard context ───────────────────────────────────────────────────────

/** Context older than this is not "context" any more. */
export const CONTEXT_MAX_AGE_DAYS = 14;
/** Longest event title quoted in the context line. */
export const CONTEXT_EVENT_TITLE_MAX = 120;
/** Longest KPI value quoted in the context line. */
const CONTEXT_KPI_VALUE_MAX = 40;

export type AlertContext =
  | { kind: 'event'; date: string; title: string }
  | { kind: 'kpi'; label: string; value: string; asOf: string; contested: boolean };

export interface ContextEvent { date: string; title: string; status?: string }
export interface ContextKpi {
  label: string;
  value: string;
  lastUpdated?: string;
  contested?: boolean;
  dayCounter?: unknown;
}

const STOP = new Set([
  'about', 'after', 'against', 'amid', 'among', 'also', 'been', 'before', 'being', 'between', 'could', 'during',
  'from', 'have', 'into', 'just', 'last', 'more', 'most', 'near', 'over', 'says', 'said', 'than', 'that', 'their',
  'them', 'then', 'there', 'these', 'they', 'this', 'those', 'three', 'under', 'until', 'upon', 'were', 'what',
  'when', 'where', 'which', 'while', 'will', 'with', 'within', 'without', 'would', 'year', 'years', 'week', 'today',
  // KPI-label boilerplate that matches everything
  'total', 'estimated', 'estimate', 'confirmed', 'number', 'days', 'since', 'current', 'latest', 'reported',
  'percent', 'rate', 'level', 'official', 'count', 'status', 'cumulative', 'overall',
  // Spanish function and boilerplate words (a Spanish headline against a served Spanish KPI label)
  'para', 'sobre', 'entre', 'desde', 'hasta', 'tras', 'segun', 'como', 'pero', 'este', 'esta', 'estos', 'estas',
  'tambien', 'donde', 'cuando', 'porque', 'sido', 'tiene', 'tienen', 'hace', 'ante', 'contra', 'durante',
  'nuevo', 'nueva', 'dias', 'actual', 'oficial', 'estimado', 'confirmados', 'reportados',
]);

function stem(w: string): string {
  return w.replace(/(?:ings|ing|ies|ied|es|ed|s)$/, '') || w;
}

/** Meaningful word stems of a text, minus the given identity words. */
export function contentStems(text: string, exclude: Set<string> = new Set()): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) ?? []) {
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    const s = stem(w);
    if (!exclude.has(s)) out.add(s);
  }
  return out;
}

const DAY_MS = 86_400_000;
const isoDay = (s: string | undefined): string | null => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/**
 * One line of context from the tracker's own data, or undefined. Never
 * invented: every word comes from kpis.json or an event partition.
 *
 *   1. A KPI whose label shares two meaningful words with the headline, or one
 *      that is at least half of the label (the tracker's own name words do
 *      not count), re-verified within
 *      CONTEXT_MAX_AGE_DAYS. Most shared words wins, then the newest, then
 *      file order. Calendar counters are skipped.
 *   2. Otherwise the newest event of the last CONTEXT_MAX_AGE_DAYS that is
 *      not marked unverified, is not this same story, shares two meaningful
 *      words with the headline, and has a title short enough to quote whole.
 */
export function pickAlertContext(input: {
  headline: string;
  /** Tracker slug, name, short name: words that match every headline of the tracker. */
  trackerWords: string[];
  kpis: ContextKpi[];
  /** Events, any order; `date` is the partition day (YYYY-MM-DD). */
  events: ContextEvent[];
  now: Date;
  isSameStory?: (eventTitle: string) => boolean;
}): AlertContext | undefined {
  const today = input.now.toISOString().slice(0, 10);
  const from = new Date(input.now.getTime() - CONTEXT_MAX_AGE_DAYS * DAY_MS).toISOString().slice(0, 10);
  const inWindow = (d: string | null): d is string => !!d && d >= from && d <= today;

  const identity = contentStems(input.trackerWords.join(' ').replace(/-/g, ' '));
  const headWords = contentStems(input.headline, identity);
  let best: { kpi: ContextKpi; asOf: string; overlap: number; i: number } | null = null;
  input.kpis.forEach((kpi, i) => {
    const asOf = isoDay(kpi.lastUpdated);
    if (!inWindow(asOf) || kpi.dayCounter) return;
    const value = kpi.value?.trim();
    if (!value || value.length > CONTEXT_KPI_VALUE_MAX || !kpi.label?.trim()) return;
    let overlap = 0;
    const label = contentStems(kpi.label, identity);
    for (const w of label) if (headWords.has(w)) overlap++;
    // One word of a long label is a coincidence, not the same matter.
    if (overlap === 0 || (overlap === 1 && label.size > 2)) return;
    if (!best || overlap > best.overlap || (overlap === best.overlap && asOf > best.asOf)) best = { kpi, asOf, overlap, i };
  });
  if (best) {
    const { kpi, asOf } = best as { kpi: ContextKpi; asOf: string };
    return { kind: 'kpi', label: kpi.label.trim(), value: kpi.value.trim(), asOf, contested: kpi.contested === true };
  }

  const events = input.events
    .map((e, i) => ({ e, i, date: isoDay(e.date) }))
    .filter((x): x is { e: ContextEvent; i: number; date: string } => inWindow(x.date))
    .sort((a, b) => (a.date === b.date ? a.i - b.i : a.date < b.date ? 1 : -1));
  for (const { e, date } of events) {
    const title = e.title?.replace(/\s+/g, ' ').trim();
    if (!title || title.length > CONTEXT_EVENT_TITLE_MAX) continue;
    if (e.status === 'unverified') continue;
    if (input.isSameStory?.(title)) continue;
    // The newest event of the topic is not context by being the newest: it has to be about the same thing.
    if ([...contentStems(title, identity)].filter((w) => headWords.has(w)).length < 2) continue;
    return { kind: 'event', date, title };
  }
  return undefined;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Dec 12", or "Dec 12, 2025" outside the current year. */
export function shortDate(iso: string, now: Date): string {
  const [y, m, d] = iso.split('-').map(Number);
  const md = `${MONTHS[m - 1]} ${d}`;
  return y === now.getUTCFullYear() ? md : `${md}, ${y}`;
}

/** The context line's text, in the message's language. */
export function contextLine(c: AlertContext, now: Date, lang: AlertLang = 'en'): string {
  if (lang === 'es') {
    if (c.kind === 'event') return `Antes en este tema (${esShortDate(c.date, now) ?? c.date}): ${c.title}`;
    return `En el tracker: ${c.label}: ${c.value}, al ${esShortDate(c.asOf, now) ?? c.asOf}${c.contested ? ' (en disputa)' : ''}`;
  }
  if (c.kind === 'event') return `Previously on the tracker (${shortDate(c.date, now)}): ${c.title}`;
  return `On the tracker: ${c.label}: ${c.value}, as of ${shortDate(c.asOf, now)}${c.contested ? ' (contested)' : ''}`;
}

// ── The message ──────────────────────────────────────────────────────────────

export interface AlertInput {
  title: string;
  url: string;
  /** Tracker slug, used only to build the link. */
  tracker: string;
  /** Tracker display name; the slug is never shown as a label. */
  trackerName?: string;
  /** Short name ("Ukraine"), preferred in the link text. */
  trackerShortName?: string;
  /** The tracker's own emoji (tracker.json `icon`), the one the social posts use. */
  icon?: string;
  /** One-sentence tracker description, for the Bluesky link card. */
  trackerDescription?: string;
  publisher: AlertPublisher;
  /** Independent publishers carrying the story (shown when ≥ 2). */
  sources?: number;
  /** Language of the headline, and of the whole message: labels follow it. */
  lang: AlertLang;
  /** From pickAlertContext(); omitted when the tracker has nothing reliable. */
  context?: AlertContext;
  /** Clock for the context dates. */
  now?: Date;
}

export const ALERT_DISCLOSURE = 'Automated alert, not yet verified';
export const ALERT_DISCLOSURE_ES = 'Alerta automática, sin verificar';

export function trackerUrl(slug: string, utm?: string, lang: AlertLang = 'en'): string {
  if (lang === 'es') return spanishTrackerUrl(slug, utm);
  return `${SITE_URL}/${slug}/${utm ? `?${utm}` : ''}`;
}

/** Labels of an alert, by language. */
const WORDS: Record<AlertLang, { disclosure: string; via: string; sources: string; source: string; on: string }> = {
  en: { disclosure: ALERT_DISCLOSURE, via: 'via', sources: 'sources', source: 'source', on: 'on Watchboard: what came before' },
  es: { disclosure: ALERT_DISCLOSURE_ES, via: 'vía', sources: 'fuentes', source: 'fuente', on: 'en Watchboard: lo que venía de antes' },
};

export function ogImageUrl(slug: string): string {
  return `${SITE_URL}/og/${slug}.png`;
}

/** "Reuters via Google News (tier 4) · 2 sources" — who published it, never the score. */
export function publisherLine(a: Pick<AlertInput, 'publisher' | 'sources'> & { lang?: AlertLang }): string {
  const w = WORDS[a.lang ?? 'en'];
  const p = a.publisher;
  const who = p.via && p.via !== p.name ? `${p.name} ${w.via} ${p.via}` : p.name;
  const parts = [`${who} (tier ${p.tier})`];
  if ((a.sources ?? 0) >= CORROBORATION_MIN_SOURCES) parts.push(`${a.sources} ${w.sources}`);
  return parts.join(' · ');
}

function trackerLabel(a: AlertInput): string {
  const short = a.trackerShortName?.trim();
  if (a.lang === 'es') {
    if (short) return /\btracker\b/i.test(short) ? short : `Tracker de ${short}`;
    return a.trackerName?.trim() || 'Tracker';
  }
  if (short) return /\btracker\b/i.test(short) ? short : `${short} tracker`;
  return a.trackerName?.trim() || 'Tracker';
}

/** A piece of a line: text, optionally a link and a style (Telegram only). */
interface Seg { text: string; href?: string; style?: 'b' | 'i' }
type Line = Seg[];

interface Parts {
  head: string;
  context?: string;
  /** Telegram only: the tracker link line. Bluesky carries the tracker as a link card. */
  link?: Line;
  foot: Line;
}

function layout(p: Parts, opts: { boldHead: boolean; italicFoot: boolean }): Line[] {
  const lines: Line[] = [[{ text: p.head, ...(opts.boldHead ? { style: 'b' as const } : {}) }]];
  if (p.context || p.link) lines.push([]);
  if (p.context) lines.push([{ text: p.context }]);
  if (p.link) lines.push(p.link);
  lines.push([]);
  lines.push(opts.italicFoot ? p.foot.map((s) => ({ ...s, style: 'i' as const })) : p.foot);
  return lines;
}

const plainOf = (lines: Line[]) => lines.map((l) => l.map((s) => s.text).join('')).join('\n');

/**
 * Fit the message: drop the context line first, then shorten the headline by
 * whole sentences, then by whole words. The footer (honesty line) and the
 * link are never dropped.
 */
function fit(a: AlertInput, build: (head: string, context?: string) => Line[], max: number, measure: (s: string) => number): Line[] {
  const now = a.now ?? new Date();
  const headline = cleanHeadline(a.title, a.publisher);
  const icon = a.icon?.trim();
  const head = (h: string) => (icon ? `${icon} ${h}` : h);
  const context = a.context ? contextLine(a.context, now, a.lang) : undefined;

  let lines = build(head(headline), context);
  if (measure(plainOf(lines)) <= max) return lines;
  lines = build(head(headline));
  const over = measure(plainOf(lines)) - max;
  if (over <= 0) return lines;
  const room = measure(headline) - over;
  return build(head(fitHeadline(headline, room, measure) || headline));
}

/** Telegram's sendMessage limit, in characters of text after entity parsing. */
export const TELEGRAM_MAX_CHARS = 4096;

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => escHtml(s).replace(/"/g, '&quot;');

export interface TelegramAlertMessage {
  /** HTML (parse_mode "HTML"): every piece of outside text is escaped. */
  html: string;
  /**
   * Link preview: the tracker page, so the preview shows its card, with the
   * day in the address, because Telegram keeps the preview of an address: the
   * alerts of 24 Dec 2026 showed cards weeks old.
   */
  previewUrl: string;
}

/**
 *   🇺🇦 <b>Headline</b>
 *
 *   Previously on the tracker (Dec 12): …
 *   <a>Ukraine tracker on Watchboard: what came before</a>
 *
 *   <i>Automated alert, not yet verified · BBC (tier 2) · <a>source</a></i>
 */
export function formatTelegramAlert(a: AlertInput): TelegramAlertMessage {
  const w = WORDS[a.lang];
  const link = trackerUrl(a.tracker, `utm_source=${a.lang === 'es' ? 'telegram_es' : 'telegram'}&utm_medium=alert`, a.lang);
  const build = (head: string, context?: string) => layout({
    head,
    context,
    link: [{ text: `${trackerLabel(a)} ${w.on}`, href: link }],
    foot: [{ text: `${w.disclosure} · ${publisherLine(a)} · ` }, { text: w.source, href: a.url }],
  }, { boldHead: true, italicFoot: true });
  const lines = fit(a, build, TELEGRAM_MAX_CHARS, (s) => s.length);
  const html = lines.map((l) => {
    const inner = l.map((s) => (s.href ? `<a href="${escAttr(s.href)}">${escHtml(s.text)}</a>` : escHtml(s.text))).join('');
    const style = l[0]?.style;
    return style && l.every((s) => s.style === style) ? `<${style}>${inner}</${style}>` : inner;
  }).join('\n');
  return { html, previewUrl: `${link}&v=${(a.now ?? new Date()).toISOString().slice(0, 10).replace(/-/g, '')}` };
}

export interface BskyLinkFacet {
  index: { byteStart: number; byteEnd: number };
  features: { $type: 'app.bsky.richtext.facet#link'; uri: string }[];
}

/** The tracker page as an external link card; the poster uploads `thumbUrl`. */
export interface BlueskyCard {
  uri: string;
  title: string;
  description: string;
  thumbUrl: string;
}

export interface BlueskyAlertRecord {
  text: string;
  facets: BskyLinkFacet[];
  langs: string[];
  card?: BlueskyCard;
}

/** Bluesky's post limit, in graphemes. */
export const BSKY_MAX_GRAPHEMES = 300;
/** Bluesky's limit for an external card's description, in graphemes. */
const BSKY_CARD_DESCRIPTION_MAX = 300;

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export function graphemeLength(s: string): number {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}

/** "reuters.com/world/middle-east/…" — a short visible form of a URL. */
export function shortLinkText(url: string, max = 40): string {
  let shown = url.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '');
  if (shown.length > max) shown = `${shown.slice(0, max - 1)}…`;
  return shown;
}

/**
 *   🇺🇦 Headline
 *
 *   Previously on the tracker (Dec 12): …
 *
 *   Automated alert, not yet verified · BBC (tier 2) · source
 *   [card: the tracker page with its OG image]
 *
 * `source` is a link facet to the original. `langs` is the message's one
 * language: ['en'], or ['es'] for a Spanish alert (Spanish account only).
 */
export function formatBlueskyAlert(a: AlertInput): BlueskyAlertRecord {
  const w = WORDS[a.lang];
  const build = (head: string, context?: string) => layout({
    head,
    context,
    foot: [{ text: `${w.disclosure} · ${publisherLine(a)} · ` }, { text: w.source, href: a.url }],
  }, { boldHead: false, italicFoot: false });
  const lines = fit(a, build, BSKY_MAX_GRAPHEMES, graphemeLength);

  const enc = new TextEncoder();
  const facets: BskyLinkFacet[] = [];
  let bytes = 0;
  lines.forEach((line, i) => {
    if (i > 0) bytes += 1; // "\n"
    for (const s of line) {
      const n = enc.encode(s.text).length;
      if (s.href) facets.push({ index: { byteStart: bytes, byteEnd: bytes + n }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: s.href }] });
      bytes += n;
    }
  });

  const name = a.trackerName?.trim() || trackerLabel(a);
  // tracker.json descriptions are English: the Spanish card says what the page is.
  const description = a.lang === 'es'
    ? 'Tema en vivo con cronología, cifras y el nivel de cada fuente.'
    : a.trackerDescription?.trim()
      ? fitHeadline(a.trackerDescription.replace(/\s+/g, ' ').trim(), BSKY_CARD_DESCRIPTION_MAX)
      : 'Live tracker with sourced timeline, figures and source tiers.';
  return {
    text: plainOf(lines),
    facets,
    langs: [a.lang],
    card: {
      uri: trackerUrl(a.tracker, `utm_source=${a.lang === 'es' ? 'bluesky_es' : 'bluesky'}&utm_medium=alert`, a.lang),
      title: `${name} · Watchboard`,
      description,
      thumbUrl: ogImageUrl(a.tracker),
    },
  };
}
