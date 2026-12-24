/**
 * topic-facts.ts — the few things every topic can be compared by (plan 3.6):
 * deaths and displaced people when it counts them, facts a week, its newest
 * event, how much it holds and since when. "Compare" used to put the first
 * topic's figures beside empty cells, because no two topics share a KPI.
 * Pure: topic-card-node.ts reads the files, ComparePanel.tsx draws the rows.
 */
import { t, tf, formatShortDate, type Locale, type TranslationKey } from '../i18n/translations';

/** A text of the English data, and in Spanish when there is a translation. */
export interface Bilingual { text: string; es?: string }
export interface TopicFigure { value: Bilingual; label: Bilingual; day?: string }

export interface TopicFacts {
  deaths?: TopicFigure;
  displaced?: TopicFigure;
  /** Events a week over the last four weeks. */
  perWeek: number;
  events: number;
  newest?: { title: Bilingual; day: string };
}

interface KpiLike { label: string; value: string; lastUpdated?: string }

const DEATHS = /\b(killed|deaths?|dead|fatalities|killings)\b/i;
/** The dead of one attack, side or trade, and what is not a count of the dead. */
const PARTIAL_DEATHS = /\b(days?|deadline|rate|reduction|scrolls|journalists?|soldiers?|troops|idf|responders|children|workers|peacekeepers|leaders|security forces|foreign|taliban|dissidents|defenders|service members|attack|airstrike|clash|custody|cancer|disease|od|in action|night|strikes|staff|political|nations|targeted)\b/i;
const DISPLACED = /\b(displaced|idps?)\b/i;
const PARTIAL_DISPLACED = /\b(peak|children|fishers|families)\b/i;
/** A figure begins with its number: "4,386", "~8.2 million", "≈ 220,000". */
const COUNT = /^[~≈<>+\s]*\d/;

/** The first figure of a topic that counts what is asked, by the label its page gives it. */
function pick(kpis: readonly KpiLike[], what: RegExp, not: RegExp): KpiLike | undefined {
  return kpis.find((k) => what.test(k.label) && !not.test(k.label) && COUNT.test(k.value));
}

export const deathsOf = (kpis: readonly KpiLike[]): KpiLike | undefined => pick(kpis, DEATHS, PARTIAL_DEATHS);
export const displacedOf = (kpis: readonly KpiLike[]): KpiLike | undefined => pick(kpis, DISPLACED, PARTIAL_DISPLACED);

const WEEKS = 4;
/** Events a week, to one decimal, from the days they happened. */
export function eventsPerWeek(days: readonly string[], now: number): number {
  const since = new Date(now - WEEKS * 7 * 86_400_000).toISOString().slice(0, 10);
  const today = new Date(now).toISOString().slice(0, 10);
  return Math.round((days.filter((d) => d > since && d <= today).length / WEEKS) * 10) / 10;
}

/** Numbers as each page writes them: 1,234.5 in Mexican Spanish. */
const NUMBERS: Record<Locale, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

/** The year a date of ours begins with: "0882-01-01" is 882 and "-2070-01-01" is 2070 BC. */
export function yearOf(date: string, locale: Locale): string {
  const [, bce, year] = /^(-?)0*(\d+)-/.exec(date) ?? ['', '', date.slice(0, 4)];
  return bce ? tf('time.bce', locale, { n: Number(year).toLocaleString(NUMBERS[locale]) }) : year;
}

/** "since 882", "since Mar 1, 2026", "1914–1918". */
export function topicSpan(topic: { startDate: string; endDate?: string }, locale: Locale): string {
  const from = yearOf(topic.startDate, locale);
  if (topic.endDate) {
    const to = yearOf(topic.endDate, locale);
    return from === to ? from : `${from}–${to}`;
  }
  return tf('compare.since', locale, { date: /^20\d\d-/.test(topic.startDate) ? formatShortDate(topic.startDate.slice(0, 10), locale) : from });
}

export interface CompareCell { text: string; lang?: 'en'; note?: { text: string; lang?: 'en' } }
export interface CompareRow { id: 'deaths' | 'displaced' | 'perWeek' | 'newest' | 'size' | 'dates'; label: string; cells: CompareCell[] }
export interface ComparedTopic { startDate: string; endDate?: string; facts: TopicFacts }

/**
 * The rows every compared topic can fill, so there is no empty cell.
 * `shared` is false when none of the topics' own figures is among them.
 */
export function compareRows(topics: readonly ComparedTopic[], locale: Locale): { rows: CompareRow[]; shared: boolean } {
  const say = (b: Bilingual): { text: string; lang?: 'en' } =>
    locale === 'en' ? { text: b.text } : locale === 'es' && b.es ? { text: b.es } : { text: b.text, lang: 'en' };
  const num = new Intl.NumberFormat(NUMBERS[locale]);
  const figure = (f: TopicFigure | undefined): CompareCell | undefined => {
    if (!f) return undefined;
    const value = say(f.value);
    const label = say(f.label);
    return {
      text: value.text,
      ...(value.lang && /[a-z]{3,}/i.test(value.text) ? { lang: value.lang } : {}),
      note: { ...label, text: [label.text, f.day && formatShortDate(f.day, locale)].filter(Boolean).join(' · ') },
    };
  };
  const row = (id: CompareRow['id'], key: TranslationKey, cell: (c: ComparedTopic) => CompareCell | undefined): CompareRow[] => {
    const cells = topics.map(cell);
    return cells.every((c): c is CompareCell => c !== undefined) ? [{ id, label: t(key, locale), cells }] : [];
  };
  const figures = [
    ...row('deaths', 'compare.deaths', (c) => figure(c.facts.deaths)),
    ...row('displaced', 'compare.displaced', (c) => figure(c.facts.displaced)),
  ];
  return {
    shared: figures.length > 0,
    rows: [
      ...figures,
      ...row('perWeek', 'compare.perWeek', (c) => ({ text: num.format(c.facts.perWeek) })),
      ...row('newest', 'compare.newest', (c) => c.facts.newest && { ...say(c.facts.newest.title), note: { text: formatShortDate(c.facts.newest.day, locale) } }),
      ...row('size', 'compare.size', (c) => ({ text: tf('sidebar.eventsMany', locale, { n: num.format(c.facts.events) }) })),
      ...row('dates', 'compare.dates', (c) => ({ text: topicSpan(c, locale) })),
    ],
  };
}
