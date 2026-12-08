import { useEffect, useState } from 'react';
import { DEFAULT_LOCALE, getPreferredLocale, type Locale } from './translations';

/**
 * SSR-safe locale hook for React islands: the locale of the page's URL
 * (`/es/…` → 'es', anything unprefixed → 'en'), never the browser's language.
 * See `getPreferredLocale` for why (review 2026-12, F-04/T-05).
 *
 * The server render of an island has no URL here and renders English. Reading
 * the URL during the first client render would diverge from that HTML and
 * throw React error #418 (hydration text mismatch), so the hook starts at the
 * server value and switches inside useEffect, after hydration has committed.
 * Islands that know the locale at build time (CommandCenter's `initialLocale`,
 * FreshnessBadge's `locale`) take it as a prop and render it from the start.
 */
export function useLocale(): Locale {
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  useEffect(() => {
    const detected = getPreferredLocale();
    if (detected !== DEFAULT_LOCALE) setLocale(detected);
  }, []);
  return locale;
}
