/**
 * SEO head and sitemap rules, as pure functions.
 *
 * Three problems from the December 2026 review live here (F-03, F-09, E6-03):
 *
 *  - Every localized page declared the English URL as its canonical. `/es/x/`
 *    said "the real page is /x/", which tells Google to drop the 405 es/fr/pt
 *    pages while hreflang pointed at them. The canonical is now the page's own
 *    URL, locale prefix included, and hreflang lists every locale on the
 *    routes that have them (home and tracker dashboards), on every locale.
 *  - The sitemap had 19k URLs and no lastmod. lastmod now comes from the
 *    latest event a page shows (`sitemapLastmod`).
 *  - 134 automatically generated trackers are a "scaled content abuse" risk.
 *    A tracker with fewer than THIN_MIN_EVENTS events, or a live one that is
 *    not archived and has had no event in THIN_MAX_AGE_DAYS days, gets
 *    `noindex` and leaves the sitemap (`thinTrackerReason`). Historical and
 *    archived trackers are evergreen: silence is expected of them.
 *
 *  - Entity pages (ontology ON-10, `/entity/{id}/` and `/es/entity/{id}/`)
 *    exist in English and Spanish only, so they carry an en/es/x-default
 *    hreflang set. Only entities that clear the SEO guard of
 *    ontology/graph.ts get a page; the sitemap keeps exactly those
 *    (`index.entityPages`), with the newest event the page lists as lastmod.
 *
 * Nothing here touches the file system; `seo-index.ts` collects the per-tracker
 * inputs from disk, and both BaseLayout.astro and the sitemap integration in
 * astro.config.mjs read that one index, so a page's robots tag and its
 * presence in the sitemap cannot disagree.
 */

import { fromLocalePath, toLocalePath } from './localized-paths';

export const SEO_LOCALES = ['en', 'es', 'fr', 'pt'] as const;
export type SeoLocale = (typeof SEO_LOCALES)[number];
/** The locale served without a prefix (`prefixDefaultLocale: false`). */
export const DEFAULT_SEO_LOCALE: SeoLocale = 'en';

export const THIN_MIN_EVENTS = 10;
export const THIN_MAX_AGE_DAYS = 90;
export const BRAND = 'Watchboard';

const DAY_MS = 86_400_000;

function isSeoLocale(value: string): value is SeoLocale {
  return (SEO_LOCALES as readonly string[]).includes(value);
}

/** `'/'` style base path with leading and trailing slash. */
function normalizeBase(basePath: string): string {
  let b = basePath || '/';
  if (!b.startsWith('/')) b = `/${b}`;
  if (!b.endsWith('/')) b = `${b}/`;
  return b;
}

/**
 * A page path with a leading slash and, unless it names a file (`/rss.xml`),
 * a trailing one — the `build.format: 'directory'` URL every page is served at.
 */
export function normalizePagePath(pathname: string): string {
  let p = pathname || '/';
  if (!p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/{2,}/g, '/');
  const last = p.split('/').pop() ?? '';
  if (!p.endsWith('/') && !last.includes('.')) p = `${p}/`;
  return p;
}

/**
 * Split `/es/iran-conflict/` into `{ locale: 'es', path: '/iran-conflict/' }`.
 * Paths without a locale prefix are the default locale. `basePath` is removed
 * first when the site is served under a sub-path. A translated address comes
 * back as its English one (`/es/hoy/` → `/today/`, localized-paths.ts).
 */
export function splitLocale(pathname: string, basePath = '/'): { locale: SeoLocale; path: string } {
  let p = normalizePagePath(pathname);
  const base = normalizeBase(basePath);
  if (base !== '/' && p.startsWith(base)) p = `/${p.slice(base.length)}`;
  const first = p.split('/')[1] ?? '';
  if (first && first !== DEFAULT_SEO_LOCALE && isSeoLocale(first)) {
    const rest = p.slice(first.length + 1);
    return { locale: first, path: fromLocalePath(rest || '/', first) };
  }
  return { locale: DEFAULT_SEO_LOCALE, path: p };
}

