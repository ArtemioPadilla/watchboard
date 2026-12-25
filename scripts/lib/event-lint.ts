/**
 * event-lint.ts — deterministic quality rules for tracker events.
 *
 * Pure: no file system, no git, no network. `scripts/lint-new-events.ts`
 * feeds it the events a run added plus the tracker's existing events, and
 * optionally page text it fetched (`--fetch`).
 *
 * Every rule comes from a defect the 2026-12 fact-check found in production
 * (docs/reviews/2026-12/audits/fact-check-*.md, prompts-ia.md §7 R4):
 *
 *   source-tier        a source labelled better than the fixed table allows
 *                      (Google News at tier 2, Le Monde at tier 1)
 *   thumbnail-is-page  `media[].thumbnail` is the article URL, not an image
 *   year-imprecise     `year: "2026"` on a dated event: unsortable, and every
 *                      export that reads `year` loses the date
 *   url-already-cited  the source URL already backs an earlier event of the
 *                      same tracker: a duplicate, or old news re-filed
 *   possible-duplicate a near-identical title within ±14 days
 *   stale-source       every dated source predates the event's date by
 *                      2+ days: the date is the feed's, not the event's
 *   old-source         the same, by more than OLD_SOURCE_DAYS: a page of May
 *                      2025 filed as news of May 2026 (2026-12-25: a dozen
 *                      massacres of the Sahel, five years apart). A page that
 *                      announced the day is the exception; settle-published.ts
 *                      opens it, and takes the event out when it does not
 *   figure-not-in-source a number in the title that no available source text
 *                      contains (only where a source text is available)
 *   unverified-high-impact an event the one "unverified" rule
 *                      (`verificationStatus`, src/lib/event-verification.ts)
 *                      marks — a breaking or deadly event without a tier ≤ 2
 *                      source or two independent ones, a partition event
 *                      whose sources are all tier 4, a high-impact event
 *                      whose source the agent could not read — and that is
 *                      not marked `status: "unverified"` (E4-09; the "300%
 *                      tariffs" and "Hamas military wing chief" claims)
 *   duplicate-happening the same fact as an event of ANOTHER tracker — ON-06
 *                      would group the two (same article within two days,
 *                      agreeing titles) — without linking it through
 *                      `happening` (ontology plan ON-07, §6.3 step 5: the
 *                      NPR 14-point proposal written five times)
 *
 *   report-date        every source is an aggregator's link, so the only day on
 *                      record is the report's, and the text does not say so
 *                      (2026-12-24: four of six such events had happened
 *                      before)
 *
 *   title-style        a title in Title Case, or longer than an opening text
 *                      can take: the style book asks for one fact
 *
 *   internal-text      a pipeline note in the reader's text: "could not be
 *                      opened (HTTP 403)", "per a feed summary", "by this
 *                      job", "Watchboard" (2026-12-20 audit: 178 of 435
 *                      December files). It belongs in `confidenceReason`;
 *                      scripts/fix-event-lint.ts moves the unambiguous ones
 *
 * Severity: `error` where the rule is certain, `warning` where it is a
 * heuristic. Thresholds are constants below, each with its reason.
 */
import { checkSourceTier, hostMatches, hostOf, isAggregatorHost, isOfficialHost, REFERENCE_HOSTS } from '../../src/lib/source-tiers';
import { verificationStatus } from '../../src/lib/event-verification';
import { typeIdFor } from '../../src/lib/ontology/event-types';
import { HEADLINE_AIM, isTitleCase } from './house-style';
import { findInternalTextInEvent } from './internal-text';

export type RuleId =
  | 'source-tier'
  | 'thumbnail-is-page'
  | 'year-imprecise'
  | 'url-already-cited'
  | 'possible-duplicate'
  | 'stale-source'
  | 'old-source'
  | 'figure-not-in-source'
  | 'unverified-high-impact'
  | 'unmapped-type'
  | 'duplicate-happening'
  | 'internal-text'
  | 'report-date'
  | 'title-style'
  | 'duplicate-id'
  | 'invalid-file';

export type Severity = 'error' | 'warning';

export interface LintIssue {
  rule: RuleId;
  severity: Severity;
  tracker: string;
  /** Repo-relative path of the file that holds the event. */
  file: string;
  id: string;
  message: string;
}

