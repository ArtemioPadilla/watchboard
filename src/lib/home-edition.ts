/**
 * home-edition.ts — what the home page shows above the map (plan 1.5), as
 * data: the day's edition in short, or, when there is none yet, the latest of
 * the busiest topics.
 *
 * Pure: the lookups that need the trackers live in home-edition-node.ts.
 */
import type { Locale } from '../i18n/translations';
import { editionHeading, type EditionView, type Piece, type StoryView } from './edition-view';
import { ownNumbers } from './own-numbers';
import type { TopicRow } from './topics-page';

export interface HomeStory {
  href: string;
  title: Piece;
  text?: Piece;
  why?: Piece;
  topic: { name: string; icon?: string; href: string };
  image?: { src: string; credit?: string };
  /** The best source of the story, with its tier. */
  source?: { name: string; url: string; tier: number };
}

export interface HomeLead {
  kind: 'edition' | 'topics';
  /** The day of the edition; the page says it, so an old one is never taken for today's. */
  date?: string;
  lead: HomeStory;
  more: HomeStory[];
  /** Where the rest is read: the edition's page, or the list of topics. */
  allHref: string;
}

/** Topics shown when there is no edition: the lead and four more. */
export const HOME_STORIES = 5;

/** "Tuesday, December 22" / "Mardi 22 décembre", in the language of the page. */
export function homeDay(day: string, locale: Locale): string {
  if (locale === 'en' || locale === 'es') return editionHeading(day, locale);
  const s = new Date(`${day}T12:00:00Z`).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** `/es/gaza-war/`, `/fr/gaza-war/`: the dashboard in the language of the page. */
function dashboardIn(locale: Locale, basePath: string, slug: string): string {
  return `${basePath}${locale === 'en' ? '' : `${locale}/`}${slug}/`;
}

/**
 * The edition in short. It exists in English and Spanish; French and
 * Portuguese readers get each title and why it matters in their language when
 * the edition's session wrote them, else in English, marked as such, and the
 * dashboards in their own language.
 */
export function homeEdition(view: EditionView, locale: Locale, basePath: string, nameOf?: (slug: string) => string | undefined): HomeLead {
  const foreign = locale === 'fr' || locale === 'pt';
  const mark = ({ local, ...p }: Piece): Piece => {
    if (locale !== 'fr' && locale !== 'pt') return p;
    const own = local?.[locale];
    return own ? { text: ownNumbers(own, locale) } : { text: p.text, lang: 'en' };
  };
  const story = (s: StoryView): HomeStory => {
    const topic = foreign ? { ...s.tracker, name: nameOf?.(s.tracker.slug) ?? s.tracker.name, href: `${basePath}${locale}/${s.tracker.href.slice(basePath.length)}` } : s.tracker;
    const [source] = [...s.sources].sort((a, b) => a.tier - b.tier);
    return {
      href: foreign ? topic.href : s.href,
      title: mark(s.title),
      // A paragraph in English between two lines in French helps nobody.
      ...(foreign && s.why?.local?.[locale] ? {} : { text: mark(s.text) }),
      ...(s.why ? { why: mark(s.why) } : {}),
      topic,
      ...(s.image ? { image: s.image } : {}),
      ...(source ? { source } : {}),
    };
  };
  const [lead, ...more] = view.stories.map(story);
  return { kind: 'edition', date: view.date, lead, more, allHref: view.latestHref };
}

/** With no edition: the latest of the busiest open topics, one per field while there are enough. */
export function homeTopics(rows: readonly TopicRow[], locale: Locale, basePath: string, allHref: string): HomeLead | null {
  const open = rows.filter((r) => r.state === 'live' && r.headline).sort((a, b) => b.activity - a.activity || a.slug.localeCompare(b.slug));
  const fields = new Set<string>();
  const first = open.filter((r) => !fields.has(r.domain) && fields.add(r.domain));
  const picked = [...first, ...open.filter((r) => !first.includes(r))].slice(0, HOME_STORIES);
  if (!picked.length) return null;
  const [lead, ...more] = picked.map((r): HomeStory => {
    const href = dashboardIn(locale, basePath, r.slug);
    return { href, title: r.headline!, topic: { name: r.name, ...(r.icon ? { icon: r.icon } : {}), href } };
  });
  return { kind: 'topics', lead, more, allHref };
}
