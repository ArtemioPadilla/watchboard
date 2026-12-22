/**
 * `lang` for one text block served from the English data file on a localized
 * page.
 *
 * #685 marked whole English sections `lang="en"` (`.pol-grid`,
 * `.claims-list`), but those files quote people in their own words: 85
 * Spanish quotes in 9 of 60 /es/ dashboards (cdmx, pena-nieto, mexico,
 * colombia…) were then declared English and read with English phonetics
 * (audit round 3, SEO #11a). The mark is now per text: a block that reads as
 * Spanish gets Spanish (nothing on a Spanish page, `es` elsewhere), the rest
 * `en`. Same test as the Spanish channels' `looksSpanish`
 * (scripts/lib/spanish-channels.ts); the test file checks they agree.
 */
import type { Locale } from '../i18n/translations';
import { FALLBACK_LANG } from './fallback-lang';

const ES_WORDS = /\b(el|la|los|las|del|de|que|por|para|con|una|un|tras|según|sobre|ante|entre|sus|más|año|años|también|en|se|al|es|fue|han|ha)\b/gi;
const EN_WORDS = /\b(the|of|and|to|is|for|on|with|after|as|by|from|at|says|said|over|into|its|was|were|has|have|in)\b/gi;

/** Spanish function words clearly ahead of English ones. */
export function readsAsSpanish(text: string): boolean {
  const es = (text.match(ES_WORDS) ?? []).length + (/[áéíóúñ¿¡]/i.test(text) ? 1 : 0);
  const en = (text.match(EN_WORDS) ?? []).length;
  return es >= 3 && es > en * 2;
}

/**
 * The `lang` attribute for `text` on a `pageLocale` page, when the text came
 * from the English file (`english`): undefined when it is in the page's
 * language (or nothing was English), `es` for a Spanish quote on a non-Spanish
 * page, `en` otherwise.
 */
export function fallbackTextLang(text: string | undefined, pageLocale: Locale | undefined, english: boolean | undefined): string | undefined {
  if (!pageLocale || pageLocale === 'en' || !english || !text) return undefined;
  if (readsAsSpanish(text)) return pageLocale === 'es' ? undefined : 'es';
  return FALLBACK_LANG;
}

const ES_NAME = /[áéíóúñ]|\b(de|del|la|las|los|el|en|y|con|por)\b/i;

/**
 * `lang` for a short name whose origin is not known where it is drawn: a map
 * point is translated only while the memory holds its label (data.ts), and the
 * payload does not say which are. A name is Spanish if it has a Spanish accent
 * or small word, English otherwise; a place that is the same in both
 * ("Kharkiv") loses nothing by being called English.
 */
export function nameLang(text: string, pageLocale: Locale): string | undefined {
  if (pageLocale === 'en' || (pageLocale === 'es' && ES_NAME.test(text))) return undefined;
  return FALLBACK_LANG;
}
