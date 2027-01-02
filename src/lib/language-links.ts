/**
 * The language switcher's links (`LanguageSwitcher.astro`): one per locale the page exists in, or, for an English-only
 * page, the locales of a page that has them (an event page offers its
 * tracker's dashboard). Before round 3 only the home page could change
 * language: from /es/gaza-war/ there was no way back to English (audit round
 * 3, web #6 / SEO #13). Same rules as hreflang (`routeLocales` in seo.ts).
 */
import { ENGLISH_ONLY_HASH } from './only-english';
import { localizedPath, routeLocales, SEO_LOCALES, splitLocale, type SeoLocale } from './seo';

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
 * (locale-less, e.g. `/iran-conflict/`) is where the languages the page does
 * not have go: all the others from an event in English only, French and
 * Portuguese from one that is in Spanish too. Empty when there is nothing to
 * switch to.
 */
export function languageLinks(opts: {
  pathname: string;
  basePath: string;
  localizedSlugs: ReadonlySet<string>;
  /** Event pages that exist in Spanish (SeoIndex.spanishEvents). */
  spanishEvents?: ReadonlySet<string>;
  fallbackPath?: string;
}): LanguageLink[] {
  const { locale, path } = splitLocale(opts.pathname, opts.basePath);
  const own = routeLocales(path, opts.localizedSlugs, opts.spanishEvents);
  const { fallbackPath } = opts;
  const locales = fallbackPath && own.length < SEO_LOCALES.length ? routeLocales(fallbackPath, opts.localizedSlugs) : own;
  if (locales.length < 2) return [];
  return locales.map((l) => {
    const current = l === locale;
    const href = localizedPath(current || own.includes(l) || !fallbackPath ? path : fallbackPath, l);
    // The topic instead of the page: it says so there (topic-client.ts), or a reader who asked for the news in Spanish lands on another one.
    const instead = !current && !own.includes(l) && !!fallbackPath && fallbackPath !== '/';
    return { locale: l, href: withBase(opts.basePath, href) + (instead ? ENGLISH_ONLY_HASH : ''), current, name: LANGUAGE_NAMES[l] };
  });
}
