/**
 * What of a localized map is still in English, item by item. The map's words
 * are translated one by one from the memory (data.ts), so a list mixes both;
 * guessing from the text called "Ataque masivo contra Kiev" English and said
 * nothing a reader could see. The localized payload carries the answer (`en`).
 */
import type { Locale } from '../i18n/translations';
import { englishLookup } from './fallback-lang';
import { nameLang } from './text-lang';
import type { FlatEvent } from './timeline-utils';
import type { TrackerDataView } from './tracker-data-payload';

/** 1: its name is in English. 2: its note. 3: both. Absent: neither. */
export type InEnglish<T> = T & { en?: 1 | 2 | 3 };

export function withEnglish<T>(item: T, name: boolean, note: boolean): InEnglish<T> {
  const en = (name ? 1 : 0) + (note ? 2 : 0);
  return (en ? { ...item, en } : item) as InEnglish<T>;
}

/** The payload's map and events as a page in `locale` shows them: a page that reads the English file has everything in English. */
export function mapInLocale(data: TrackerDataView, locale: Locale): Pick<TrackerDataView, 'mapPoints' | 'mapLines' | 'events'> {
  if (locale === 'en') return data;
  const all = !data.englishFallback;
  const { event } = englishLookup(data.englishFallback, all);
  return {
    mapPoints: all ? data.mapPoints.map((p) => withEnglish(p, true, true)) : data.mapPoints,
    mapLines: all ? data.mapLines.map((l) => withEnglish(l, true, true)) : data.mapLines,
    events: data.events.map((e): FlatEvent => (event(e.id) ? { ...e, lang: 'en' } : e)),
  };
}

/** A name of a place ("Kharkiv", "Port Sudan") reads the same in every language; a phrase does not. */
const isPhrase = (text: string): boolean => /\b(?:of|the|in|at|to|by|on|and|for|from|with)\b/i.test(text) || /(?:^|\s)[a-z]{3,}/.test(text);

/**
 * How a text of the map is marked: `lang` for a screen reader, and `en-mark`
 * (global.css writes "(in English)" after it) when a reader needs telling.
 */
export function englishText(item: { en?: 1 | 2 | 3 } | undefined, part: 'name' | 'note', text: string | undefined, locale: Locale): { lang?: string; className?: string } {
  if (locale === 'en' || !text || !((item?.en ?? 0) & (part === 'name' ? 1 : 2))) return {};
  const lang = nameLang(text, locale);
  return lang ? { lang, ...(isPhrase(text) ? { className: 'en-mark' } : {}) } : {};
}
