/**
 * traffic-core.ts — pure half of scripts/metrics/traffic.ts: where visitors
 * come from and what they do (owner question 2026-12-18, "¿cómo va el
 * engagement y las visitas?").
 *
 * Nothing here touches the network or the disk, so the classifier, the
 * HogQL builders and the aggregation are unit-tested with fixture rows
 * (traffic.test.ts). The /metrics/ panel imports only the types.
 *
 * Unit of analysis: a PostHog session ($session_id) with at least one
 * $pageview in the window. Its channel comes from the entry pageview's
 * referring domain and utm_source/utm_medium; its entry page type from the
 * entry path. A session belongs to the window its first pageview falls in.
 */

// ── Windows ──────────────────────────────────────────────────────────────

export type WindowKey = '7d' | '30d';
export const WINDOW_KEYS: readonly WindowKey[] = ['7d', '30d'];

export interface Windows {
  /** Exclusive end: today 00:00 UTC, so both windows are whole UTC days. */
  end: string;
  start7: string;
  start30: string;
  /** "Returning" = a pageview between here and the window start (90 days before the 30-day window). */
  lookback: string;
}

export const RETURNING_LOOKBACK_DAYS = 90;
/** Hard cap on per-session rows fetched. Hit it and the file says so. */
export const MAX_SESSION_ROWS = 50_000;

const DAY = 86_400_000;
const hogTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

export function windowsFor(now: Date): Windows {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return {
    end: hogTime(new Date(end)),
    start7: hogTime(new Date(end - 7 * DAY)),
    start30: hogTime(new Date(end - 30 * DAY)),
    lookback: hogTime(new Date(end - (30 + RETURNING_LOOKBACK_DAYS) * DAY)),
  };
}

const TIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
function t(v: string): string {
  // Only values built by windowsFor() reach a query; anything else is a bug.
  if (!TIME_RE.test(v)) throw new Error(`bad HogQL time literal: ${v}`);
  return `toDateTime('${v}')`;
}

// ── HogQL builders ───────────────────────────────────────────────────────

/**
 * How the entry of a session is read. `session`: PostHog's session table
 * (`session.$entry_*`), which knows the real first pageview even when the
 * session began before the window. `event`: the earliest $pageview of the
 * session inside the window (argMin over timestamp). The script probes the
 * session fields first and records which one it used.
 */
export type EntryMode = 'session' | 'event';

const str = (expr: string) => `ifNull(toString(${expr}), '')`;

export const ENTRY_FIELDS: Record<EntryMode, { referringDomain: string; utmSource: string; utmMedium: string; pathname: string }> = {
  session: {
    referringDomain: 'session.$entry_referring_domain',
    utmSource: 'session.$entry_utm_source',
    utmMedium: 'session.$entry_utm_medium',
    pathname: 'session.$entry_pathname',
  },
  event: {
    referringDomain: 'properties.$referring_domain',
    utmSource: 'properties.utm_source',
    utmMedium: 'properties.utm_medium',
    pathname: 'properties.$pathname',
  },
};

/** Per-session properties read from the session's first pageview, whatever the entry mode. */
export const SESSION_PROPERTIES = ['$browser_language', '$device_type', '$geoip_country_code', '$browser', '$raw_user_agent'] as const;

export function propertiesUsed(mode: EntryMode): string[] {
  const e = ENTRY_FIELDS[mode];
  return [
    '$session_id', 'person_id', e.referringDomain, e.utmSource, e.utmMedium, e.pathname, 'properties.$pathname',
    ...SESSION_PROPERTIES.map((p) => `properties.${p}`), 'elements_chain_href', 'properties.$event_type',
  ];
}

export function buildProbeQuery(w: Windows): string {
  const e = ENTRY_FIELDS.session;
  return `SELECT ${e.referringDomain}, ${e.utmSource}, ${e.utmMedium}, ${e.pathname} FROM events WHERE event = '$pageview' AND timestamp >= ${t(w.start7)} AND timestamp < ${t(w.end)} LIMIT 1`;
}

/** Column order of the sessions query; parseSessionRows() reads them by these positions. */
export const SESSION_COLUMNS = [
  'in7d', 'referringDomain', 'utmSource', 'utmMedium', 'entryPath', 'pageviews', 'person',
  'browserLanguage', 'deviceType', 'country', 'browser', 'userAgent', 'paths',
] as const;

