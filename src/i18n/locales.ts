/**
 * locales.ts — the site's languages and their addresses. Apart from
 * translations.ts because its table weighs 48 KB compressed, and a script that
 * only needs to know which language the page is in should not bring it.
 */
import { fromLocalePath, toLocalePath } from '../lib/localized-paths';

export type Locale = 'en' | 'es' | 'fr' | 'pt';

export const DEFAULT_LOCALE: Locale = 'en';
export const SUPPORTED_LOCALES: Locale[] = ['en', 'es', 'fr', 'pt'];

export function getLocaleFromUrl(url: URL): Locale {
  const parts = url.pathname.split('/');
  const lang = parts[1]; // e.g., /es/... (first segment after root)
  if (SUPPORTED_LOCALES.includes(lang as Locale)) return lang as Locale;
  // Check after base path
  const base = parts[2];
  if (SUPPORTED_LOCALES.includes(base as Locale)) return base as Locale;
  return DEFAULT_LOCALE;
}

/** The site's base path with a trailing slash ('/' unless astro.config sets `base`). */
function siteBase(): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

/**
 * The locale a pathname is served in: its first segment after the base path
 * when that is `es`, `fr` or `pt`; English otherwise.
 * `/es/iran-conflict/` → 'es', `/iran-conflict/` → 'en', `/` → 'en'.
 */
export function localeFromPathname(pathname: string, base: string = siteBase()): Locale {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname.replace(/^\/+/, '');
  const first = rest.split('/')[0];
  return SUPPORTED_LOCALES.includes(first as Locale) ? (first as Locale) : DEFAULT_LOCALE;
}

/** Path prefix (relative to the base path) for a locale: '' for English, 'es/' for Spanish. */
export function localePrefix(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? '' : `${locale}/`;
}

/** Link to a tracker dashboard in the given locale. */
export function trackerHref(basePath: string, slug: string, locale: Locale): string {
  return `${basePath}${localePrefix(locale)}${slug}/`;
}

/**
 * The same page in another locale: swaps (or adds, or removes) the locale
 * segment after the base path. Only meaningful for pages that exist in every
 * locale (the homepage and tracker dashboards).
 */
export function localizedPath(pathname: string, target: Locale, base: string = siteBase()): string {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname.replace(/^\/+/, '');
  const segments = rest.split('/');
  const from = SUPPORTED_LOCALES.includes(segments[0] as Locale) ? segments.shift()! : DEFAULT_LOCALE;
  const path = toLocalePath(fromLocalePath(`/${segments.join('/')}`, from), target);
  return `${base}${localePrefix(target)}${path.slice(1)}`;
}

/**
 * The UI language of the page being viewed: the one in its URL.
 *
 * This used to be the reader's saved choice or `navigator.language`, so the
 * islands spoke the browser's language whatever page they were on: `/es/` in
 * an English browser rendered its islands in English under `<html lang="es">`,
 * and `/` in a Spanish browser rendered Spanish under `lang="en"` (review
 * 2026-12, F-04/T-05; WCAG 3.1.1 and 3.1.2). The URL is what the server
 * rendered, what `<html lang>` says and what a shared link promises, so it
 * decides. The browser's language only *suggests* a locale (see
 * `getSuggestedLocale`) and never switches one.
 *
 * SSR has no URL here and returns English; islands call this after mount
 * (`useLocale`) or receive the locale as a prop.
 */
export function getPreferredLocale(): Locale {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  return localeFromPathname(window.location.pathname);
}

/**
 * The locale worth offering a reader on a page in another language: the one
 * they picked with the language switcher, else their browser's. Used only to
 * show a "Ver en español" link; it never changes the page's language.
 */
export function getSuggestedLocale(): Locale {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  try {
    const saved = localStorage.getItem('watchboard-locale');
    if (saved && SUPPORTED_LOCALES.includes(saved as Locale)) return saved as Locale;
  } catch {}
  const browserLang = (navigator.language || '').slice(0, 2);
  if (SUPPORTED_LOCALES.includes(browserLang as Locale)) return browserLang as Locale;
  return DEFAULT_LOCALE;
}

export function setPreferredLocale(locale: Locale): void {
  try { localStorage.setItem('watchboard-locale', locale); } catch {}
}
