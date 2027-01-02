/**
 * language-memory.ts — the language a reader chose, and the one they came
 * from (hallazgo 6.5).
 *
 * The page's language is its address's (locales.ts), and the browser's only
 * suggests one. But who pressed "ES" said so: `/` takes them to `/es/` from
 * then on, before it is drawn (the inline script of HomePage.astro), until
 * they press "EN". And French and Portuguese readers land all the time on
 * pages that exist in English only, which had no way back to `/fr/`: the menu
 * shows their language there and the site's name leads to their home page.
 */
import { DEFAULT_LOCALE, localeFromPathname, setPreferredLocale, SUPPORTED_LOCALES, type Locale } from '../i18n/locales';

export const CHOSEN_KEY = 'watchboard-locale';
const FROM_KEY = 'watchboard-locale-from';

const known = (v: string | null | undefined): Locale | null => (v && SUPPORTED_LOCALES.includes(v as Locale) ? (v as Locale) : null);

/** The reader's language on a page that is not in it: the one of the pages they come from, else the one they chose. */
export function wayBack(page: Locale, from: string | null, chosen: string | null): Locale | null {
  const mine = known(from) ?? known(chosen);
  return mine && mine !== DEFAULT_LOCALE && mine !== page ? mine : null;
}

/** A page of the site in `mine`: `/iran-conflict/` → `/es/iran-conflict/`. */
export function backTo(mine: Locale, href: string, basePath: string): string {
  const base = basePath.replace(/\/?$/, '/');
  return `${base}${mine}/${href.slice(base.length)}`;
}

const read = (win: Window, store: 'localStorage' | 'sessionStorage', key: string): string | null => {
  try { return win[store].getItem(key); } catch { return null; }
};

export function installLanguageMemory(doc: Document, win: Window): void {
  const page = localeFromPathname(win.location.pathname);
  const from = (value: Locale) => { try { win.sessionStorage.setItem(FROM_KEY, value); } catch { /* private mode */ } };
  if (page !== DEFAULT_LOCALE) from(page);
  // Pressing a language, in the menu or in the offer, is choosing it.
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a.lang-switch-item[hreflang], [data-locale-offer] a[hreflang]')) {
    link.addEventListener('click', () => { const l = known(link.hreflang); if (l) { setPreferredLocale(l); from(l); } });
  }
  const mine = wayBack(page, read(win, 'sessionStorage', FROM_KEY), read(win, 'localStorage', CHOSEN_KEY));
  if (!mine) return;
  // The 3D globe has no menu, and its one way out left a reader of /es/ on the English page.
  const out = doc.querySelector('a.globe-back-link');
  if (out) out.setAttribute('href', backTo(mine, out.getAttribute('href') ?? '/', import.meta.env?.BASE_URL ?? '/'));
  const link = doc.querySelector<HTMLAnchorElement>(`a.lang-switch-item[hreflang="${mine}"]`);
  if (!link) return;
  link.hidden = false;
  link.dataset.mine = '';
  link.closest<HTMLElement>('nav')!.hidden = false;
  if (page === DEFAULT_LOCALE) doc.querySelector('a.sh-brand')?.setAttribute('href', `${(import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/')}${mine}/`);
}
