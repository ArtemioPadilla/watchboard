/** site-menu.ts — the entries of the site's menu (SiteHeader.astro), in each language. */
import { localePrefix, t, type Locale } from '../i18n/translations';
import { toLocalePath } from './localized-paths';
import { splitLocale } from './seo';

export type MenuId = 'today' | 'topics' | 'map' | 'search';
export interface MenuItem { id: MenuId; label: string; href: string }

/**
 * French and Portuguese readers have the home page and the dashboards in their
 * language; the rest opens in English for them.
 */
export function siteMenu(locale: Locale, basePath = '/'): { home: string; items: MenuItem[] } {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const at = (path: string): string => (locale === 'es' ? `${base}es${toLocalePath(path, 'es')}` : `${base}${path.slice(1)}`);
  const home = `${base}${localePrefix(locale)}`;
  return {
    home,
    items: [
      { id: 'today', label: t('menu.today', locale), href: at('/today/') },
      { id: 'topics', label: t('menu.topics', locale), href: at('/topics/') },
      { id: 'map', label: t('menu.map', locale), href: `${home}#map` },
      { id: 'search', label: t('menu.search', locale), href: at('/search/') },
    ],
  };
}

/** The entry a page belongs to. The home page is none of them: it opens on the edition and has the map below. */
export function menuItemOf(pathname: string, basePath: string): MenuId | undefined {
  const { path } = splitLocale(pathname, basePath);
  const seg = path.split('/')[1];
  return seg === 'today' || seg === 'topics' || seg === 'search' ? seg : undefined;
}
