/**
 * The language switcher's links (`LanguageSwitcher.astro`, the mobile tab
 * shell's header): one per locale the page exists in, or, for an English-only
 * page, the locales of a page that has them (an event page offers its
 * tracker's dashboard). Before round 3 only the home page could change
 * language: from /es/gaza-war/ there was no way back to English (audit round
 * 3, web #6 / SEO #13). Same rules as hreflang (`routeLocales` in seo.ts).
 */
import { localizedPath, routeLocales, splitLocale, type SeoLocale } from './seo';

/** Each language named in itself: the reader looking for it reads that one. */
export const LANGUAGE_NAMES: Record<SeoLocale, string> = {
  en: 'English',
  es: 'Español',
  fr: 'Français',
  pt: 'Português',
};

export interface LanguageLink {
  locale: SeoLocale;
  /** Site-relative URL with the base path. */
  href: string;
  /** The page being viewed. */
  current: boolean;
  /** Its own name ("Español"). */
  name: string;
}

function withBase(basePath: string, path: string): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${path.replace(/^\/+/, '')}`;
}

/**
 * Links for the page at `pathname` (locale prefix included). `fallbackPath`
 * (locale-less, e.g. `/iran-conflict/`) is where the other languages go when
 * the page itself exists in one language only. Empty when there is nothing
 * to switch to.
 */
export function languageLinks(opts: {
  pathname: string;
  basePath: string;
  localizedSlugs: ReadonlySet<string>;
  fallbackPath?: string;
}): LanguageLink[] {
  const { locale, path } = splitLocale(opts.pathname, opts.basePath);
  let target = path;
  let locales = routeLocales(path, opts.localizedSlugs);
  if (locales.length < 2 && opts.fallbackPath) {
    target = opts.fallbackPath;
    locales = routeLocales(opts.fallbackPath, opts.localizedSlugs);
  }
  if (locales.length < 2) return [];
  return locales.map((l) => {
    const current = l === locale;
    const href = current ? localizedPath(path, l) : localizedPath(target, l);
    return { locale: l, href: withBase(opts.basePath, href), current, name: LANGUAGE_NAMES[l] };
  });
}

/**
 * The one link a cramped header shows: English pages offer Spanish (the
 * second language of the audience), every other page offers English.
 */
export function primaryAlternate(links: readonly LanguageLink[]): LanguageLink | undefined {
  const current = links.find((l) => l.current)?.locale ?? 'en';
  const want: SeoLocale = current === 'en' ? 'es' : 'en';
  return links.find((l) => l.locale === want && !l.current);
}