/** One event of a tracker, as the rules see it. */
export interface EventRef {
  tracker: string;
  file: string;
  id: string;
  /** YYYY-MM-DD: partition date, or the resolved `year` for timeline.json events. */
  date: string | null;
  title: string;
  /** Normalised source URLs. */
  urls: string[];
  /** Added by the run being linted. */
  isNew: boolean;
  /** Total order over the tracker's events: (date, file, position). */
  order: number;
}

/** Text known for a source URL: a feed headline from the triage log, or a fetched page. */
export interface SourceText {
  title?: string;
  text?: string;
  /** YYYY-MM-DD from `article:published_time` / JSON-LD, when fetched. */
  publishedAt?: string;
  origin: 'triage-log' | 'fetch';
}

export interface LintContext {
  tracker: string;
  temporal: 'live' | 'historical';
  /** Repo-relative file path. */
  file: string;
  /** Whether the event lives in a daily partition (`data/events/*.json`). */
  partitioned: boolean;
  self: EventRef;
  /** Every event of the tracker in the linted tree, `self` included. */
  corpus: EventRef[];
  now: Date;
  /** Keyed by `normalizeUrl()`. */
  sourceTexts?: Map<string, SourceText>;
  /** The run that added the event was a breaking-news run (every new event is high impact). */
  breaking?: boolean;
  /**
   * Events of other trackers that ON-06's matcher (scripts/ontology/lib/happenings.ts)
   * would group with this one, computed by the caller over the whole corpus
   * (scripts/ontology/ingest-duplicates.ts). Absent: the rule does not run.
   */
  happeningMatches?: HappeningMatch[];
}

/** One event of another tracker that tells the same fact (ON-06 pair). */
export interface HappeningMatch {
  /** tracker/event id. */
  other: string;
  otherDate: string | null;
  otherTitle: string;
  /** The id that links to it: its happening, the one ON-06 gives the pair, or the id the ingest context offers. */
  link: string | null;
  otherHappening: string | null;
  /** Which ON-06 rule confirms the pair ("ON-06 rule 1"…). */
  rule: string;
  /** The other event was added by the same run (two trackers wrote it at once). */
  otherIsNew: boolean;
}

// ── Thresholds ──

/**
 * A source dated this many days or more before the event's date makes the
 * date suspect. The fact-check accepted ±1 day (UTC partitions put late-night
 * events on the next day), so 2 is the first gap it counted as a wrong date.
 */
export const STALE_SOURCE_DAYS = 2;

/** Past this gap it is no zone and no late report: another year's story under this year's date. */
export const OLD_SOURCE_DAYS = 60;

/** An earlier event citing the same URL this many days back is old news, not a same-day duplicate. */
export const OLD_NEWS_DAYS = 3;

/**
 * Title-duplicate window. The review manifest dedupes ±2 days; the
 * fact-check's duplicates arrived 6-13 days after the original, so ±14.
 */
export const DUPLICATE_WINDOW_DAYS = 14;

/**
 * Two titles are flagged when they share at least this many content words and
 * that is at least this fraction of the shorter title. Calibrated on the
 * corpus (Oct-Dec 2026): looser settings flag hundreds of distinct strikes in
 * the same war; these flag the re-filed "Trump suspends Diversity Visa" and
 * "11 Indian crew injured in Hormuz" pairs.
 */
export const DUPLICATE_MIN_SHARED = 4;
export const DUPLICATE_MIN_OVERLAP = 0.75;

// ── URLs ──

const TRACKING_PARAM = /^(utm_[a-z_]+|at_[a-z_]+|fbclid|gclid|dclid|mc_cid|mc_eid|ocid|cmpid|cmp|smid|taid|mod|ref|ref_src|src|guccounter|guce_referrer[a-z_]*|ito|sh|sr_share|share|output|outputtype|amp|s|t|cid|xtor|partner|rss|feed|campaign_id|__twitter_impression|spm|hl|gl|ceid|oc)$/i; // hl/gl/ceid/oc: Google News locale and click params