/** `('/x/', 'es')` → `'/es/x/'`; the default locale has no prefix. */
export function localizedPath(path: string, locale: SeoLocale): string {
  const p = normalizePagePath(path);
  return locale === DEFAULT_SEO_LOCALE ? p : `/${locale}${toLocalePath(p, locale)}`;
}

/** Absolute URL for a locale-less site path. */
export function absoluteUrl(siteUrl: string, basePath: string, path: string): string {
  const site = siteUrl.replace(/\/+$/, '');
  const base = normalizeBase(basePath);
  return `${site}${base}${normalizePagePath(path).slice(1)}`;
}

/** First path segment of a locale-less path, e.g. the tracker slug of `/x/about/`. */
export function firstSegment(path: string): string | undefined {
  return normalizePagePath(path).split('/')[1] || undefined;
}

/**
 * Routes that exist in every locale: the home page, the map, the topics, the search and the tracker dashboards
 * (`src/pages/{,es/,fr/,pt/}[tracker]/index.astro`). Globe and
 * event pages, briefings and the rest are English-only.
 */
export function isLocalizedRoute(path: string, localizedSlugs: ReadonlySet<string>): boolean {
  const p = normalizePagePath(path);
  if (p === '/' || p === '/map/' || p === '/topics/' || p === '/search/') return true;
  const m = p.match(/^\/([^/]+)\/$/);
  return !!m && localizedSlugs.has(m[1]);
}

/** `/{topic}/about/`: in English and Spanish. */
function isTopicAbout(path: string, localizedSlugs: ReadonlySet<string>): boolean {
  const m = normalizePagePath(path).match(/^\/([^/]+)\/about\/$/);
  return !!m && localizedSlugs.has(m[1]);
}

/** First path segment of the entity pages (ontology ON-10). */
export const ENTITY_SEGMENT = 'entity';
/** Locales the entity pages are built in. */
export const ENTITY_LOCALES: readonly SeoLocale[] = ['en', 'es'];

/**
 * `/entity/` → `{ id: undefined }` (the index), `/entity/Q30/` → `{ id: 'Q30' }`,
 * anything else → null. Takes a locale-less path.
 */
export function entityRoute(path: string): { id: string | undefined } | null {
  const segs = normalizePagePath(path).split('/').filter(Boolean);
  if (segs[0] !== ENTITY_SEGMENT || segs.length > 2) return null;
  if (segs.length === 1) return { id: undefined };
  try {
    return { id: decodeURIComponent(segs[1]) };
  } catch {
    return { id: segs[1] };
  }
}

/** First segments of the other pages built in English and Spanish only (each has a file under `src/pages/es/`; a test checks both ways). */
export const EN_ES_SEGMENTS: ReadonlySet<string> = new Set([
  'today', 'storylines', 'privacy', 'methodology', 'corrections', 'coverage', 'embeds', 'newsletter', 'graph', 'videos', 'about', 'report', 'feeds', 'metrics',
]);

/** The day of a `/today/{day}/` path (the daily edition), or null for any other path. */
export function editionDay(path: string): string | null {
  const m = normalizePagePath(path).match(/^\/today\/(\d{4}-\d{2}-\d{2})\/$/);
  return m ? m[1] : null;
}

/**
 * The locales a locale-less route exists in: all four for the home page, the map, the list of topics and
 * the tracker dashboards, English and Spanish for the entity pages, the
 * daily edition and the event pages with a current translation, none
 * (English only, no alternates) for everything else.
 */
export function routeLocales(path: string, localizedSlugs: ReadonlySet<string>, spanishEvents?: ReadonlySet<string>): readonly SeoLocale[] {
  if (isLocalizedRoute(path, localizedSlugs)) return SEO_LOCALES;
  if (spanishEvents?.has(normalizePagePath(path))) return ENTITY_LOCALES;
  if (entityRoute(path) || isTopicAbout(path, localizedSlugs)) return ENTITY_LOCALES;
  const seg = firstSegment(path);
  if (seg && EN_ES_SEGMENTS.has(seg) && !localizedSlugs.has(seg)) return ENTITY_LOCALES;
  return [];
}

