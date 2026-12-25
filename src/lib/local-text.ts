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
import { categoryFamily } from './map-style';
import { fallbackTextLang } from './text-lang';
import { trackerNameEs } from './tracker-names-es';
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

/** A figure, a change or a free-text date: always as the English file writes it, whatever the file it is in. */
export function localValue(text: string, locale: Locale | undefined): Said {
  if (!locale || locale === 'en' || !text || isIdentityString(text)) return { text };
  const own = lookup(cachedMemory(locale), text) ?? (locale === 'es' ? figureEs(text) : undefined);
  if (own !== undefined) return { text: own };
  // "+1,299 ha" says the same everywhere; "Blockade reinstated" does not.
  return /[a-z]{3,}/i.test(text) ? asIs(text, locale) : { text };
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
  return (locale === 'es' ? trackerNameEs(slug) : null) ?? countryIn(english, locale) ?? localText(english, locale).text;
}

/** The map's categories with their names in the page's language, each still in the family its English name puts it in. */
export function localCategories<C extends { id: string; label: string }>(categories: readonly C[], locale: Locale | undefined): C[] {
  if (!locale || locale === 'en') return [...categories];
  return categories.map((c) => ({ ...c, label: localText(c.label, locale).text, family: categoryFamily(c.id, c.label) }));
}