/** Comparable form of a URL: host without www/m, no fragment, no tracking params, no trailing slash. */
export function normalizeUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = hostOf(u.href);
  if (!host) return null;
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAM.test(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join('&')}` : '';
  const path = u.pathname.replace(/\/+$/, '');
  return `${host}${path}${query}`;
}

/** Pages that legitimately back many events: live blogs, standing official pages, section fronts. */
export function isStandingPage(normalized: string): boolean {
  const slash = normalized.indexOf('/');
  const host = slash < 0 ? normalized : normalized.slice(0, slash);
  const path = slash < 0 ? '' : normalized.slice(slash);
  if (/\/(live|liveblog|live-blog|live-updates|live-news)(\/|$)|live-updates|\/en-direct\//i.test(path)) return true;
  if (isOfficialHost(host)) return true;
  if (REFERENCE_HOSTS.some((d) => hostMatches(host, d))) return true; // a wiki timeline backs every event it lists
  const segments = path.split('/').filter(Boolean);
  if (segments.length <= 1) return true;
  return /\/index\.[a-z]+$/i.test(path);
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Publication date written into a URL's path, when there is one:
 * `/2026/10/13/`, `/2026-10-03/`, `/20261009-slug`, `-november-4-2026`.
 * Aggregator URLs are opaque and return null.
 */
export function urlDate(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = hostOf(u.href);
  if (!host || isAggregatorHost(host)) return null;
  let path = u.pathname.toLowerCase();
  try {
    path = decodeURIComponent(path);
  } catch {
    /* malformed escape: match on the raw path */
  }
  let m = path.match(/(?:^|\/)((?:19|20)\d{2})\/(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(?=\/|$)/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = path.match(/(?:^|[/_-])((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?=$|[/_.-])/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = path.match(/(?:^|[/_-])((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=$|[/_.-])/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = path.match(/(?:^|[/_-])(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*-(\d{1,2})-((?:19|20)\d{2})(?=$|[/_.-])/);
  if (m) return isoDate(+m[3], MONTHS[m[1]], +m[2]);
  m = path.match(/(?:^|[/_-])(\d{1,2})-(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*-((?:19|20)\d{2})(?=$|[/_.-])/);
  if (m) return isoDate(+m[3], MONTHS[m[2]], +m[1]);
  return null;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ── Titles ──

const STOPWORDS = new Set(
  ('a an the of in on at to for from by with and or but as is are was were be been has have had it its this that these those ' +
    'after before over under into amid says said say claims claim more than per via against between during while not no up down ' +
    'out about off new us u.s says amid also who what when where how why will would could may might can de la el en los las y del')
    .split(' '),
);

const NUMBER_WORDS = new Set(
  'one two three four five six seven eight nine ten eleven twelve first second third fourth fifth sixth seventh eighth ninth tenth'.split(' '),
);

/** Content words of a title, lowercased and crudely singularised. Numbers keep their separators. */
export function titleTokens(title: string): Set<string> {
  const out = new Set<string>();
  const words = title.toLowerCase().replace(/[’']/g, "'").match(/\d[\d,.]*\d|\d|[\p{L}]+(?:'[\p{L}]+)?/gu) ?? [];
  for (let w of words) {
    w = w.replace(/'s$/, '');
    if (/^\d/.test(w)) {
      out.add(w.replace(/,/g, ''));
      continue;
    }
    if (STOPWORDS.has(w) || w.length < 3) continue;
    if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
    else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    out.add(w);
  }
  return out;
}

function quantities(tokens: Set<string>): Set<string> {
  // Years are context, not a quantity: "2026" in both titles says nothing.
  return new Set([...tokens].filter((t) => (/^\d/.test(t) && !/^(19|20)\d{2}$/.test(t)) || NUMBER_WORDS.has(t)));
}

export interface TitleSimilarity {
  shared: number;
  overlap: number;
  /** Both titles carry quantities and none is shared: "4,410 cases" vs "4,588 cases" are different updates. */
  conflictingQuantities: boolean;
}

export function titleSimilarity(a: string, b: string): TitleSimilarity {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  const min = Math.min(ta.size, tb.size);
  const qa = quantities(ta);
  const qb = quantities(tb);
  const conflictingQuantities = qa.size > 0 && qb.size > 0 && ![...qa].some((q) => qb.has(q));
  return { shared, overlap: min ? shared / min : 0, conflictingQuantities };
}

export function isNearDuplicateTitle(a: string, b: string): boolean {
  const s = titleSimilarity(a, b);
  return !s.conflictingQuantities && s.shared >= DUPLICATE_MIN_SHARED && s.overlap >= DUPLICATE_MIN_OVERLAP;
}

/**
 * Figures in a title worth checking against a source: two or more digits, or a
 * number carrying a unit (%, $, €, million...). Years and day-of-month after a
 * month name are not figures.
 */
export function titleFigures(title: string): string[] {
  const out: string[] = [];
  const re = /([$€£]\s?)?(\d[\d,.]*\d|\d)(\s?(?:%|percent|per cent|million|billion|trillion|bn|m\b|k\b))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(title))) {
    const raw = m[2];
    const before = title.slice(Math.max(0, m.index - 5), m.index).toLowerCase();
    const digits = raw.replace(/[,.]/g, '');
    if (/^(19|20)\d{2}$/.test(raw)) continue; // a year
    if (/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s$/.test(before)) continue; // "Oct 9"
    if (!m[1] && !m[3] && digits.length < 2) continue;
    out.push(raw.replace(/,/g, '').replace(/\.$/, ''));
  }
  return [...new Set(out)];
}

/** Does `text` contain the figure? Thousands separators and spacing do not matter. */
export function textHasFigure(text: string, figure: string): boolean {
  const flat = text.replace(/(\d)[,   ](?=\d{3}\b)/g, '$1');
  const esc = figure.replace(/\./g, '\\.');
  return new RegExp(`(^|[^\\d.])${esc}($|[^\\d]|\\.(?!\\d))`).test(flat);
}

// ── Rules ──

const FULL_DATE = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}$/i;

function issue(ctx: LintContext, rule: RuleId, severity: Severity, message: string): LintIssue {
  return { rule, severity, tracker: ctx.tracker, file: ctx.file, id: ctx.self.id, message };
}

function sourcesOf(ev: Record<string, unknown>): Array<{ name?: unknown; url?: unknown; tier?: unknown }> {
  return Array.isArray(ev.sources) ? ev.sources.filter((s) => s && typeof s === 'object') : [];
}

function ruleSourceTier(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const out: LintIssue[] = [];
  for (const s of sourcesOf(ev)) {
    const v = checkSourceTier(s);
    if (!v) continue;
    const label = typeof s.name === 'string' ? s.name : '?';
    out.push(issue(ctx, 'source-tier', v.severity, `"${label}": ${v.message}`));
  }
  return out;
}

function ruleThumbnail(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  if (!Array.isArray(ev.media)) return [];
  const sourceUrls = new Set(sourcesOf(ev).map((s) => normalizeUrl(s.url)).filter(Boolean));
  const out: LintIssue[] = [];
  for (const m of ev.media) {
    if (!m || typeof m !== 'object') continue;
    const { url, thumbnail } = m as { url?: unknown; thumbnail?: unknown };
    const t = normalizeUrl(thumbnail);
    if (!t) continue;
    const host = hostOf(thumbnail as string);
    if (t === normalizeUrl(url) || sourceUrls.has(t)) {
      out.push(issue(ctx, 'thumbnail-is-page', 'error', `thumbnail is the article URL, not an image: ${String(thumbnail).slice(0, 120)}`));
    } else if (host && isAggregatorHost(host)) {
      out.push(issue(ctx, 'thumbnail-is-page', 'error', `thumbnail points at an aggregator page: ${String(thumbnail).slice(0, 120)}`));
    }
  }
  return out;
}

function ruleYear(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const year = String(ev.year ?? '').trim();
  if (FULL_DATE.test(year) || /^\d{4}-\d{2}-\d{2}$/.test(year)) return [];
  if (ctx.partitioned) {
    const hint = ctx.self.date ? ` (the partition says ${ctx.self.date}; write e.g. "${formatYear(ctx.self.date)}")` : '';
    return [issue(ctx, 'year-imprecise', 'error', `year "${year}" has no day and month${hint}`)];
  }
  // timeline.json: background eras of a live tracker and every historical
  // tracker legitimately carry bare years. A current-year event on a live
  // tracker does not.
  if (ctx.temporal === 'live' && /^\d{4}$/.test(year) && Number(year) >= ctx.now.getUTCFullYear()) {
    return [issue(ctx, 'year-imprecise', 'error', `year "${year}" has no day and month on a live tracker's current-year event`)];
  }
  return [];
}

