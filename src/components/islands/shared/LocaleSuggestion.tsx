import { useEffect, useState } from 'react';
import {
  DEFAULT_LOCALE,
  getPreferredLocale,
  getSuggestedLocale,
  localizedPath,
  t,
  type Locale,
} from '../../../i18n/translations';

/**
 * "Ver en español" link on a page whose URL locale differs from the reader's
 * saved or browser language.
 *
 * The page's language comes from its URL (review 2026-12, F-04/T-05). Before
 * that, `/` in a Spanish browser silently rendered its islands in Spanish under
 * `<html lang="en">`; now it stays English and offers the Spanish page instead.
 * The suggestion is written in the language it offers (with a matching `lang`
 * attribute, WCAG 3.1.2), since that is the language its reader understands.
 *
 * Renders nothing on the server and until mount (no hydration mismatch), when
 * the languages already match, and once dismissed.
 */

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

export default function LocaleSuggestion() {
  const [offer, setOffer] = useState<Locale | null>(null);

  useEffect(() => {
    setOffer(suggestionFor(getPreferredLocale(), getSuggestedLocale(), readDismissed()));
  }, []);

  if (!offer) return null;

  const { pathname, search, hash } = window.location;
  const href = `${localizedPath(pathname, offer)}${search}${hash}`;
  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch {}
    setOffer(null);
  };

  return (
    <div lang={offer} style={styles.root} data-testid="locale-suggestion">
      <a href={href} hrefLang={offer} style={styles.link}>{t('locale.suggest', offer)}</a>
      <button type="button" onClick={dismiss} style={styles.close} aria-label={t('locale.dismiss', offer)}>×</button>
    </div>
  );
}

const styles = {
  root: {
    position: 'fixed',
    // Over the bottom edge: at the top it would cover the edition's headline.
    bottom: 16,
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 40,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '4px 6px 4px 12px',
    background: 'rgba(13, 17, 23, 0.92)',
    border: '1px solid rgba(88, 166, 255, 0.45)',
    borderRadius: 999,
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.72rem',
  },
  link: {
    color: '#58a6ff',
    textDecoration: 'none',
    fontWeight: 600,
  },
  close: {
    minWidth: 24,
    minHeight: 24,
    border: 'none',
    background: 'transparent',
    color: '#c9d1d9',
    cursor: 'pointer',
    fontSize: '0.9rem',
    lineHeight: 1,
  },
} satisfies Record<string, React.CSSProperties>;
