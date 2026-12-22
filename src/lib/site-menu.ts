/** site-menu.ts — the entries of the site's menu (SiteHeader.astro), in each language. */
import { localePrefix, t, type Locale } from '../i18n/translations';
import { editionPath } from './edition-view';

export interface MenuItem { id: 'today' | 'search'; label: string; href: string }

/**
 * French and Portuguese readers have the home page and the dashboards in their
 * language; the edition and the search open in English for them.
 */
export function siteMenu(locale: Locale, basePath = '/'): { home: string; items: MenuItem[] } {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const es = locale === 'es';
  return {
    home: `${base}${localePrefix(locale)}`,
    items: [
      { id: 'today', label: t('menu.today', locale), href: editionPath(es ? 'es' : 'en', base) },
      { id: 'search', label: t('menu.search', locale), href: `${base}${es ? 'es/' : ''}search/` },
    ],
  };
}
