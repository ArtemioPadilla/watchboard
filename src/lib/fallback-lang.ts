/**
 * `lang="en"` on text that a localized page shows in English.
 *
 * `/es/`, `/fr/` and `/pt/` dashboards serve a translated data file only while
 * it translates the English file that is live now (locale-data.ts); anything
 * else falls back to English, file by file. The page still declares
 * `<html lang="es">`, so a screen reader read an English headline with Spanish
 * phonetics and a browser translator skipped it as already Spanish. WCAG 3.1.2
 * (Language of Parts) asks for the change of language to be marked.
 *
 * `loadTrackerData(slug, era, locale)` records what it served from the English
 * files in `englishFallback` (only on a non-English locale), beside the data
 * rather than in it: the data objects stay byte-identical to the English ones,
 * which is what the payload and per-file locale tests compare.
 *
 * Pure: no glob, no fs. Safe for islands.
 */
import type { Locale } from '../i18n/translations';

export const FALLBACK_LANG = 'en' as const;
export type FallbackLang = typeof FALLBACK_LANG;

/** What a localized load served from the English files. */
export interface EnglishFallback {
  /** meta.json (hero headline, operation name, …). */
  meta: boolean;
  /** kpis.json (labels; values are never translated). */
  kpis: boolean;
  /** Ids of the events served from an English file (timeline.json or a daily partition). */
  eventIds: string[];
  /** Era labels in English: timeline.json's when it fell back, and the partition era (config text). */
  eras: string[];
  /**
   * Whole-file sections served from the English file (audit round 2, #3):
   * most trackers translate only meta, KPIs, events and digests, so the
   * casualty table, economic grid, claims, political cards and military tabs
   * of /es/, /fr/ and /pt/ dashboards were English text with no `lang`.
   * Absent = none (and on English loads).
   */
  sections?: Partial<Record<FileSection, boolean>>;
  /** Texts of an English meta.json that are in the page's language all the same: the translation memory holds them. */
  ownText?: { headline?: boolean; summary?: boolean; note?: boolean };
  /** Ids of the map's points whose name (`labels`) or note (`notes`) is in English, and of its lines. */
  mapText?: { labels: string[]; notes: string[]; lines: string[] };
}

/** Is this text of the opening still in English? */
export const metaEnglish = (f: Pick<EnglishFallback, 'meta' | 'ownText'>, part: 'headline' | 'summary' | 'note'): boolean => f.meta && !f.ownText?.[part];

/** Dashboard sections read from one data file each. */
export type FileSection = 'casualties' | 'econ' | 'claims' | 'political' | 'strikeTargets' | 'retaliation' | 'assets';

export const NO_FALLBACK: EnglishFallback = { meta: false, kpis: false, eventIds: [], eras: [] };

/**
 * The `lang` attribute for an element on a page in `pageLocale` whose text is
 * English when `english` is true: `'en'` then, otherwise undefined (the
 * attribute is omitted and the page language applies). English pages never
 * mark anything.
 */
export function fallbackLang(pageLocale: Locale | undefined, english: boolean | undefined): FallbackLang | undefined {
  if (!pageLocale || pageLocale === 'en') return undefined;
  return english ? FALLBACK_LANG : undefined;
}

/** Union of several loads' fallbacks (aggregate trackers merge their children). */
export function mergeFallbacks(parts: EnglishFallback[], pick: Pick<EnglishFallback, 'meta' | 'kpis' | 'ownText'>): EnglishFallback {
  const merged: EnglishFallback = {
    meta: pick.meta,
    kpis: pick.kpis,
    eventIds: [...new Set(parts.flatMap((p) => p.eventIds))],
    eras: [...new Set(parts.flatMap((p) => p.eras))],
  };
  // A merged section holds every part's rows: English if any part's was.
  const sections: Partial<Record<FileSection, boolean>> = {};
  for (const p of parts) {
    for (const [k, v] of Object.entries(p.sections ?? {}) as [FileSection, boolean][]) {
      if (v) sections[k] = true;
    }
  }
  if (Object.keys(sections).length > 0) merged.sections = sections;
  if (pick.ownText) merged.ownText = pick.ownText;
  if (parts.some((p) => p.mapText)) {
    const all = (k: 'labels' | 'notes' | 'lines') => [...new Set(parts.flatMap((p) => p.mapText?.[k] ?? []))];
    merged.mapText = { labels: all('labels'), notes: all('notes'), lines: all('lines') };
  }
  return merged;
}

/**
 * Lookup for a client island: is this event / era English on this page?
 * `allEnglish` covers a localized page that reads the English payload (no
 * file of the tracker is translated, `servesLocaleData` false): that payload
 * carries no `englishFallback`, and all of it is English.
 */
export function englishLookup(
  fallback: (Pick<EnglishFallback, 'eventIds' | 'eras'> & { allEvents?: boolean }) | undefined,
  allEnglish: boolean,
) {
  const ids = new Set(fallback?.eventIds ?? []);
  const eras = new Set(fallback?.eras ?? []);
  const allEvents = allEnglish || Boolean(fallback?.allEvents);
  return {
    event: (id: string) => allEvents || ids.has(id),
    era: (name: string) => allEnglish || eras.has(name),
  };
}

/**
 * A homepage hero headline in the page locale: the page's own when the tracker
 * has a translation (`ownHeadline`), else the English one,
 * marked `lang="en"` on a localized page (audit round 2, #3: the broadcast
 * lower-third, ticker, feed rows and hero card read English headlines with
 * the page's Spanish, French or Portuguese voice).
 */
export function localizedHeadline(
  pageLocale: Locale | undefined,
  headline: string | undefined,
  ownHeadline: string | undefined,
): { text: string | undefined; lang: FallbackLang | undefined } {
  if (pageLocale && pageLocale !== 'en' && ownHeadline) return { text: ownHeadline, lang: undefined };
  return { text: headline, lang: fallbackLang(pageLocale, !!headline) };
}