/** One row per session with a $pageview in the last 30 days. */
export function buildSessionsQuery(w: Windows, mode: EntryMode): string {
  const e = ENTRY_FIELDS[mode];
  // In event mode argMin(…, timestamp) picks the first pageview; ifNull keeps
  // a missing property from being skipped by argMin (it ignores NULLs).
  const entry = (expr: string) => (mode === 'session' ? `any(${str(expr)})` : `argMin(${str(expr)}, timestamp)`);
  const first = (prop: string) => `argMin(${str(`properties.${prop}`)}, timestamp)`;
  return [
    'SELECT',
    `  if(min(timestamp) >= ${t(w.start7)}, 1, 0) AS in7d,`,
    `  ${entry(e.referringDomain)} AS referring_domain,`,
    `  ${entry(e.utmSource)} AS utm_source,`,
    `  ${entry(e.utmMedium)} AS utm_medium,`,
    `  ${entry(e.pathname)} AS entry_path,`,
    '  count() AS pageviews,',
    '  toString(any(person_id)) AS person,',
    `  ${SESSION_PROPERTIES.map((p) => first(p)).join(',\n  ')},`,
    `  groupArray(${str('properties.$pathname')}) AS paths`,
    'FROM events',
    `WHERE event = '$pageview' AND timestamp >= ${t(w.start30)} AND timestamp < ${t(w.end)} AND ${str('$session_id')} != ''`,
    'GROUP BY $session_id',
    `LIMIT ${MAX_SESSION_ROWS}`,
  ].join('\n');
}

/** Persons seen in the 30-day window, and whether each was first seen before either window began. */
export function buildFirstSeenQuery(w: Windows): string {
  return [
    `SELECT toString(person_id) AS person, if(min(timestamp) < ${t(w.start30)}, 1, 0) AS before30, if(min(timestamp) < ${t(w.start7)}, 1, 0) AS before7`,
    'FROM events',
    `WHERE event = '$pageview' AND timestamp >= ${t(w.lookback)} AND timestamp < ${t(w.end)}`,
    'GROUP BY person_id',
    `HAVING max(timestamp) >= ${t(w.start30)}`,
    `LIMIT ${MAX_SESSION_ROWS}`,
  ].join('\n');
}

/** Pageviews PostHog recorded without a session id (counted as excluded, never as visits). */
export function buildSessionlessQuery(w: Windows): string {
  return `SELECT countIf(timestamp >= ${t(w.start7)}) AS d7, count() AS d30 FROM events WHERE event = '$pageview' AND timestamp >= ${t(w.start30)} AND timestamp < ${t(w.end)} AND ${str('$session_id')} = ''`;
}

/** Every event name but $pageview, with 7- and 30-day counts. */
export function buildEventsQuery(w: Windows): string {
  return `SELECT event, countIf(timestamp >= ${t(w.start7)}) AS d7, count() AS d30 FROM events WHERE event != '$pageview' AND timestamp >= ${t(w.start30)} AND timestamp < ${t(w.end)} GROUP BY event ORDER BY d30 DESC LIMIT 60`;
}

/** Autocaptured link clicks by href; outbound ones are picked out in outboundByDomain(). */
export function buildClicksQuery(w: Windows): string {
  return `SELECT elements_chain_href AS href, countIf(timestamp >= ${t(w.start7)}) AS d7, count() AS d30 FROM events WHERE event = '$autocapture' AND ${str('properties.$event_type')} = 'click' AND ${str('elements_chain_href')} != '' AND timestamp >= ${t(w.start30)} AND timestamp < ${t(w.end)} GROUP BY href ORDER BY d30 DESC LIMIT 500`;
}

// ── Channel classifier ───────────────────────────────────────────────────

export type ChannelGroup = 'direct' | 'search' | 'social' | 'own' | 'ai' | 'referral' | 'campaign' | 'internal';
export interface Channel { group: ChannelGroup; name: string }

export const SITE_HOSTS = ['watchboard.dev', 'artemiopadilla.github.io', 'localhost'];

/** utm_source values our own posts, alerts, videos, feeds and embeds put on links. */
export const OWN_UTM_SOURCES = new Set(['telegram', 'telegram_es', 'bluesky', 'bluesky_es', 'x', 'rss', 'newsletter', 'embed', 'push', 'video', 'instagram', 'facebook', 'youtube', 'tiktok']);