export interface Alternate {
  hreflang: string;
  href: string;
}

/**
 * hreflang alternates for a locale-less path: one per locale the route exists
 * in (`routeLocales`) plus `x-default` (the English page). Empty for routes
 * with a single language — a page that only points at itself says nothing.
 */
export function hreflangAlternates(opts: {
  siteUrl: string;
  basePath: string;
  path: string;
  localizedSlugs: ReadonlySet<string>;
  spanishEvents?: ReadonlySet<string>;
}): Alternate[] {
  const { siteUrl, basePath, path, localizedSlugs, spanishEvents } = opts;
  const locales = routeLocales(path, localizedSlugs, spanishEvents);
  if (locales.length < 2) return [];
  const alts: Alternate[] = locales.map((l) => ({
    hreflang: l,
    href: absoluteUrl(siteUrl, basePath, localizedPath(path, l)),
  }));
  alts.push({ hreflang: 'x-default', href: absoluteUrl(siteUrl, basePath, localizedPath(path, DEFAULT_SEO_LOCALE)) });
  return alts;
}

/**
 * Canonical URL and alternates for the page at `pathname` (Astro.url.pathname,
 * locale prefix included). The canonical is always the page itself.
 */
export function pageSeoLinks(opts: {
  siteUrl: string;
  basePath: string;
  pathname: string;
  localizedSlugs: ReadonlySet<string>;
  spanishEvents?: ReadonlySet<string>;
}): { canonical: string; locale: SeoLocale; path: string; alternates: Alternate[] } {
  const { siteUrl, basePath, pathname, localizedSlugs, spanishEvents } = opts;
  const { locale, path } = splitLocale(pathname, basePath);
  const canonical = absoluteUrl(siteUrl, basePath, localizedPath(path, locale));
  return { canonical, locale, path, alternates: hreflangAlternates({ siteUrl, basePath, path, localizedSlugs, spanishEvents }) };
}

/** What a search result shows of a title. */
export const TITLE_MAX = 70;

/** `<title>` with the brand while both fit in what a search result shows: "Iran: latest news | Watchboard". */
export function brandTitle(title: string): string {
  const t = title.trim();
  if (!t) return BRAND;
  const branded = t.toLowerCase().includes(BRAND.toLowerCase()) ? t : `${t} | ${BRAND}`;
  if (branded.length <= TITLE_MAX) return branded;
  if (t.length <= TITLE_MAX) return t;
  return `${t.slice(0, TITLE_MAX - 1).replace(/[\s,;:—–-]+\S*$/, '')}…`;
}

// ── Event dates ──────────────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function validDay(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= lastDayOfMonth(y, m);
}

export interface EventDay {
  /** The latest day the date can refer to, `YYYY-MM-DD`. */
  day: string;
  /** True for day-level dates; false for "Oct 2026" or "2026". */
  precise: boolean;
}

/**
 * Parse an event's `year` field.
 *
 * Events carry dates at several precisions: "Dec 7, 2026", "2026-12-07",
 * "Oct 2026", "2026". A coarse date resolves to the end of its period, so a
 * tracker whose events are dated "2026" is not called stale on the strength
 * of a precision it never claimed — but it is marked imprecise, and only
 * precise days are ever published as a sitemap lastmod. "Mar 1" with no year
 * is ambiguous and returns null, as does anything unparseable.
 */
