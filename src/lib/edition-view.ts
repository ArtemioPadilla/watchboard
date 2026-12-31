/**
 * edition-view.ts — what `/today/` and `/es/hoy/` show (plan 1.3), as data.
 *
 * Pure: the page passes in the edition, the editions around it and how to look
 * up a tracker and an event. Every address, date and label of the page comes
 * from here, so the .astro file only lays it out.
 */
import type { Edition } from './edition';
import { splitSentences } from './digest-text';
import { eventPermalink, spanishBase } from './event-slug';
import { toLocalePath } from './localized-paths';

export type EditionLocale = 'en' | 'es';

export interface TrackerInfo { name: string; icon?: string }
/** An event as the site has it now: the day of its page, whether there is one in Spanish too and, when it has one large enough, its picture. */
export interface EventInfo { day: string; es?: true; /** When its first source came out (published-at.ts). */ published?: string; /** Outlets that told it, as its page counts them (event-view.ts `carriedBy`). */ outlets?: number; image?: { src: string; credit?: string } }

export interface EditionDeps {
  basePath: string;
  /** Every edition, newest first (the one shown included). */
  editions: readonly Pick<Edition, 'date'>[];
  tracker: (slug: string) => TrackerInfo | null;
  event: (tracker: string, id: string) => EventInfo | null;
  storyline?: (tracker: string, id: string) => StoryView['storyline'];
}

export interface Piece { text: string; lang?: 'en'; /** What the French and Portuguese home pages say instead (home-edition.ts). */ local?: { fr?: string; pt?: string } }

export interface StoryView {
  n: number;
  /** Where the headline goes: the event's page in the page's language, or the tracker's dashboard when it has none. */
  href: string;
  title: Piece;
  text: Piece;
  why?: Piece;
  tracker: { slug: string; name: string; icon?: string; href: string };
  day: string;
  image?: { src: string; credit?: string };
  sources: { name: string; url: string; tier: number }[];
  outlets: string;
  published?: string;
  /** The event's page in English, when the headline of a Spanish edition cannot go to one in Spanish. */
  eventHref?: string;
  /** The storyline its event is a step of (plan 5.2). */
  storyline?: { title: string; href: string; steps: number };
  alsoIn: { name: string; href: string }[];
}

export interface EditionView {
  date: string;
  /** "Tuesday, December 22" / "Martes 22 de diciembre". */
  heading: string;
  year: string;
  lede: string;
  stories: StoryView[];
  next: { day: string; label: string; text: Piece; /** In English, to know it from the topics' own dates. */ english: string; href: string; topic: { slug: string; name: string; href: string } }[];
  previous?: { date: string; label: string; href: string };
  newer?: { date: string; label: string; href: string };
  archiveHref: string;
  latestHref: string;
}

const WORDS_PER_MINUTE = 220;
const COUNT = { en: ['zero', 'one', 'two', 'three', 'four', 'five'], es: ['cero', 'una', 'dos', 'tres', 'cuatro', 'cinco'] } as const;
const word = (n: number, locale: EditionLocale): string => COUNT[locale][n] ?? String(n);
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** `/today/2026-12-22/` or `/es/hoy/2026-12-22/`; without a date, the page of the latest edition. */
export function editionPath(locale: EditionLocale, basePath: string, date?: string): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const path = toLocalePath(date ? `/today/${date}/` : '/today/', locale);
  return `${base}${locale === 'es' ? 'es/' : ''}${path.slice(1)}`;
}

export function editionArchivePath(locale: EditionLocale, basePath: string): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${locale === 'es' ? 'es/' : ''}${toLocalePath('/today/archive/', locale).slice(1)}`;
}

/** The share card, one per edition and language. */
export function editionCardPath(locale: EditionLocale, basePath: string, date: string): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}og/${locale === 'es' ? 'hoy' : 'today'}/${date}.png`;
}

function parts(day: string, locale: EditionLocale, opts: Intl.DateTimeFormatOptions): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : 'en-US', { ...opts, timeZone: 'UTC' });
}

/** "Tuesday, December 22" / "Martes 22 de diciembre". */
export function editionHeading(day: string, locale: EditionLocale): string {
  const s = parts(day, locale, { weekday: 'long', day: 'numeric', month: 'long' });
  return capital(locale === 'es' ? s.replace(',', '') : s);
}

/** "Thu, Dec 24" / "jue 24 dic", for the dates ahead. */
export function shortDay(day: string, locale: EditionLocale): string {
  const s = parts(day, locale, { weekday: 'short', day: 'numeric', month: 'short' });
  return locale === 'es' ? s.replace(/[.,]/g, '').replace(' de ', ' ') : s;
}