function formatYear(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const name = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
  return `${name} ${d}, ${y}`;
}

/** Events the rule may compare against: everything older, and earlier new events of the same run. */
function priorEvents(ctx: LintContext): EventRef[] {
  return ctx.corpus.filter((r) => r !== ctx.self && (!r.isNew || r.order < ctx.self.order));
}

function ruleUrlAlreadyCited(ctx: LintContext, prior: EventRef[]): LintIssue[] {
  // Live blogs and standing official pages back many events by design.
  const urls = [...new Set(ctx.self.urls)].filter((u) => !isStandingPage(u));
  if (urls.length === 0) return [];
  const hits = urls.map((u) => {
    const earlier = prior.filter((r) => r.urls.includes(u));
    if (earlier.length === 0) return { u, first: null, gap: null };
    const first = earlier.reduce((a, b) => (a.order < b.order ? a : b));
    const gap = first.date && ctx.self.date ? daysBetween(first.date, ctx.self.date) : null;
    return { u, first, gap };
  });
  const where = (r: EventRef) => `${r.id}${r.date ? ` (${r.date})` : ''}`;

  // Every source already backed an event days ago: nothing here is new.
  const old = hits.filter((h) => h.first && h.gap !== null && h.gap >= OLD_NEWS_DAYS);
  if (old.length === hits.length) {
    const h = old.reduce((a, b) => ((a.gap ?? 0) <= (b.gap ?? 0) ? a : b));
    return [issue(ctx, 'url-already-cited', 'error', `old news: every source was already cited at least ${h.gap} days earlier (${h.u} by ${where(h.first!)})`)];
  }

  // Same article behind another event of the same days. One roundup article
  // can support two distinct events, so this is an error only when the
  // titles also say the same thing.
  const recent = hits.filter((h) => h.first && (h.gap === null || h.gap < OLD_NEWS_DAYS));
  for (const h of recent) {
    const sim = titleSimilarity(ctx.self.title, h.first!.title);
    if (!sim.conflictingQuantities && sim.shared >= 3 && sim.overlap >= 0.5) {
      return [issue(ctx, 'url-already-cited', 'error', `duplicate: same source (${h.u}) and a similar title as ${where(h.first!)}: "${h.first!.title.slice(0, 100)}"`)];
    }
  }
  if (recent.length) {
    const h = recent[0];
    return [issue(ctx, 'url-already-cited', 'warning', `shares source ${h.u} with ${where(h.first!)}; check it is a different development`)];
  }
  return [];
}