export function parseEventDay(yearField: string | undefined | null): EventDay | null {
  if (!yearField) return null;
  const s = String(yearField).trim();

  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return validDay(y, mo, d) ? { day: `${m[1]}-${m[2]}-${m[3]}`, precise: true } : null;
  }

  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (m) {
    const mo = MONTHS[m[1].toLowerCase()];
    const y = Number(m[3]);
    const d = Number(m[2]);
    return mo && validDay(y, mo, d) ? { day: `${y}-${pad(mo)}-${pad(d)}`, precise: true } : null;
  }

  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/);
  if (m) {
    const mo = MONTHS[m[1].toLowerCase()];
    const y = Number(m[2]);
    return mo ? { day: `${y}-${pad(mo)}-${pad(lastDayOfMonth(y, mo))}`, precise: false } : null;
  }

  m = s.match(/^(\d{4})$/);
  if (m) return { day: `${m[1]}-12-31`, precise: false };

  return null;
}

/** The latest day an event's `year` field can refer to, any precision. */
export function eventDateUpperBound(yearField: string | undefined | null): string | null {
  return parseEventDay(yearField)?.day ?? null;
}

/** `YYYY-MM-DD` of a Date, in UTC. */
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The latest of `dates`, never later than `now` (a date in the future is
 * clamped to today: no page was modified tomorrow). Null when none parse.
 */
export function latestDay(dates: Iterable<string | null | undefined>, now: Date): string | null {
  const today = isoDay(now);
  let latest: string | null = null;
  for (const d of dates) {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const day = d > today ? today : d;
    if (!latest || day > latest) latest = day;
  }
  return latest;
}

// ── Thin trackers (E6-03) ────────────────────────────────────────────────────

export interface TrackerSeoInput {
  slug: string;
  status: string;
  /**
   * tracker.json `temporal`. Anything but 'historical' is live — the schema
   * defaults to 'live', and activity-index.ts draws the same line.
   */
  temporal?: string;
  /** Events in timeline.json eras plus the daily partitions. */
  eventCount: number;
  /**
   * Latest day any event can refer to (coarse dates count as the end of their
   * period), clamped to the build date. Drives the 90-day rule.
   */
  latestEventDate: string | null;
}

export type ThinReason = 'few-events' | 'no-dated-events' | 'stale';

/** Live (ongoing) tracker, by the same test activity-index.ts uses. */
export function isLiveTracker(t: Pick<TrackerSeoInput, 'temporal'>): boolean {
  return t.temporal !== 'historical';
}

/**
 * Why a tracker should be kept out of the index, or null if it should not.
 *
 *  - fewer than THIN_MIN_EVENTS events: thin, whatever else is true;
 *  - otherwise only a live, non-archived tracker can be thin, by having no
 *    event in THIN_MAX_AGE_DAYS days. Historical trackers (presidencies,
 *    conquests, MH17) and archived ones are evergreen: a quiet quarter is
 *    what they are expected to have, not a sign of an abandoned page.
 */
export function thinTrackerReason(t: TrackerSeoInput, now: Date): ThinReason | null {
  if (t.eventCount < THIN_MIN_EVENTS) return 'few-events';
  if (t.status === 'archived' || !isLiveTracker(t)) return null;
  if (!t.latestEventDate) return 'no-dated-events';
  const cutoff = isoDay(new Date(now.getTime() - THIN_MAX_AGE_DAYS * DAY_MS));
  if (t.latestEventDate < cutoff) return 'stale';
  return null;
}

// ── Sitemap ──────────────────────────────────────────────────────────────────

export interface TrackerSeoEntry extends TrackerSeoInput {
  thin: ThinReason | null;
  /** Latest day-precise event day, clamped to the build date: the lastmod. */
  lastmod: string | null;
  /** Events per day-precise date (partitions by file name, timeline by `year`). */
  dayCounts?: ReadonlyMap<string, number>;
  /** Its events served in Spanish, by the address of their page. */
  spanishEvents?: readonly { path: string; day: string }[];
}

export interface EntitySeoEntry {
  /** Newest event day the entity page lists, clamped to the build date. */
  lastmod: string | null;
}

