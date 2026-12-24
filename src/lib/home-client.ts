/**
 * home-client.ts — the little the home page and the map's page do in the
 * browser. Home: take an address of when the map was its lower half to the
 * map's page, and drop a picture its publisher no longer serves. Map: keep the
 * view when the reader changes the language.
 */
import { trackEvent } from './analytics';
import { dropBrokenImages } from './drop-broken-images';
import { VIEW_STATE_KEYS } from './view-state-keys';
import { setPreferredLocale, type Locale } from '../i18n/locales';

/** Whether an address points at the map: a shared view (`?tracker=`, `?lat=`…) or one of its lists. */
export function isMapAddress(url: { search: string; hash: string }): boolean {
  if (['#map', '#geo', '#domain'].includes(url.hash)) return true;
  if (url.hash) return false;
  const params = new URLSearchParams(url.search);
  return VIEW_STATE_KEYS.some((k) => params.has(k));
}

/** The site menu's link to this page in another language, on the view the reader has. */
export function sameViewHref(href: string, view: { search: string; hash: string }): string {
  return `${href}${view.search}${view.hash}`;
}

/** The map wrote its view in the address after the menu was drawn, so the links are completed when one is pressed. */
function keepViewAcrossLanguages(doc: Document, win: Window): void {
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a.lang-switch-item[hreflang]')) {
    const plain = link.getAttribute('href') ?? '';
    link.addEventListener('click', () => {
      setPreferredLocale(link.hreflang as Locale);
      link.setAttribute('href', sameViewHref(plain, win.location));
    });
  }
}

/** Where an address of the old home page's map is now, view included. */
export function mapAddress(mapHref: string, url: { search: string; hash: string }): string {
  return `${mapHref}${url.search}${url.hash === '#map' ? '' : url.hash}`;
}

export function installHomePage(doc: Document, win: Window): void {
  const map = doc.querySelector<HTMLAnchorElement>('a.he-map');
  if (map && isMapAddress(win.location)) {
    win.location.replace(mapAddress(map.getAttribute('href') ?? '', win.location));
    return;
  }
  dropBrokenImages(doc, '.he-image img', '.he-image', (link) => link.parentElement?.classList.remove('has-image'));
}

export function installMapPage(doc: Document, win: Window): void {
  keepViewAcrossLanguages(doc, win);
  trackEvent('home_map_reached', {});
}
