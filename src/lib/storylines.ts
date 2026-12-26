/**
 * storylines.ts — what `/storylines/` and `/es/hilos/` show (plan 5.2), as
 * data: a story several topics share, told once and in order.
 *
 * Which events make a story is ontology/threads.ts's business; the joining
 * with the trackers is storylines-node.ts's. Pure: every address, date and
 * label of the pages comes from here.
 */
import { splitSentences } from './digest-text';
import type { EventLink } from './event-link';
import { clipAtWord } from './event-page';
import { toLocalePath } from './localized-paths';

export type StorylineLocale = 'en' | 'es';
export const storylineLocale = (locale: string): StorylineLocale => (locale === 'es' ? 'es' : 'en');

/** An event of a story, as the site has it now. */
export interface StorylineEvent {
  tracker: string;
  id: string;
  /** The day of its page. */
  date: string;
  title: string;
  detail: string;
  /** Who published it, best source first. */
  outlets: { name: string; tier: number }[];
  unverified?: boolean;
  happening?: string;
}

export interface Storyline {
  id: string;
  /** Earlier addresses that lead to it. */
  aliases?: string[];
  title: { en: string; es: string };
  intro: { en: string; es: string };
  trackers: string[];
  start: string;
  end: string;
  /** Something was added to it in the last two weeks. */
  open: boolean;
  /** Its facts in order; the events of one tell the same. */
  steps: StorylineEvent[][];
}

export interface Piece { text: string; lang?: 'en' }
export interface StepView extends EventLink {
  n: number;
  day: string;
  when: string;
  title: Piece;
  /** What happened, in a sentence or two. Absent when the page's language does not have it. */
  text?: string;
  topic: { name: string; href: string };
  outlets: string;
  unverified?: boolean;
  /** The same fact as other topics tell it. */
  also: (EventLink & { name: string })[];
}
export interface StorylineRow { id: string; href: string; title: string; intro: string; open: boolean; steps: number; when: string; end: string; topics: string[] }
export interface StorylineView extends StorylineRow {
  topics: string[];
  topicLinks: { name: string; icon?: string; href: string }[];
  stepList: StepView[];
  indexHref: string;
}

export interface StorylineDeps {
  basePath: string;
  topic: (slug: string) => { name: string; icon?: string };
  link: (e: StorylineEvent) => EventLink;
  /** The text in the page's language, or undefined when nobody translated it. */
  translate: (english: string) => string | undefined;
}

export const STORYLINE_TEXT = {
  en: {
    name: 'Storylines', one: 'Storyline', heading: 'Storylines',
    lede: 'A story that crosses several topics, told once and in order.', what: 'Each step links the event, with its sources.',
    open: 'Still moving', past: 'Earlier storylines', none: 'Nothing is moving right now.',
    when: (n: number, day: string) => `${n} steps, last on ${day}`, span: (n: number, from: string, to: string) => `${n} steps, from ${from} to ${to}`, topics: 'Topics', also: 'Also told in', unverified: 'Unverified', toLast: 'Go to the latest step', order: 'Order', oldest: 'Oldest first', newest: 'Newest first',
    more: 'Other storylines', all: 'Every storyline',
    at: (n: number, of: number) => `Step ${n} of ${of} in a storyline:`, inTopic: 'Stories this topic shares with others, told in order.',
    title: (t: string) => `${t}: the story in order`,
  },
  es: {
    name: 'Hilos', one: 'Hilo', heading: 'Hilos',
    lede: 'Una historia que cruza varios temas, contada una sola vez y en orden.', what: 'Cada paso enlaza el hecho, con sus fuentes.',
    open: 'Siguen avanzando', past: 'Hilos anteriores', none: 'Ninguno avanza en este momento.',
    when: (n: number, day: string) => `${n} pasos; el último, el ${day}`, span: (n: number, from: string, to: string) => `${n} pasos, del ${from} al ${to}`, topics: 'Temas', also: 'También en', unverified: 'Sin verificar', toLast: 'Ir al paso más reciente', order: 'Orden', oldest: 'Lo más antiguo primero', newest: 'Lo más nuevo primero',
    more: 'Otros hilos', all: 'Todos los hilos',
    at: (n: number, of: number) => `Paso ${n} de ${of} de un hilo:`, inTopic: 'Historias que este tema comparte con otros, contadas en orden.',
    title: (t: string) => `${t}: la historia en orden`,
  },
} as const;

const withSlash = (basePath: string): string => (basePath.endsWith('/') ? basePath : `${basePath}/`);

/** `/storylines/reko-diq-mine-attack/` or `/es/hilos/…`; without an id, the list. */
export function storylinePath(locale: StorylineLocale, basePath: string, id?: string): string {
  return `${withSlash(basePath)}${locale === 'es' ? 'es/' : ''}${toLocalePath(id ? `/storylines/${id}/` : '/storylines/', locale).slice(1)}`;
}

/** The share card, one per story and language. */
export const storylineCardPath = (locale: StorylineLocale, basePath: string, id: string): string =>
  `${withSlash(basePath)}og/${locale === 'es' ? 'hilos' : 'storylines'}/${id}.png`;

const tag = (locale: StorylineLocale): string => (locale === 'es' ? 'es-MX' : 'en-US');
/** "December 4" / "4 de diciembre", with the year when it is not `year`. */
export function dayName(day: string, locale: StorylineLocale, year?: string): string {
  const own = year === day.slice(0, 4) ? {} : { year: 'numeric' as const };
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(tag(locale), { day: 'numeric', month: 'long', ...own, timeZone: 'UTC' });
}