export interface SeoIndex {
  trackers: ReadonlyMap<string, TrackerSeoEntry>;
  /** Non-draft slugs: the ones with /es/, /fr/ and /pt/ dashboards. */
  localizedSlugs: ReadonlySet<string>;
  /**
   * Entities with a page (ontology ON-10: the SEO guard passed), by id. When
   * present, an `/entity/{id}/` URL not in it never enters the sitemap.
   */
  entityPages?: ReadonlyMap<string, EntitySeoEntry>;
  /**
   * Events per day across every non-draft tracker: the size of
   * `/briefing/{day}/`. When present, briefings decide `noindex` from it
   * (`briefingIndexable`).
   */
  briefingEvents?: ReadonlyMap<string, number>;
  /**
   * Event pages that exist in Spanish too, by their English address
   * (`/x/events/2026-12-21-…/`): only events with a current translation.
   */
  spanishEvents?: ReadonlySet<string>;
  /** Day of the newest daily edition: what `/today/` and its archive show. */
  latestEdition?: string;
  /** Storyline id → day of its last step: `/storylines/{id}/` and the list (plan 5.2). */
  storylines?: ReadonlyMap<string, string>;
}

// ── Daily briefings ─────────────────────────────────────────────────────────

/**
 * `/briefing/{day}/` exists for every day any tracker has an event: 1,868
 * pages on 2026-12-20, 25 of a sample of 30 before 2026 (one is 1346-08-26),
 * 19 of 30 a single event copied from its event page. Only a briefing of a
 * day the site covered as news, with enough events to be a summary rather
 * than a copy, is indexed; the rest are `noindex, follow` and stay out of the
 * sitemap (audit round 3, SEO #4).
 */
export const BRIEFING_INDEX_FROM = '2026-01-01';
export const BRIEFING_MIN_EVENTS = 3;

export function briefingIndexable(day: string, eventCount: number): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= BRIEFING_INDEX_FROM && eventCount >= BRIEFING_MIN_EVENTS;
}

/** The day of a `/briefing/{day}/` path, or null for any other path. */
export function briefingDay(path: string): string | null {
  const m = normalizePagePath(path).match(/^\/briefing\/(\d{4}-\d{2}-\d{2})\/$/);
  return m ? m[1] : null;
}

