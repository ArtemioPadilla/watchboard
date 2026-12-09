/**
 * home-meta.ts — the homepage's <title>, meta/OG description and JSON-LD
 * description, in every locale (review item D-01, owner decision D7).
 *
 * Positioning: "verifiable context after the alert", not "the fastest". The
 * copy lives in src/i18n/translations.ts (`home.*`) so the four homepage
 * files (src/pages/index.astro and its es/fr/pt copies) share one wording
 * instead of each carrying its own string literal, which is how the old
 * "AI-sourced intelligence — real-time maps" copy drifted between locales.
 *
 * Pure: no I/O.
 */
import { t, tf, type Locale } from '../i18n/translations';

export interface HomeMeta {
  title: string;
  description: string;
  jsonLdDescription: string;
}

/** `trackerCount` is the number of non-draft trackers the homepage lists. */
export function homeMeta(locale: Locale, trackerCount: number): HomeMeta {
  return {
    title: t('home.title', locale),
    description: tf('home.description', locale, { count: trackerCount }),
    jsonLdDescription: tf('home.jsonLdDescription', locale, { count: trackerCount }),
  };
}
