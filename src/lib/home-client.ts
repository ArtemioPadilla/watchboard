/**
 * home-client.ts — the little the home page does in the browser: open on the
 * map when the address is of the map, drop a picture its publisher no longer
 * serves, and count that the reader reached the map.
 */
import { trackEvent } from './analytics';
import { dropBrokenImages } from './drop-broken-images';
import { VIEW_STATE_KEYS } from './view-state-keys';
import { setPreferredLocale, type Locale } from '../i18n/locales';

/** Whether an address points at the map: a shared view (`?tracker=`, `?lat=`…) or one of its lists. */
export function isMapAddress(url: { search: string; hash: string }): boolean {
  if (url.hash === '#geo' || url.hash === '#domain') return true;
  if (url.hash) return false; // `#map` and the rest: the browser goes there by itself.
  const params = new URLSearchParams(url.search);
  return VIEW_STATE_KEYS.some((k) => params.has(k));
}

/** The site menu's link to this page in another language, on the view the reader has. */
export function sameViewHref(href: string, view: { search: string; hash: string }): string {
  return `${href}${view.search}${view.hash}`;
}

/** The map wrote its view in the address after the menu was drawn, so the links are completed when one is pressed. */
function keepViewAcrossLanguages(doc: Document): void {
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a.lang-switch-item[hreflang]')) {
    const plain = link.getAttribute('href') ?? '';
    link.addEventListener('click', () => {
      setPreferredLocale(link.hreflang as Locale);
      link.setAttribute('href', sameViewHref(plain, window.location));
    });
  }
}

export function installHomePage(doc: Document, url: { search: string; hash: string }): void {
  const map = doc.getElementById('map');
  if (map && isMapAddress(url)) map.scrollIntoView({ behavior: 'instant' });
  dropBrokenImages(doc, '.he-image img', '.he-image', (link) => link.parentElement?.classList.remove('has-image'));
  keepViewAcrossLanguages(doc);
  if (!map || typeof IntersectionObserver === 'undefined') return;
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    trackEvent('home_map_reached', {});
  }, { threshold: 0.5 });
  seen.observe(map);
}