function pathOfUrl(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** The tracker a page belongs to, if any (`/es/x/events/…` → entry for x). */
export function trackerForPath(path: string, index: SeoIndex): TrackerSeoEntry | undefined {
  const seg = firstSegment(path);
  return seg ? index.trackers.get(seg) : undefined;
}

/**
 * Whether a page carries `noindex`: every page of a thin tracker, and a
 * briefing `briefingIndexable` rejects.
 */
export function isNoindexPath(pathname: string, basePath: string, index: SeoIndex): boolean {
  const { path } = splitLocale(pathname, basePath);
  const day = index.briefingEvents ? briefingDay(path) : null;
  if (day) return !briefingIndexable(day, index.briefingEvents?.get(day) ?? 0);
  // The old address of a storyline that joined another shows that one (threads.ts `aliases`).
  const [seg, id] = path.split('/').filter(Boolean);
  if ((seg === 'storylines' || seg === 'hilos') && id && index.storylines) return !index.storylines.has(id);
  return !!trackerForPath(path, index)?.thin;
}

/**
 * First path segments of pages that carry `noindex` on their own (the embed
 * widgets, the social command centre, the 404): a sitemap listing them asks
 * Google to crawl pages it is told not to index (audit 2026-12-19: the 139
 * `/embed/*` pages were all in sitemap-0.xml). A tracker slug never collides:
 * none of these is a tracker directory.
 */
export const NOINDEX_SEGMENTS: ReadonlySet<string> = new Set(['embed', 'social', '404']);

/**
 * Sitemap filter: drop every page of a thin tracker, in every locale, every
 * page that is `noindex` by itself (NOINDEX_SEGMENTS), and any entity page
 * the index does not list (only entities over the guard have one).
 */
export function sitemapIncludes(url: string, basePath: string, index: SeoIndex): boolean {
  const pathname = pathOfUrl(url);
  if (isNoindexPath(pathname, basePath, index)) return false;
  const { path } = splitLocale(pathname, basePath);
  const seg = firstSegment(path);
  if (seg && NOINDEX_SEGMENTS.has(seg) && !index.trackers.has(seg)) return false;
  const entity = trackerForPath(path, index) ? null : entityRoute(path);
  if (entity?.id !== undefined && index.entityPages) return index.entityPages.has(entity.id);
  return true;
}

/**
 * lastmod for a sitemap URL, `YYYY-MM-DD`, or undefined when nothing on the
 * page has a date worth claiming.
 *
 *  - event permalink `/x/events/2026-03-01-…/` → that event's day
 *  - any other tracker page, any locale → the tracker's latest event
 *  - `/briefing/2026-03-01/` and the edition `/today/2026-12-22/` → that day
 *  - home pages and `/briefing/` → the latest event across indexed trackers
 *  - entity page `/entity/Q30/`, any locale → the newest event it lists;
 *    the entity index `/entity/` → the newest across entity pages
 */
export function sitemapLastmod(url: string, basePath: string, index: SeoIndex, now: Date): string | undefined {
  const { path } = splitLocale(pathOfUrl(url), basePath);
  const segs = normalizePagePath(path).split('/').filter(Boolean);

  const tracker = trackerForPath(path, index);
  if (tracker) {
    if (segs[1] === 'events' && segs[2]) {
      const m = segs[2].match(/^(\d{4}-\d{2}-\d{2})/);
      const day = m ? latestDay([eventDateUpperBound(m[1])], now) : null;
      if (day) return day;
    }
    return tracker.lastmod ?? undefined;
  }

  const entity = entityRoute(path);
  if (entity && index.entityPages) {
    if (entity.id !== undefined) return index.entityPages.get(entity.id)?.lastmod ?? undefined;
    return latestDay([...index.entityPages.values()].map((e) => e.lastmod), now) ?? undefined;
  }

  const edition = editionDay(path);
  if (edition) return latestDay([edition], now) ?? undefined;
  if (segs[0] === 'today') return index.latestEdition;
  if (segs[0] === 'storylines') return segs[1] ? index.storylines?.get(segs[1]) : (latestDay([...(index.storylines?.values() ?? [])], now) ?? undefined);

  if (segs[0] === 'briefing' && segs[1]) {
    const day = latestDay([eventDateUpperBound(segs[1])], now);
    return day ?? undefined;
  }

  if (segs.length === 0 || (segs[0] === 'briefing' && segs.length === 1)) {
    const live = [...index.trackers.values()].filter((t) => !t.thin).map((t) => t.lastmod);
    return latestDay(live, now) ?? undefined;
  }

  return undefined;
}

export interface SitemapLink {
  lang: string;
  url: string;
}

/** The xhtml:link alternates for a sitemap URL — same rule as the HTML head. */
export function sitemapLinks(url: string, siteUrl: string, basePath: string, index: SeoIndex): SitemapLink[] | undefined {
  const { path } = splitLocale(pathOfUrl(url), basePath);
  const alts = hreflangAlternates({ siteUrl, basePath, path, localizedSlugs: index.localizedSlugs, spanishEvents: index.spanishEvents });
  return alts.length ? alts.map((a) => ({ lang: a.hreflang, url: a.href })) : undefined;
}

/**
 * The `serialize` hook for @astrojs/sitemap: adds lastmod and hreflang links.
 * It must never throw — the integration answers a throwing serialize by
 * logging an error and writing no sitemap at all, with the build still green.
 */
export function serializeSitemapItem<T extends { url: string; lastmod?: string; links?: unknown }>(
  item: T,
  opts: { siteUrl: string; basePath: string; index: SeoIndex; now: Date },
): T {
  try {
    const lastmod = sitemapLastmod(item.url, opts.basePath, opts.index, opts.now);
    const links = sitemapLinks(item.url, opts.siteUrl, opts.basePath, opts.index);
    const out: T = { ...item };
    if (lastmod) out.lastmod = lastmod;
    if (links) (out as { links?: unknown }).links = links;
    return out;
  } catch {
    return item;
  }
}
