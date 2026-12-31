/**
 * embed-card.ts — what the /embed/{slug}/ card says, in the four languages at
 * once: the page is one static file and `?lang=` is read in the browser.
 *
 * Until 2026-12-24 only the card's own words were translated, so a card asked
 * for in Spanish named its topic and its three figures in English, and said
 * "Up to date" over figures without a date (99 of the 187 on live topics had
 * gone more than 14 days without a check). The texts come from the same place
 * as the topic's page (local-text.ts) and the date is the figure's own.
 *
 * Build only (local-text.ts reads the translation memory from disk).
 */
import { t, type Locale } from '../i18n/translations';
import { EMBED_LANGS, type EmbedLang } from './embed';
import { localText, localValue, type Said } from './local-text';
import { kpiChipValue } from './kpi-chip';
import type { KpiItem } from './schemas';
import { trackerNameEs } from './tracker-names-es';

/** Figures on the card: the first ones of the topic's page. */
export const EMBED_FIGURES = 3;

/**
 * A text and the attributes the card's script reads: `data-es="…"` where the
 * text exists in Spanish, nothing where it does not (the script then marks the
 * element `lang="en"`). A text that is the same everywhere carries none.
 */
export interface EmbedText { text: string; attrs: Record<string, string> }

export interface EmbedCardTexts {
  /** "since Oct 27, 2023": beside the count of days. */
  since: EmbedText;
  name: EmbedText;
  /** `url`: the page the figure comes from; without one the card says so. */
  figures: Array<{ value: EmbedText; label: EmbedText; url?: string; /** Its sources disagree. */ contested: boolean }>;
  /** "Source not linked", on the figures without a page. */
  noLink: EmbedText;
  /** "Figures checked: Nov 12 – Dec 23, 2026"; absent when no figure has a date of its own. */
  checked?: EmbedText;
  /** The oldest of those days (YYYY-MM-DD…): what the freshness badge measures. */
  oldest?: string;
}

/**
 * The figure without its note ("13,759 confirmed in DRC (…", "23 (Pentagon
 * tally, per Oct 30 reports)"): the card has no room for it and cut both the
 * number and its name. The page has the note.
 */
const FIGURE_MAX = 26;
const bare = (s: Said): Said => ({ ...s, text: kpiChipValue(s.text, FIGURE_MAX) });

const OTHERS = EMBED_LANGS.filter((l) => l !== 'en');

function inEvery(english: string, say: (locale: Locale) => Said): EmbedText {
  const said = OTHERS.map((l) => [l, say(l)] as const);
  if (said.every(([, s]) => s.text === english && !s.lang)) return { text: english, attrs: {} };
  return {
    text: english,
    attrs: { 'data-i18n': '', ...Object.fromEntries(said.filter(([, s]) => !s.lang).map(([l, s]) => [`data-${l}`, s.text])) },
  };
}

const CHECKED: Record<EmbedLang, (dates: string) => string> = {
  en: (d) => `Figures checked: ${d}`,
  es: (d) => `Cifras revisadas: ${d}`,
  fr: (d) => `Chiffres vérifiés : ${d}`,
  // Shorter: with "Números" it broke in two lines on a 300 px card.
  pt: (d) => `Verificado: ${d}`,
};
const DATES: Record<EmbedLang, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

/** Days of the figures that can go out of date: a day counter is computed on every build, and the figure of a closed period is not checked again. */
const checkedDays = (kpis: readonly KpiItem[]): number[] =>
  kpis.filter((k) => !k.dayCounter && !k.static).map((k) => Date.parse(k.lastUpdated ?? '')).filter((t) => !Number.isNaN(t));

/** The days the figures were last checked, first to last: one date when it is the same day. */
function checkedText(days: readonly number[]): EmbedText | undefined {
  if (days.length === 0) return undefined;
  const say = (l: EmbedLang) => CHECKED[l](
    new Intl.DateTimeFormat(DATES[l], { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).formatRange(Math.min(...days), Math.max(...days)),
  );
  return inEvery(say('en'), (l) => ({ text: say(l) }));
}

const SINCE: Record<EmbedLang, (day: string) => string> = { en: (d) => `since ${d}`, es: (d) => `desde el ${d}`, fr: (d) => `depuis le ${d}`, pt: (d) => `desde ${d}` };

/** `start`: the day the topic counts from. "Day 1161" of Gaza was of the ground invasion, and nothing said so. */
export function embedCardTexts(topic: { slug: string; shortName: string }, kpis: readonly KpiItem[], start = ''): EmbedCardTexts {
  const top = kpis.slice(0, EMBED_FIGURES);
  const days = checkedDays(top);
  const checked = checkedText(days);
  const from = Date.parse(start);
  const since = (l: EmbedLang) => (Number.isNaN(from) ? '' : SINCE[l](new Intl.DateTimeFormat(DATES[l], { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(from)));
  return {
    since: inEvery(since('en'), (l) => ({ text: since(l) })),
    // The table of Spanish names answers for "CDMX" too, which is no English name left as it was.
    name: inEvery(topic.shortName, (l) => {
      const es = l === 'es' ? trackerNameEs(topic.slug) : null;
      return es ? { text: es } : localText(topic.shortName, l);
    }),
    figures: top.map((k) => ({
      value: inEvery(kpiChipValue(String(k.value), FIGURE_MAX), (l) => bare(localValue(String(k.value), l))),
      label: inEvery(k.label, (l) => localText(k.label, l)),
      contested: k.contested === true,
      ...(k.sourceUrl ? { url: k.sourceUrl } : {}),
    })),
    noLink: inEvery(t('sources.noLink', 'en'), (l) => ({ text: t('sources.noLink', l) })),
    ...(checked ? { checked, oldest: new Date(Math.min(...days)).toISOString() } : {}),
  };
}
