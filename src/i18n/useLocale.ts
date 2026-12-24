import { createContext, useContext, useEffect, useState } from 'react';
import { DEFAULT_LOCALE, getPreferredLocale, type Locale } from './translations';

/**
 * The page's language, given by the island that knows it at build time
 * (CommandCenter): everything inside it is in that language from the server's
 * HTML on. The map of /es/ arrived with "Share view" and "City lights".
 */
export const LocaleContext = createContext<Locale | null>(null);

/**
 * SSR-safe locale hook for React islands: the locale of the page's URL
 * (`/es/…` → 'es', anything unprefixed → 'en'), never the browser's language.
 * See `getPreferredLocale` for why (review 2026-12, F-04/T-05).
 *
 * The server render of an island has no URL here and renders English. Reading
 * the URL during the first client render would diverge from that HTML and
 * throw React error #418 (hydration text mismatch), so the hook starts at the
 * server value and switches inside useEffect, after hydration has committed.
 * Islands that know the locale at build time take it as a prop
 * (FreshnessBadge's `locale`) or provide it to all they hold (LocaleContext).
 */
export function useLocale(): Locale {
  const given = useContext(LocaleContext);
  const [locale, setLocale] = useState<Locale>(DEFAULT_LOCALE);
  useEffect(() => {
    const detected = getPreferredLocale();
    if (detected !== DEFAULT_LOCALE) setLocale(detected);
  }, []);
  return given ?? locale;
}