/** Ordered: the first pattern whose host matches wins. */
const AI: [RegExp, string][] = [
  [/(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com)$/, 'chatgpt'],
  [/(^|\.)perplexity\.ai$/, 'perplexity'],
  [/(^|\.)claude\.ai$/, 'claude'],
  [/^(gemini|bard)\.google\.com$/, 'gemini'],
  [/^copilot\.microsoft\.com$|(^|\.)copilot\.cloud\.microsoft$/, 'copilot'],
  [/(^|\.)deepseek\.com$/, 'deepseek'],
  [/(^|\.)(you\.com|phind\.com|poe\.com|meta\.ai|grok\.com)$/, 'other assistant'],
];
const SEARCH: [RegExp, string][] = [
  [/^news\.google\./, 'google news'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)bing\.com$/, 'bing'],
  [/(^|\.)duckduckgo\.com$/, 'duckduckgo'],
  [/(^|\.)yandex\.[a-z.]+$|(^|\.)ya\.ru$/, 'yandex'],
  [/(^|\.)ecosia\.org$/, 'ecosia'],
  [/^search\.brave\.com$/, 'brave'],
  [/(^|\.)yahoo\.[a-z.]+$/, 'yahoo'],
  [/(^|\.)baidu\.com$/, 'baidu'],
  [/(^|\.)naver\.com$/, 'naver'],
  [/(^|\.)qwant\.com$/, 'qwant'],
  [/(^|\.)startpage\.com$/, 'startpage'],
  [/(^|\.)kagi\.com$/, 'kagi'],
  [/(^|\.)seznam\.cz$/, 'seznam'],
];
const SOCIAL: [RegExp, string][] = [
  [/(^|\.)(bsky\.app|bsky\.social|blueskyweb\.xyz)$/, 'bluesky'],
  [/^(t\.co|x\.com|twitter\.com|mobile\.twitter\.com)$/, 'x'],
  [/^(t\.me|telegram\.me|telegram\.org|web\.telegram\.org)$/, 'telegram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, 'facebook'],
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(reddit\.com|redd\.it)$/, 'reddit'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
  [/(^|\.)(mastodon\.[a-z.]+|mstdn\.[a-z.]+|fosstodon\.org|hachyderm\.io|infosec\.exchange|mas\.to|techhub\.social)$/, 'mastodon'],
  [/(^|\.)threads\.(net|com)$/, 'threads'],
  [/^news\.ycombinator\.com$/, 'hacker news'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/^(wa\.me|web\.whatsapp\.com|whatsapp\.com)$/, 'whatsapp'],
  [/(^|\.)discord(app)?\.com$/, 'discord'],
];

/** "https://www.Google.com/search?q=x" or "www.google.com" → "google.com". "" for direct / unknown. */
export function normalizeDomain(raw: string | null | undefined): string {
  let v = (raw ?? '').trim().toLowerCase();
  if (!v || v === '$direct' || v === 'direct' || v === 'none' || v === '(none)') return '';
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#:].*$/, '').replace(/^www\./, '').replace(/\.$/, '');
  return v;
}

function match(host: string, table: [RegExp, string][]): string | null {
  for (const [re, name] of table) if (re.test(host)) return name;
  return null;
}

/** A bare network name as utm_source ("reddit", "google") maps like its domain. */
function byName(source: string): Channel | null {
  const asHost = source.includes('.') ? source : `${source}.com`;
  const ai = match(asHost, AI);
  if (ai) return { group: 'ai', name: ai };
  const se = match(asHost, SEARCH);
  if (se) return { group: 'search', name: se };
  const so = match(asHost, SOCIAL);
  if (so) return { group: 'social', name: so };
  return null;
}

/**
 * Channel of a session from its entry pageview. Order matters:
 *   1. utm_source that our own links carry → `own` (telegram, bluesky, x…)
 *   2. utm_source naming an assistant/search/social network → that group
 *      (ChatGPT appends utm_source=chatgpt.com to every link it cites)
 *   3. any other utm_source → `campaign`
 *   4. referring domain: AI assistant, search engine, social network
 *   5. our own domain → `internal` (reloads, new tabs); none → `direct`
 *   6. anything else → `referral`, by domain
 */
export function classifyChannel(referringDomain: string | null | undefined, utmSource: string | null | undefined, utmMedium?: string | null): Channel {
  const src = (utmSource ?? '').trim().toLowerCase();
  if (src) {
    if (OWN_UTM_SOURCES.has(src)) return { group: 'own', name: src };
    const named = byName(normalizeDomain(src));
    if (named) return named;
    return { group: 'campaign', name: utmMedium ? `${src} / ${utmMedium.trim().toLowerCase()}` : src };
  }
  const host = normalizeDomain(referringDomain);
  if (!host) return { group: 'direct', name: 'direct' };
  if (SITE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return { group: 'internal', name: host };
  const ai = match(host, AI);
  if (ai) return { group: 'ai', name: ai };
  const se = match(host, SEARCH);
  if (se) return { group: 'search', name: se };
  const so = match(host, SOCIAL);
  if (so) return { group: 'social', name: so };
  return { group: 'referral', name: host };
}

// ── Page types ───────────────────────────────────────────────────────────

export type PageType = 'home' | 'locale-home' | 'tracker' | 'event' | 'entity' | 'briefing' | 'embed' | 'search' | 'about' | 'other';
export const PAGE_TYPES: readonly PageType[] = ['home', 'locale-home', 'tracker', 'event', 'entity', 'briefing', 'embed', 'search', 'about', 'other'];
const LOCALES = new Set(['es', 'fr', 'pt']);
const ABOUT = new Set(['methodology', 'corrections', 'about', 'privacy', 'privacidad', 'guide', 'sources', 'feeds', 'roadmap', 'api', 'embeds', 'skill', 'metrics', 'vote', 'videos', 'breaking-news-audit']);

export interface PathInfo { locale: 'en' | 'es' | 'fr' | 'pt'; type: PageType; tracker: string | null; path: string }

/** "/es/iran-conflict/events/x/" → locale es, type event, tracker iran-conflict. */
export function classifyPath(rawPath: string | null | undefined, trackerSlugs: ReadonlySet<string>): PathInfo {
  let path = (rawPath ?? '').trim() || '/';
  path = path.replace(/[?#].*$/, '');
  if (!path.startsWith('/')) path = `/${path}`;
  const segs = path.split('/').filter(Boolean);
  let locale: PathInfo['locale'] = 'en';
  if (segs.length && LOCALES.has(segs[0])) locale = segs.shift() as PathInfo['locale'];
  const norm = path.endsWith('/') || /\.[a-z0-9]+$/i.test(path) ? path : `${path}/`;
  const out = (type: PageType, tracker: string | null = null): PathInfo => ({ locale, type, tracker, path: norm });
  if (segs.length === 0) return out(locale === 'en' ? 'home' : 'locale-home');
  const [a, b] = segs;
  if (a === 'entity') return out('entity');
  if (a === 'briefing') return out('briefing');
  if (a === 'embed') return out('embed', b && trackerSlugs.has(b) ? b : null);
  if (a === 'search') return out('search');
  if (ABOUT.has(a)) return out('about');
  if (trackerSlugs.has(a)) return out(b === 'events' && segs.length > 2 ? 'event' : 'tracker', a);
  return out('other');
}

// ── Bots ─────────────────────────────────────────────────────────────────

export const BOT_RE = /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|pagespeed|phantomjs|puppeteer|playwright|selenium|python-requests|python-urllib|curl\/|wget|httpclient|go-http|okhttp|axios\/|node-fetch|preview/i;
/** No person reads 300 pages in one session. */
export const BOT_PAGEVIEWS = 300;
export const BOT_RULE = `browser or user agent matching ${BOT_RE.source}, or ${BOT_PAGEVIEWS}+ pageviews in one session (posthog-js already drops known crawlers before sending)`;

export function isBotSession(s: Pick<SessionRow, 'browser' | 'userAgent' | 'pageviews'>): boolean {
  return BOT_RE.test(s.browser) || BOT_RE.test(s.userAgent) || s.pageviews >= BOT_PAGEVIEWS;
}

// ── Rows ─────────────────────────────────────────────────────────────────

export interface SessionRow {
  in7d: boolean;
  referringDomain: string;
  utmSource: string;
  utmMedium: string;
  entryPath: string;
  pageviews: number;
  person: string;
  browserLanguage: string;
  deviceType: string;
  country: string;
  browser: string;
  userAgent: string;
  paths: string[];
}

const s = (v: unknown) => (v == null ? '' : String(v));
const flag = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true';

export function parseSessionRows(rows: readonly unknown[][]): SessionRow[] {
  return rows.map((r) => ({
    in7d: flag(r[0]),
    referringDomain: s(r[1]),
    utmSource: s(r[2]),
    utmMedium: s(r[3]),
    entryPath: s(r[4]),
    pageviews: Math.max(1, Number(r[5]) || 1),
    person: s(r[6]),
    browserLanguage: s(r[7]),
    deviceType: s(r[8]),
    country: s(r[9]),
    browser: s(r[10]),
    userAgent: s(r[11]),
    paths: Array.isArray(r[12]) ? (r[12] as unknown[]).map(s) : [],
  }));
}

export interface FirstSeen { before7: boolean; before30: boolean }
export function parseFirstSeen(rows: readonly unknown[][]): Map<string, FirstSeen> {
  return new Map(rows.map((r) => [s(r[0]), { before30: flag(r[1]), before7: flag(r[2]) }]));
}

// ── Output ───────────────────────────────────────────────────────────────

export interface Depth { sessions: number; meanPages: number | null; medianPages: number | null; singlePageShare: number | null }
export interface NamedCount { name: string; sessions: number; visitors?: number; share?: number }

export interface WindowStats {
  sessions: number;
  visitors: number;
  pageviews: number;
  depth: Depth;
  visitorsNew: number | null;
  visitorsReturning: number | null;
  /** By channel group, most sessions first. */
  channels: (NamedCount & Depth)[];
  /** By channel group + name (top 15 referrals, the rest folded into "referral · other"). */
  channelDetail: { group: ChannelGroup; name: string; sessions: number; visitors: number }[];
  entryTypes: (NamedCount & Depth)[];
  topEntryPaths: { path: string; sessions: number }[];
  topTrackers: { slug: string; sessions: number; entrySessions: number }[];
  topPages: { path: string; pageviews: number }[];
  locales: NamedCount[];
  browserLanguages: NamedCount[];
  devices: NamedCount[];
  /** null when no session carries $geoip_country_code. */
  countries: NamedCount[] | null;
  bots: { sessionsExcluded: number; pageviewsWithoutSession: number | null };
}

export interface EventCount { event: string; d7: number; d30: number; custom: boolean }

export interface GithubRepoTraffic {
  label: string;
  snapshotDate: string;
  referrers: { referrer: string; count: number; uniques: number }[];
  paths: { path: string; count: number; uniques: number }[];
  viewsLast14d: number | null;
}

export interface TrafficFile {
  version: 1;
  generatedAt: string;
  status: 'ok' | 'not-measured';
  /** Why there are no website numbers (missing secret), when status is not-measured. */
  reason?: string;
  windows: Record<WindowKey, { start: string; end: string }>;
  timezoneNote: string;
  entryMode: EntryMode | null;
  propertiesUsed: string[];
  botRule: string;
  truncated: boolean;
  site: Record<WindowKey, WindowStats> | null;
  events: { custom: EventCount[]; builtin: EventCount[] } | null;
  outboundClicks: { total: { d7: number; d30: number }; byDomain: { domain: string; d7: number; d30: number }[] } | null;
  githubRepo: GithubRepoTraffic | null;
  /** Per query: "ok" or why it has no numbers. */
  sources: Record<string, string>;
  notMeasured: string[];
}

// ── Aggregation ──────────────────────────────────────────────────────────

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function depthOf(pages: readonly number[]): Depth {
  if (pages.length === 0) return { sessions: 0, meanPages: null, medianPages: null, singlePageShare: null };
  const sorted = [...pages].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    sessions: pages.length,
    meanPages: round(pages.reduce((a, b) => a + b, 0) / pages.length),
    medianPages: median,
    singlePageShare: round(pages.filter((p) => p <= 1).length / pages.length, 3),
  };
}

function top<T>(m: Map<string, T>, score: (v: T) => number, n: number): [string, T][] {
  return [...m].sort((a, b) => score(b[1]) - score(a[1]) || a[0].localeCompare(b[0])).slice(0, n);
}

const bump = (m: Map<string, number>, k: string, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

export const TOP_REFERRALS = 15;

export function aggregateWindow(
  sessions: readonly SessionRow[],
  opts: { trackerSlugs: ReadonlySet<string>; firstSeen: Map<string, FirstSeen> | null; window: WindowKey; pageviewsWithoutSession: number | null },
): WindowStats {
  const all = opts.window === '7d' ? sessions.filter((x) => x.in7d) : sessions;
  const humans = all.filter((x) => !isBotSession(x));
  const total = humans.length;
  const share = (n: number) => (total ? round(n / total, 3) : 0);

  const byGroup = new Map<string, { pages: number[]; persons: Set<string> }>();
  const byDetail = new Map<string, { group: ChannelGroup; name: string; sessions: number; persons: Set<string> }>();
  const byType = new Map<string, number[]>();
  const entryPaths = new Map<string, number>();
  const trackers = new Map<string, { sessions: number; entrySessions: number }>();
  const pages = new Map<string, number>();
  const locales = new Map<string, number>();
  const langs = new Map<string, number>();
  const devices = new Map<string, number>();
  const countries = new Map<string, number>();
  const persons = new Set<string>();
  let pageviews = 0;

  for (const x of humans) {
    const ch = classifyChannel(x.referringDomain, x.utmSource, x.utmMedium);
    const entry = classifyPath(x.entryPath, opts.trackerSlugs);
    pageviews += x.pageviews;
    if (x.person) persons.add(x.person);

    const g = byGroup.get(ch.group) ?? { pages: [], persons: new Set<string>() };
    g.pages.push(x.pageviews); if (x.person) g.persons.add(x.person);
    byGroup.set(ch.group, g);
    const dk = `${ch.group}|${ch.name}`;
    const d = byDetail.get(dk) ?? { group: ch.group, name: ch.name, sessions: 0, persons: new Set<string>() };
    d.sessions++; if (x.person) d.persons.add(x.person);
    byDetail.set(dk, d);

    byType.set(entry.type, [...(byType.get(entry.type) ?? []), x.pageviews]);
    bump(entryPaths, entry.path);
    bump(locales, entry.locale);
    bump(langs, (x.browserLanguage.split(/[-_]/)[0] || 'unknown').toLowerCase());
    bump(devices, x.deviceType || 'unknown');
    if (x.country) bump(countries, x.country.toUpperCase());

    const touched = new Set<string>();
    for (const p of x.paths) {
      const info = classifyPath(p, opts.trackerSlugs);
      bump(pages, info.path);
      if (info.tracker) touched.add(info.tracker);
    }
    if (entry.tracker) touched.add(entry.tracker);
    for (const slug of touched) {
      const tr = trackers.get(slug) ?? { sessions: 0, entrySessions: 0 };
      tr.sessions++;
      if (slug === entry.tracker) tr.entrySessions++;
      trackers.set(slug, tr);
    }
  }

  // Top referrals by name, the rest folded; other groups are small sets already.
  const detail = [...byDetail.values()].sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
  const referrals = detail.filter((d) => d.group === 'referral');
  const restRef = referrals.slice(TOP_REFERRALS);
  const channelDetail = [
    ...detail.filter((d) => d.group !== 'referral' || referrals.indexOf(d) < TOP_REFERRALS)
      .map((d) => ({ group: d.group, name: d.name, sessions: d.sessions, visitors: d.persons.size })),
    ...(restRef.length ? [{ group: 'referral' as const, name: `other (${restRef.length} domains)`, sessions: restRef.reduce((a, d) => a + d.sessions, 0), visitors: new Set(restRef.flatMap((d) => [...d.persons])).size }] : []),
  ];

  let visitorsNew: number | null = null;
  let visitorsReturning: number | null = null;
  if (opts.firstSeen) {
    visitorsNew = 0; visitorsReturning = 0;
    for (const p of persons) {
      const f = opts.firstSeen.get(p);
      const before = f ? (opts.window === '7d' ? f.before7 : f.before30) : false;
      if (before) visitorsReturning++; else visitorsNew++;
    }
  }

  const counted = (m: Map<string, number>, n: number): NamedCount[] => top(m, (v) => v, n).map(([name, v]) => ({ name, sessions: v, share: share(v) }));

  return {
    sessions: total,
    visitors: persons.size,
    pageviews,
    depth: depthOf(humans.map((x) => x.pageviews)),
    visitorsNew,
    visitorsReturning,
    channels: top(byGroup, (v) => v.pages.length, 20).map(([name, v]) => ({ name, visitors: v.persons.size, share: share(v.pages.length), ...depthOf(v.pages) })),
    channelDetail,
    entryTypes: top(byType, (v) => v.length, 20).map(([name, v]) => ({ name, share: share(v.length), ...depthOf(v) })),
    topEntryPaths: top(entryPaths, (v) => v, 25).map(([path, n]) => ({ path, sessions: n })),
    topTrackers: top(trackers, (v) => v.sessions, 15).map(([slug, v]) => ({ slug, ...v })),
    topPages: top(pages, (v) => v, 15).map(([path, n]) => ({ path, pageviews: n })),
    locales: counted(locales, 4),
    browserLanguages: counted(langs, 10),
    devices: counted(devices, 5),
    countries: countries.size ? counted(countries, 15) : null,
    bots: { sessionsExcluded: all.length - humans.length, pageviewsWithoutSession: opts.pageviewsWithoutSession },
  };
}

export function parseEventCounts(rows: readonly unknown[][]): { custom: EventCount[]; builtin: EventCount[] } {
  const list = rows.map((r) => ({ event: s(r[0]), d7: Number(r[1]) || 0, d30: Number(r[2]) || 0, custom: !s(r[0]).startsWith('$') }));
  return { custom: list.filter((e) => e.custom), builtin: list.filter((e) => !e.custom).slice(0, 12) };
}

/** Absolute hrefs to hosts other than ours, summed per domain. */
export function outboundByDomain(rows: readonly unknown[][]): NonNullable<TrafficFile['outboundClicks']> {
  const by = new Map<string, { d7: number; d30: number }>();
  for (const r of rows) {
    const href = s(r[0]);
    if (!/^https?:\/\//i.test(href)) continue;
    const host = normalizeDomain(href);
    if (!host || SITE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) continue;
    const v = by.get(host) ?? { d7: 0, d30: 0 };
    v.d7 += Number(r[1]) || 0; v.d30 += Number(r[2]) || 0;
    by.set(host, v);
  }
  const list = top(by, (v) => v.d30, 15).map(([domain, v]) => ({ domain, ...v }));
  const total = [...by.values()].reduce((a, v) => ({ d7: a.d7 + v.d7, d30: a.d30 + v.d30 }), { d7: 0, d30: 0 });
  return { total, byDomain: list };
}

/** The newest referrer/path snapshot archived from GitHub's traffic API (14-day window, the repository's own traffic). */
export function summarizeGithubTraffic(file: { views?: { date: string; count: number }[]; referrers?: Record<string, { referrer: string; count: number; uniques: number }[]>; paths?: Record<string, { path: string; count: number; uniques: number }[]> } | null): GithubRepoTraffic | null {
  if (!file?.referrers) return null;
  const date = Object.keys(file.referrers).sort().at(-1);
  if (!date) return null;
  const views = (file.views ?? []).slice(-14);
  return {
    label: 'GitHub repository (github.com), not the website: GitHub\'s rolling 14-day referrers and popular paths',
    snapshotDate: date,
    referrers: (file.referrers[date] ?? []).slice(0, 10),
    paths: (file.paths?.[date] ?? []).slice(0, 10),
    viewsLast14d: views.length ? views.reduce((a, v) => a + v.count, 0) : null,
  };
}

/** Things this project does not capture, so the file cannot say them. */
export const BASE_NOT_MEASURED = [
  'tour/onboarding progress — no custom event is captured for it',
  'tracker views before 2026-12-22 — `tracker_viewed` fired before PostHog loaded and most were lost (src/lib/analytics.ts)',
  'visitors with Do Not Track on — PostHog is initialised with respect_dnt, so they send nothing',
  'session recordings — disabled (decision D8)',
];

// ── Weekly summary lines ─────────────────────────────────────────────────

const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);

/** 2–3 lines for the Monday note in the private ops chat, from the 7-day window. */
export function weeklyTrafficLines(file: TrafficFile | null): string[] {
  if (!file) return ['Web traffic: not collected yet (public/_metrics/traffic.json missing).'];
  if (file.status !== 'ok' || !file.site) return [`Web traffic: not measured (${file.reason ?? 'no PostHog numbers'}).`];
  const w = file.site['7d'];
  const fmt = (list: NamedCount[]) => list.filter((c) => c.sessions > 0).slice(0, 4).map((c) => `${c.name} ${pct(c.share)}`).join(', ') || '—';
  return [
    `Web traffic, last 7 days: ${w.sessions} sessions, ${w.visitors} visitors (${w.visitorsReturning ?? '—'} returning), ${w.depth.meanPages ?? '—'} pages/session, ${pct(w.depth.singlePageShare)} single-page.`,
    `Channels: ${fmt(w.channels)}.`,
    `Entry pages: ${fmt(w.entryTypes)}.`,
  ];
}