/** Whole minutes of reading, at least one. */
export function readingMinutes(texts: readonly string[]): number {
  return Math.max(1, Math.round(texts.join(' ').split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));
}

const localOf = ({ fr, pt }: { fr?: string; pt?: string }): Pick<Piece, 'local'> => (fr || pt ? { local: { ...(fr ? { fr } : {}), ...(pt ? { pt } : {}) } } : {});

function piece(b: { en: string; es?: string; fr?: string; pt?: string }, locale: EditionLocale): Piece {
  if (locale === 'en') return { text: b.en, ...localOf(b) };
  return b.es ? { text: b.es } : { text: b.en, lang: 'en' };
}

export function editionView(e: Edition, locale: EditionLocale, deps: EditionDeps): EditionView {
  const es = locale === 'es';
  const base = deps.basePath.endsWith('/') ? deps.basePath : `${deps.basePath}/`;
  const dashboard = (slug: string): string => `${base}${es ? 'es/' : ''}${slug}/`;
  const name = (slug: string): string => deps.tracker(slug)?.name ?? slug;
  // An event merged or withdrawn since then has no page: the link goes to its tracker.
  const englishHref = (tracker: string, id: string): string | null => {
    const day = deps.event(tracker, id)?.day;
    return day ? eventPermalink(tracker, day, id, base) : null;
  };
  /** The event's page in this edition's language, or null. */
  const eventHref = (tracker: string, id: string): string | null => {
    if (!es) return englishHref(tracker, id);
    const ev = deps.event(tracker, id);
    return ev?.es ? eventPermalink(tracker, ev.day, id, spanishBase(base)) : null;
  };

  const stories = e.stories.map((s, i): StoryView => {
    const info = deps.tracker(s.tracker);
    const page = eventHref(s.tracker, s.eventId);
    const storyline = [s, ...(s.alsoIn ?? [])].map((x) => deps.storyline?.(x.tracker, x.eventId)).find(Boolean);
    const image = [s, ...(s.alsoIn ?? [])].map((x) => deps.event(x.tracker, x.eventId)?.image).find(Boolean);
    // Half a story in Spanish is not a Spanish story: title and text change language together.
    const own = es && !(s.title.es && s.text.es) ? 'en' : locale;
    const live = deps.event(s.tracker, s.eventId)?.outlets;
    // The count of the morning and the one of the event's page were two; its own sources are never more than it says.
    const outlets = live ? Math.max(live, s.sources.length) : s.outlets;
    const lang = es && own === 'en' ? { lang: 'en' as const } : {};
    return {
      n: i + 1,
      href: page ?? dashboard(s.tracker),
      title: { text: own === 'es' ? s.title.es! : s.title.en, ...lang, ...(es ? {} : localOf(s.title)) },
      text: { text: own === 'es' ? s.text.es! : s.text.en, ...lang },
      // A Spanish edition goes without the box rather than with an English one.
      ...(s.why && !(es && own === 'es' && !s.why.es) ? { why: piece(s.why, locale) } : {}),
      tracker: { slug: s.tracker, name: info?.name ?? s.tracker, ...(info?.icon ? { icon: info.icon } : {}), href: dashboard(s.tracker) },
      day: s.day,
      ...(image ? { image } : {}),
      sources: s.sources,
      outlets: es ? `${outlets} medios la publicaron` : `${outlets} outlets carried it`,
      ...(deps.event(s.tracker, s.eventId)?.published ? { published: deps.event(s.tracker, s.eventId)!.published } : {}),
      ...(es && !page && englishHref(s.tracker, s.eventId) ? { eventHref: englishHref(s.tracker, s.eventId)! } : {}),
      ...(storyline ? { storyline } : {}),
      alsoIn: (s.alsoIn ?? []).slice(0, 2).map((a) => ({ name: name(a.tracker), href: eventHref(a.tracker, a.eventId) ?? dashboard(a.tracker) })),
    };
  });

  const minutes = readingMinutes([...stories.flatMap((s) => [s.title.text, s.text.text, s.why?.text ?? '']), ...e.next.map((n) => piece(n.text, locale).text)]);
  const count = capital(word(stories.length, locale));
  const lede = es
    ? `${count} historias, ${minutes === 1 ? 'un minuto' : `${word(minutes, 'es')} minutos`}. Elegidas entre ${e.considered} hechos de los últimos tres días.`
    : `${count} stories, ${minutes === 1 ? 'one minute' : `${word(minutes, 'en')} minutes`}. Chosen from ${e.considered} events of the last three days.`;

  const dates = deps.editions.map((x) => x.date);
  const at = dates.indexOf(e.date);
  const link = (date: string | undefined, before: boolean): EditionView['previous'] => {
    if (!date) return undefined;
    // Never "yesterday's": the page is read days later, and yesterday is another day.
    const which = es ? (before ? 'La edición anterior' : 'La edición siguiente') : before ? 'Previous edition' : 'Next edition';
    return { date, label: `${which}, ${parts(date, locale, { day: 'numeric', month: 'long' })}`, href: editionPath(locale, base, date) };
  };
  const previous = link(at >= 0 ? dates[at + 1] : dates.find((d) => d < e.date), true);
  const newer = link(at > 0 ? dates[at - 1] : undefined, false);

  return {
    date: e.date,
    heading: editionHeading(e.date, locale),
    year: e.date.slice(0, 4),
    lede,
    stories,
    next: e.next.map((n) => ({ day: n.day, label: shortDay(n.day, locale), text: piece(n.text, locale), english: n.text.en, href: eventHref(n.tracker, n.eventId) ?? dashboard(n.tracker), topic: { slug: n.tracker, name: name(n.tracker), href: dashboard(n.tracker) } })),
    ...(previous ? { previous } : {}),
    ...(newer ? { newer } : {}),
    archiveHref: editionArchivePath(locale, base),
    latestHref: editionPath(locale, base),
  };
}

