/**
 * local-text.ts — one text of the English data, in the page's language.
 *
 * A file is served translated only whole (locale-data.ts), and the long lists
 * of a topic never got there: on 2026-12-22 no topic had its casualties,
 * economy, disputed questions, people or military lists in Spanish, because a
 * single new row turns the file back to English. A row is read by itself, so
 * it is translated by itself: each text is looked up in the translation memory
 * on its way to the page, and the ones that are not there stay in English and
 * say so (`lang`), which is what a screen reader and a translator need.
 *
 * Figures ("Up to 13 killed", "$145 billion") are in no file to translate:
 * they change every night. The memory first, for the ones a person wrote, then
 * the rules of figure-es.ts.
 *
 * Build only (the memory is on disk).
 */
import type { Locale } from '../i18n/translations';
import { figureEs } from './figure-es';
import { figureIn } from './figure-fr-pt';
import { categoryFamily } from './map-style';
import { fallbackTextLang } from './text-lang';
import type { Translated } from './topic-facts';
import { trackerNameEs, trackerNameFrPt } from './tracker-names-es';
import { COUNTRY_NAMES } from './country-names';
import { cachedMemory, isIdentityString, lookup } from './translation-memory';

export interface Said { text: string; lang?: string }

const asIs = (text: string, locale: Locale): Said => {
  const lang = fallbackTextLang(text, locale, true);
  return lang ? { text, lang } : { text };
};

/** A sentence, a name or a label. `english`: it comes from the English file. */
export function localText(text: string, locale: Locale | undefined, english = true): Said {
  if (!locale || locale === 'en' || !english || !text || isIdentityString(text)) return { text };
  const own = lookup(cachedMemory(locale), text);
  return own === undefined ? asIs(text, locale) : { text: own };
}

/** A figure by the rules of its language: figure-es.ts, figure-fr-pt.ts. */
export const figureOf = (text: string, locale: Locale): string | undefined => (locale === 'es' ? figureEs(text) : locale === 'en' ? text : figureIn(text, locale));

/** The memory's, unless the rules know better: some French and Portuguese were kept with the English comma ("2,874 km²"). */
function memoryFigure(text: string, locale: Locale): string | undefined {
  const own = lookup(cachedMemory(locale), text);
  return own !== undefined && locale !== 'es' && /\d,\d{3}(?!\d)/.test(own) ? undefined : own;
}

/** A figure, a change or a free-text date: always as the English file writes it, whatever the file it is in. */
export function localValue(text: string, locale: Locale | undefined): Said {
  if (!locale || locale === 'en' || !text) return { text };
  // "2,874" has no word to translate, and is still written another way.
  // Beside "19.90 MXN" a bare "$" is pesos to who reads in Mexico.
  if (isIdentityString(text)) return { text: locale === 'es' ? text.replace(/\$(?=\d)/g, 'US$') : figureOf(text, locale) ?? text };
  const own = memoryFigure(text, locale) ?? figureOf(text, locale);
  if (own !== undefined) return { text: own };
  // "+1,299 ha" says the same everywhere; "Blockade reinstated" does not.
  return /[a-z]{3,}/i.test(text) ? asIs(text, locale) : { text };
}

/** A text in every language it is translated to, for the files the four pages share. */
export function inEveryLocale(text: string, say: (text: string, locale: Locale) => Said = localText): Translated {
  return { text, ...Object.fromEntries((['es', 'fr', 'pt'] as const).flatMap((l) => { const s = say(text, l); return s.lang ? [] : [[l, s.text]]; })) };
}

/** "Brazil" → "Brasil", "Brésil": a country needs no translator. */
function countryIn(english: string, locale: Locale | undefined): string | undefined {
  if (locale !== 'fr' && locale !== 'pt') return undefined;
  const code = Object.keys(COUNTRY_NAMES).find((c) => COUNTRY_NAMES[c] === english);
  return code && new Intl.DisplayNames([locale === 'pt' ? 'pt-BR' : locale], { type: 'region' }).of(code);
}

/**
 * A topic's short name. The table (tracker-names-es.ts) first, which posts
 * read too; a topic newer than the table has its name in the memory.
 */
export function topicName(slug: string, english: string, locale: Locale | undefined): string {
  const table = locale === 'es' ? trackerNameEs(slug) : locale === 'fr' || locale === 'pt' ? trackerNameFrPt(slug, locale) : undefined;
  return table ?? countryIn(english, locale) ?? localText(english, locale).text;
}

/** The map's categories with their names in the page's language, each still in the family its English name puts it in. */
export function localCategories<C extends { id: string; label: string }>(categories: readonly C[], locale: Locale | undefined): C[] {
  if (!locale || locale === 'en') return [...categories];
  return categories.map((c) => ({ ...c, label: localText(c.label, locale).text, family: categoryFamily(c.id, c.label) }));
}