/** Length of what a step says: the headline carries the rest. */
const STEP_TEXT_MAX = 260;

/** The first whole sentences of an event's text; a first one longer than that is cut at a word. */
export function stepText(detail: string): string {
  const out: string[] = [];
  for (const s of splitSentences(detail)) {
    if (out.length && out.join(' ').length + s.length + 1 > STEP_TEXT_MAX) break;
    out.push(s);
  }
  return clipAtWord(out.join(' '), STEP_TEXT_MAX * 1.3);
}

/** The event that speaks for a step: one the page's language has, then the best source, then the fuller text. */
function lead(step: readonly StorylineEvent[], locale: StorylineLocale, deps: StorylineDeps): StorylineEvent {
  const has = (e: StorylineEvent): number => (locale === 'en' ? 0 : (deps.link(e).hreflang ? 2 : 0) + (deps.translate(e.title) ? 0 : 1));
  const best = (e: StorylineEvent): number => e.outlets[0]?.tier ?? 5;
  return [...step].sort((a, b) => has(a) - has(b) || Number(!!a.unverified) - Number(!!b.unverified) || best(a) - best(b) || b.detail.length - a.detail.length)[0];
}

/** "3 steps, last on December 22" while it moves; when it stopped, from when to when. */
export function storylineWhen(s: Storyline, locale: StorylineLocale, today?: string): string {
  const w = STORYLINE_TEXT[locale];
  const year = today?.slice(0, 4);
  if (s.open) return w.when(s.steps.length, dayName(s.end, locale, year));
  const sameYear = s.start.slice(0, 4) === s.end.slice(0, 4);
  return w.span(s.steps.length, dayName(s.start, locale, sameYear ? s.start.slice(0, 4) : year), dayName(s.end, locale, year));
}

export function storylineRow(s: Storyline, locale: StorylineLocale, deps: StorylineDeps, today: string): StorylineRow {
  return {
    id: s.id, href: storylinePath(locale, deps.basePath, s.id), title: s.title[locale], intro: s.intro[locale], open: s.open,
    steps: s.steps.length, when: storylineWhen(s, locale, today), end: s.end,
    topics: s.trackers.map((t) => deps.topic(t).name),
  };
}

export function storylineView(s: Storyline, locale: StorylineLocale, deps: StorylineDeps, today: string): StorylineView {
  const base = withSlash(deps.basePath);
  const home = (slug: string): string => `${base}${locale === 'es' ? 'es/' : ''}${slug}/`;
  const year = s.start.slice(0, 4) === s.end.slice(0, 4) ? s.end.slice(0, 4) : undefined;
  return {
    ...storylineRow(s, locale, deps, today),
    topicLinks: s.trackers.map((t) => ({ ...deps.topic(t), href: home(t) })),
    stepList: s.steps.map((step, i): StepView => {
      const e = lead(step, locale, deps);
      const own = locale === 'en' ? e.title : deps.translate(e.title);
      const text = locale === 'en' ? e.detail : deps.translate(e.detail);
      const seen = new Set([e.tracker]);
      // Two topics may file one fact a day apart. The step stands where its
      // first event puts it, so it shows that day, whichever event speaks.
      const day = step.reduce((d, x) => (x.date < d ? x.date : d), e.date);
      return {
        n: i + 1, day, when: dayName(day, locale, year), ...deps.link(e),
        title: own ? { text: own } : { text: e.title, lang: 'en' },
        ...(text ? { text: stepText(text) } : {}),
        topic: { name: deps.topic(e.tracker).name, href: home(e.tracker) },
        outlets: e.outlets.slice(0, 3).map((o) => o.name).join(', '),
        ...(e.unverified ? { unverified: true } : {}),
        also: step.filter((x) => !seen.has(x.tracker) && seen.add(x.tracker)).map((x) => ({ name: deps.topic(x.tracker).name, ...deps.link(x) })),
      };
    }),
    indexHref: storylinePath(locale, base),
  };
}

/** Three other stories: the ones that share most topics with this one, then the latest. */
export function otherStorylines(s: Storyline, all: readonly Storyline[], max = 3): Storyline[] {
  const shared = (o: Storyline): number => o.trackers.filter((t) => s.trackers.includes(t)).length;
  return all.filter((o) => o.id !== s.id && shared(o) > 0).sort((a, b) => shared(b) - shared(a) || b.end.localeCompare(a.end)).slice(0, max);
}

/** Title and description of the page, for search and for a shared link. */
export const storylineMeta = (s: Storyline, locale: StorylineLocale): { title: string; description: string } =>
  ({ title: STORYLINE_TEXT[locale].title(s.title[locale]), description: s.intro[locale] });

/** The page as a list of its steps. No NewsArticle: the reporting is of the outlets it cites. */
export function storylineJsonLd(v: StorylineView, locale: StorylineLocale, siteUrl: string): Record<string, unknown> {
  const site = siteUrl.replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: v.title,
    description: v.intro,
    url: `${site}${v.href}`,
    inLanguage: locale,
    dateModified: v.end,
    isPartOf: { '@type': 'WebSite', name: 'Watchboard', url: `${site}/` },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: v.stepList.length,
      itemListElement: v.stepList.map((x) => ({ '@type': 'ListItem', position: x.n, name: x.title.text, url: `${site}${x.href}` })),
    },
  };
}
