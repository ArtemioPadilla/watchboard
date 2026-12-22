/**
 * locale-offer.ts — the "Ver en español" link of a page whose language is not
 * the reader's (static/LocaleOffer.astro).
 *
 * The page's language comes from its URL (review 2026-12, F-04/T-05). Before
 * that, `/` in a Spanish browser silently rendered its islands in Spanish under
 * `<html lang="en">`; now it stays English and offers the Spanish page instead.
 */
import { DEFAULT_LOCALE, getPreferredLocale, getSuggestedLocale, type Locale } from '../i18n/locales';

export const DISMISS_KEY = 'watchboard-locale-suggest-dismissed';

/** Which locale to offer, or null. Pure, for tests. */
export function suggestionFor(pageLocale: Locale, suggested: Locale, dismissed: boolean): Locale | null {
  if (dismissed) return null;
  // Only unprefixed (English) pages suggest: a reader on /es/ chose /es/.
  if (pageLocale !== DEFAULT_LOCALE) return null;
  if (suggested === pageLocale) return null;
  return suggested;
}

function readDismissed(): boolean {
  try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
}

/** The page carries one hidden offer per language it exists in; the reader's is shown and the others go. */
export function installLocaleOffer(doc: Document, win: Window): void {
  const offers = [...doc.querySelectorAll<HTMLElement>('[data-locale-offer]')];
  if (!offers.length) return;
  const offer = suggestionFor(getPreferredLocale(), getSuggestedLocale(), readDismissed());
  for (const box of offers) {
    if (box.lang !== offer) { box.remove(); continue; }
    const link = box.querySelector('a')!;
    link.href = `${link.getAttribute('href')}${win.location.search}${win.location.hash}`; // the same view of the map
    box.querySelector('button')!.addEventListener('click', () => {
      try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* private mode: it comes back next time */ }
      box.remove();
    });
    box.hidden = false;
  }
}