function ruleDuplicateTitle(ctx: LintContext, prior: EventRef[]): LintIssue[] {
  if (!ctx.self.date || !ctx.self.title) return [];
  for (const r of prior) {
    if (!r.date || !r.title) continue;
    if (Math.abs(daysBetween(r.date, ctx.self.date)) > DUPLICATE_WINDOW_DAYS) continue;
    if (r.urls.some((u) => ctx.self.urls.includes(u))) continue; // already reported by url-already-cited
    if (isNearDuplicateTitle(ctx.self.title, r.title)) {
      return [issue(ctx, 'possible-duplicate', 'warning', `title is nearly identical to ${r.id} (${r.date}): "${r.title.slice(0, 100)}"`)];
    }
  }
  return [];
}

function ruleStaleSource(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const eventDate = ctx.self.date;
  if (!eventDate) return [];
  const dated: Array<{ url: string; date: string; how: string }> = [];
  for (const s of sourcesOf(ev)) {
    if (typeof s.url !== 'string') continue;
    const fetched = ctx.sourceTexts?.get(normalizeUrl(s.url) ?? '')?.publishedAt;
    const d = fetched ?? urlDate(s.url);
    if (d) dated.push({ url: s.url, date: d, how: fetched ? 'published' : 'URL date' });
  }
  if (dated.length === 0) return [];
  // One fresh source is enough: older ones are often background links.
  if (dated.some((d) => daysBetween(d.date, eventDate) < STALE_SOURCE_DAYS)) return [];
  const newest = dated.reduce((a, b) => (a.date > b.date ? a : b));
  const gap = daysBetween(newest.date, eventDate);
  if (gap > OLD_SOURCE_DAYS) {
    return [issue(ctx, 'old-source', 'error', `event dated ${eventDate} but its newest source is from ${newest.date} (${newest.how}, ${gap} days earlier): file it under the day it happened, unless the page announced this day — ${newest.url.slice(0, 120)}`)];
  }
  return [
    issue(ctx, 'stale-source', 'error', `event dated ${eventDate} but its newest source is from ${newest.date} (${newest.how}, ${gap} days earlier): the date is probably the feed's, or this is old news — ${newest.url.slice(0, 120)}`),
  ];
}

