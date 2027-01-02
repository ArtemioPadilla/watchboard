/**
 * site-menu.ts — where everything is: the entries of the menu (SiteHeader.astro),
 * its "More" and the footer (Footer.astro), in each language. A public page is
 * linked from here or it is an orphan: site-menu.test.ts reads src/pages/ and
 * fails on one nobody links.
 */
import { localePrefix, t, tf, type Locale, type TranslationKey } from '../i18n/translations';
import { channelsFor } from './channels';
import { toLocalePath } from './localized-paths';
import { EN_ES_SEGMENTS, ENTITY_SEGMENT, splitLocale } from './seo';

export type MenuId = 'today' | 'topics' | 'map' | 'graph' | 'search';
export interface MenuItem { id: MenuId; label: string; href: string }

/** A page that exists in the four languages, in the reader's. */
function ownPath(path: string, locale: Locale, basePath: string): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${localePrefix(locale)}${toLocalePath(path, locale).slice(1)}`;
}
/** Where the map is, in each language: `/map/`, `/es/mapa/`, `/fr/carte/`, `/pt/mapa/`. */
export const mapPath = (locale: Locale, basePath = '/'): string => ownPath('/map/', locale, basePath);
/** Where the list of topics is: `/topics/`, `/es/temas/`, `/fr/sujets/`, `/pt/temas/`. */
export const topicsPath = (locale: Locale, basePath = '/'): string => ownPath('/topics/', locale, basePath);

/**
 * French and Portuguese readers have the home page, the topics, the map, the search and the dashboards in
 * their language; the rest opens in English for them. Their "Today" is the home page, which has the
 * day's edition in their words: the edition's own page opened in English.
 */
export function siteMenu(locale: Locale, basePath = '/'): { home: string; items: MenuItem[] } {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const at = (path: string): string => (locale === 'es' ? `${base}es${toLocalePath(path, 'es')}` : `${base}${path.slice(1)}`);
  const home = `${base}${localePrefix(locale)}`;
  return {
    home,
    items: [
      { id: 'today', label: t('menu.today', locale), href: locale === 'fr' || locale === 'pt' ? home : at('/today/') },
      { id: 'topics', label: t('menu.topics', locale), href: topicsPath(locale, base) },
      { id: 'map', label: t('menu.map', locale), href: mapPath(locale, base) },
      { id: 'graph', label: t('site.graph', locale), href: at('/graph/') },
      { id: 'search', label: t('menu.search', locale), href: `${home}search/` },
    ],
  };
}

/** The entry a page belongs to. The home page is none of them, but for French and Portuguese readers, whose "Today" it is. */
export function menuItemOf(pathname: string, basePath: string): MenuId | undefined {
  const { path, locale } = splitLocale(pathname, basePath);
  if (path === '/' && (locale === 'fr' || locale === 'pt')) return 'today';
  const seg = path.split('/')[1];
  return seg === 'today' || seg === 'topics' || seg === 'map' || seg === 'graph' || seg === 'search' ? seg : undefined;
}

/** Where the site is written to by email: the About and the Privacy pages say the same one. */
export const CONTACT_EMAIL = 'admin@watchboard.dev';
export const REPO_URL = 'https://github.com/ArtemioPadilla/watchboard';

type LinkId =
  | 'today' | 'topics' | 'map' | 'videos' | 'archive'
  | 'graph' | 'entities' | 'storylines' | 'coverage' | 'geo' | 'days'
  | 'alerts' | 'newsletter' | 'rss' | 'telegram' | 'bluesky'
  | 'how' | 'methodology' | 'corrections' | 'sources' | 'status' | 'audit' | 'roadmap' | 'privacy'
  | 'embed' | 'api' | 'skill' | 'guide' | 'vote' | 'report' | 'github';

export interface SiteLink {
  id: LinkId;
  label: string;
  /** One line on what is there; the menu shows it, the footer does not. */
  note?: string;
  /** Absent for the alerts: they open a panel in the page (open-alerts.ts). */
  href?: string;
  /** Set when the page is in English only. */
  hreflang?: 'en';
  external?: boolean;
}
export interface SiteGroup { id: 'read' | 'explore' | 'follow' | 'about' | 'use'; label: string; links: SiteLink[] }

const PAGES: Partial<Record<LinkId, string>> = {
  today: '/today/', topics: '/topics/', map: '/map/', videos: '/videos/', archive: '/today/archive/',
  graph: '/graph/', entities: `/${ENTITY_SEGMENT}/`, storylines: '/storylines/', coverage: '/coverage/', geo: '/geo/', days: '/briefing/',
  newsletter: '/newsletter/', rss: '/feeds/',
  how: '/about/', methodology: '/methodology/', corrections: '/corrections/', sources: '/sources/', status: '/metrics/', audit: '/breaking-news-audit/', roadmap: '/roadmap/', privacy: '/privacy/',
  embed: '/embeds/', api: '/api/', skill: '/skill/', guide: '/guide/', vote: '/vote/', report: '/report/',
};
const elsewhere = (locale: Locale): Partial<Record<LinkId, { label: string; href: string }>> => {
  const { telegram, bluesky } = channelsFor(locale);
  return { telegram: { label: 'Telegram', href: telegram }, bluesky: { label: 'Bluesky', href: bluesky }, github: { label: 'GitHub', href: REPO_URL } };
};
const NOTES: ReadonlySet<LinkId> = new Set(['entities', 'storylines', 'coverage', 'videos']);

/** The address of a page in the reader's language, or the English one marked as such. */
export function pageHref(path: string, locale: Locale, basePath = '/'): Pick<SiteLink, 'href' | 'hreflang'> {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  if (path === '/map/' || path === '/topics/') return { href: ownPath(path, locale, base) };
  const seg = path.split('/')[1];
  if (locale === 'es' && (EN_ES_SEGMENTS.has(seg) || seg === ENTITY_SEGMENT)) return { href: `${base}es${toLocalePath(path, 'es')}` };
  return { href: `${base}${path.slice(1)}`, ...(locale === 'en' ? {} : { hreflang: 'en' as const }) };
}

function links(ids: readonly LinkId[], locale: Locale, basePath: string, entities: number): SiteLink[] {
  return ids.map((id) => {
    const out = elsewhere(locale)[id];
    if (out) return { id, ...out, external: true };
    const label = t((id === 'today' || id === 'topics' || id === 'map' ? `menu.${id}` : `site.${id}`) as TranslationKey, locale);
    const note = NOTES.has(id) ? { note: tf(`site.${id}Note` as TranslationKey, locale, { count: entities }) } : {};
    return { id, label, ...note, ...(PAGES[id] ? pageHref(PAGES[id], locale, basePath) : {}) };
  });
}

/** What the menu keeps under "More". */
export function moreMenu(locale: Locale, basePath: string, entities: number): SiteGroup[] {
  return [
    { id: 'explore', label: t('site.explore', locale), links: links(['entities', 'storylines', 'coverage', 'videos'], locale, basePath, entities) },
    { id: 'follow', label: t('site.follow', locale), links: links(['alerts', 'newsletter', 'rss'], locale, basePath, entities) },
    { id: 'about', label: t('site.aboutLong', locale), links: links(['how', 'methodology', 'corrections', 'status', 'vote', 'embed', 'api', 'privacy'], locale, basePath, entities) },
  ];
}

/** The footer of every page: all there is, in five groups. */
export function footerMenu(locale: Locale, basePath: string): SiteGroup[] {
  const group = (id: SiteGroup['id'], ids: readonly LinkId[]): SiteGroup => ({ id, label: t(`site.${id}`, locale), links: links(ids, locale, basePath, 0) });
  return [
    group('read', ['today', 'topics', 'map', 'videos', 'archive']),
    group('explore', ['graph', 'entities', 'storylines', 'coverage', 'geo', 'days']),
    group('follow', ['alerts', 'newsletter', 'rss', 'telegram', 'bluesky']),
    group('about', ['how', 'methodology', 'corrections', 'sources', 'status', 'audit', 'roadmap', 'privacy']),
    group('use', ['embed', 'api', 'skill', 'guide', 'vote', 'report', 'github']),
  ];
}