/** The page as a list of its stories. No NewsArticle: the reporting is of the outlets it cites. */
export function editionJsonLd(v: EditionView, locale: EditionLocale, siteUrl: string, basePath: string): Record<string, unknown> {
  const site = siteUrl.replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: editionTitle(v.date, locale),
    url: `${site}${editionPath(locale, basePath, v.date)}`,
    inLanguage: locale,
    datePublished: v.date,
    isPartOf: { '@type': 'WebSite', name: 'Watchboard', url: `${site}/` },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: v.stories.length,
      itemListElement: v.stories.map((s) => ({ '@type': 'ListItem', position: s.n, name: s.title.text, url: `${site}${s.href}` })),
    },
  };
}

/** The archive: editions by month, newest first, each with its first headline. */
export function archiveMonths(editions: readonly Edition[], locale: EditionLocale): { label: string; editions: { date: string; lead: Piece }[] }[] {
  const out = new Map<string, { label: string; editions: { date: string; lead: Piece }[] }>();
  for (const e of [...editions].sort((a, b) => b.date.localeCompare(a.date))) {
    const month = e.date.slice(0, 7);
    if (!out.has(month)) out.set(month, { label: capital(parts(e.date, locale, { month: 'long', year: 'numeric' })), editions: [] });
    out.get(month)!.editions.push({ date: e.date, lead: piece(e.stories[0].title, locale) });
  }
  return [...out.values()];
}

/** "Edición del martes 22 de diciembre de 2026": what an edition is called wherever it is not today's. */
export function editionTitle(day: string, locale: EditionLocale): string {
  const heading = editionHeading(day, locale);
  return locale === 'es' ? `Edición del ${heading.charAt(0).toLowerCase()}${heading.slice(1)} de ${day.slice(0, 4)}` : `Edition of ${heading}, ${day.slice(0, 4)}`;
}

/** Title and description of the page, for search and for a shared link. `latest`: /today/, which is always the last one. */
export function editionMeta(e: Edition, locale: EditionLocale, latest = false): { title: string; description: string } {
  const titles = e.stories.map((s) => piece(s.title, locale));
  const heading = editionHeading(e.date, locale);
  // A Spanish page whose lead is still English describes itself with the first
  // headline that is in Spanish, so the description is not half in each language.
  const own = locale === 'es' ? titles.find((p) => !p.lang) ?? titles[0] : titles[0];
  const [first] = splitSentences(own.text);
  const more = titles.length - 1;
  return locale === 'es'
    ? { title: latest ? `Hoy: ${heading} de ${e.date.slice(0, 4)}` : editionTitle(e.date, locale), description: `${first.replace(/\.$/, '')}, y ${COUNT.es[more]} historias más, con sus fuentes.` }
    : { title: latest ? `Today: ${heading}, ${e.date.slice(0, 4)}` : editionTitle(e.date, locale), description: `${first.replace(/\.$/, '')}, and ${COUNT.en[more]} more stories, with their sources.` };
}