/** Returns the issues plus whether any source text was available to check figures against. */
function ruleFigures(ev: Record<string, unknown>, ctx: LintContext): { issues: LintIssue[]; checked: boolean } {
  const figures = titleFigures(String(ev.title ?? ''));
  if (figures.length === 0 || !ctx.sourceTexts) return { issues: [], checked: figures.length === 0 };
  const texts: string[] = [];
  for (const s of sourcesOf(ev)) {
    const t = ctx.sourceTexts.get(normalizeUrl(s.url) ?? '');
    if (t) texts.push(`${t.title ?? ''}\n${t.text ?? ''}`);
  }
  if (texts.length === 0) return { issues: [], checked: false };
  const missing = figures.filter((f) => !texts.some((t) => textHasFigure(t, f)));
  return {
    checked: true,
    issues: missing.length
      ? [issue(ctx, 'figure-not-in-source', 'warning', `title figure${missing.length > 1 ? 's' : ''} ${missing.join(', ')} not found in the available source text`)]
      : [],
  };
}

/**
 * A high-impact event below the sourcing bar must say so. Certain once the
 * tiers are the table's, so an error: the fix is one field, or a better source.
 */
function ruleVerification(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  // The one rule (src/lib/event-verification.ts), the same mark-unverified-events.ts applies.
  const r = verificationStatus(ev, { breaking: ctx.breaking, scope: ctx.partitioned ? 'events' : 'timeline' });
  if (!r.status || ev.status === 'unverified') return [];
  const fix = r.rule === 'bar' ? 'cite a tier ≤ 2 source or a second independent one, or set "status": "unverified"' : 'set "status": "unverified"';
  return [issue(ctx, 'unverified-high-impact', 'error', `${r.reason}; ${fix}`)];
}

/**
 * A raw `type` that is neither a vocabulary id nor one of its aliases
 * (ontology/event-types.json). An error since 2026-12-20: the agents get the
 * vocabulary in their prompt (scripts/prompts/event-types.ts) and must
 * choose from it, and an invented word counts as `other` (18 % of the
 * corpus). The linter only runs on new events, so the old free-text types
 * stay as they are; normalize-new-data.ts still gives a slipped-through word
 * a provisional alias so the site resolves it.
 */
function ruleUnmappedType(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  if (typeof ev.type !== 'string' || !ev.type.trim()) return [];
  if (typeIdFor(ev.type) !== undefined) return [];
  return [
    issue(
      ctx,
      'unmapped-type',
      'error',
      `type "${ev.type}" is not in the event-type vocabulary (ontology/event-types.json): write one of the ids or words the prompt lists, e.g. "conflict.assault" or "military"`,
    ),
  ];
}

/**
 * The same fact as another tracker's event, not linked. A warning, never an
 * error (plan §6.3 step 5): the fix is a link or an extension of the other
 * event, and the weekly ON-06 refresh groups the pair anyway. Counted per run
 * as the ON-07 duplicate metric.
 */
function ruleDuplicateHappening(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const matches = ctx.happeningMatches ?? [];
  if (!matches.length) return [];
  const linkedTo = typeof ev.happening === 'string' ? ev.happening : null;
  if (linkedTo && matches.some((m) => m.link === linkedTo || m.otherHappening === linkedTo)) return [];
  const m = matches[0];
  const link = m.link ? `set "happening": "${m.link}"` : 'link it';
  const more = matches.length > 1 ? ` (and ${matches.length - 1} more)` : '';
  return [
    issue(
      ctx,
      'duplicate-happening',
      'warning',
      `same fact as ${m.other}${m.otherDate ? ` (${m.otherDate})` : ''}${more}, ${m.rule}${m.otherIsNew ? ', written in this same run' : ''}: "${m.otherTitle.slice(0, 100)}"; ${link} and keep only what is specific to ${ctx.tracker}`,
    ),
  ];
}

/** Pipeline notes in `title`, `detail` or `summary` (scripts/lib/internal-text.ts). */
const DATED_BY_REPORT = /\b(?:report(?:ed|s)?|published|said|wrote)\b[^.]*\b(?:on|dated)\s+(?:\w+day,?\s+)?(?:\d{1,2}\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|\b(?:on|late on|early on)\s+(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/i;

function ruleReportDate(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const sources = sourcesOf(ev);
  if (!ctx.partitioned || !sources.length || !sources.every((s) => isAggregatorHost(hostOf(s.url as string) ?? ''))) return [];
  if (DATED_BY_REPORT.test(String(ev.detail ?? ''))) return [];
  return [issue(ctx, 'report-date', 'warning', 'only an aggregator link is cited: say in `detail` the day of the report, or find the page and file the event under the day it happened')];
}

function ruleInternalText(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const hits = findInternalTextInEvent(ev);
  if (!hits.length) return [];
  const list = hits.map((h) => `${h.field}: "${h.match.slice(0, 60)}"`).join('; ');
  return [issue(ctx, 'internal-text', 'error', `pipeline note in the reader's text (${list}); put it in confidenceReason, never in title or detail`)];
}

export interface EventLintResult {
  issues: LintIssue[];
  /** False when the title has figures but no source text was available to check them. */
  figuresChecked: boolean;
}

/** The style book's title (scripts/lib/house-style.ts): sentence case, one fact, short. What has one answer, fix-event-lint.ts fixes. */
function ruleTitleStyle(ev: Record<string, unknown>, ctx: LintContext): LintIssue[] {
  const title = typeof ev.title === 'string' ? ev.title.trim() : '';
  const out: LintIssue[] = [];
  if (isTitleCase(title)) out.push(issue(ctx, 'title-style', 'warning', 'title in Title Case: write it in sentence case'));
  if (title.length > TITLE_MAX) out.push(issue(ctx, 'title-style', 'warning', `title of ${title.length} characters: one fact, about ${HEADLINE_AIM}`));
  return out;
}
/** Opening texts take an event's title only up to this length (scripts/sections/judge.ts HEADLINE). */
const TITLE_MAX = 140;

export function lintEvent(ev: Record<string, unknown>, ctx: LintContext): EventLintResult {
  const prior = priorEvents(ctx);
  const figures = ruleFigures(ev, ctx);
  const issues = [
    ...ruleSourceTier(ev, ctx),
    ...ruleThumbnail(ev, ctx),
    ...ruleYear(ev, ctx),
    ...ruleUrlAlreadyCited(ctx, prior),
    ...ruleDuplicateTitle(ctx, prior),
    ...ruleStaleSource(ev, ctx),
    ...ruleVerification(ev, ctx),
    ...ruleUnmappedType(ev, ctx),
    ...ruleDuplicateHappening(ev, ctx),
    ...ruleInternalText(ev, ctx),
    ...ruleReportDate(ev, ctx),
    ...ruleTitleStyle(ev, ctx),
    ...figures.issues,
  ];
  const dupId = prior.find((r) => r.id === ctx.self.id && r.file !== ctx.self.file);
  if (dupId) issues.push(issue(ctx, 'duplicate-id', 'error', `id already used by an event in ${dupId.file}`));
  return { issues, figuresChecked: figures.checked };
}

/** Build the rule-facing reference for an event. `file` is repo-relative. */
export function toEventRef(
  ev: Record<string, unknown>,
  tracker: string,
  file: string,
  partitionDate: string | null,
  isNew: boolean,
): EventRef {
  const date = partitionDate ?? resolveEventDateStrict(String(ev.year ?? ''));
  const urls = [...new Set(sourcesOf(ev).map((s) => normalizeUrl(s.url)).filter((u): u is string => !!u))];
  return {
    tracker,
    file,
    id: String(ev.id ?? '?'),
    date,
    title: typeof ev.title === 'string' ? ev.title : '',
    urls,
    isNew,
    order: 0,
  };
}

/**
 * Day-precise date of a `year` field, or null. Unlike `resolveEventDate` it
 * never assumes the current year for "Mar 1" (that would make a lint result
 * depend on the day it runs) and it accepts full month names.
 */
export function resolveEventDateStrict(year: string): string | null {
  const y = year.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(y)) return isoDate(+y.slice(0, 4), +y.slice(5, 7), +y.slice(8, 10));
  const m = y.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i);
  return m ? isoDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]) : null;
}
