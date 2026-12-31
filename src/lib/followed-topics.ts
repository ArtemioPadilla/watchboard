/**
 * followed-topics.ts — the list "What you follow" on the home page and in the
 * day's edition, and whole on /topics/: which topics, in which order and how many stories are new to
 * this reader. Pure; follow-client.ts draws it from /api/topics-now.json.
 */
import { areaFollowed, areasOf } from './areas';
import { eventPermalink, spanishBase } from './event-slug';
import { isName } from './follows';
import type { SeenStore } from './last-visit';

/** One topic in /api/topics-now.json. */
export interface TopicNow {
  slug: string;
  name: string;
  nameEs?: string;
  nameFr?: string;
  namePt?: string;
  icon?: string;
  /** Its field, its region and whether its story goes on: what following an area needs (areas.ts). */
  domain?: string;
  region?: string;
  open?: true;
  /** What `day` is the day of: its newest event, or its opening text when it has none. */
  headline?: string;
  headlineEs?: string;
  headlineFr?: string;
  headlinePt?: string;
  /** The event the headline tells, and whether its page exists in Spanish. */
  event?: string;
  esPage?: true;
  /** YYYY-MM-DD of its newest event, or of its last update. */
  day: string;
  /** A country's topic: the newest event another topic tells of that country. */
  also?: Pick<TopicNow, 'slug' | 'name' | 'nameEs' | 'nameFr' | 'namePt' | 'headlineEs' | 'headlineFr' | 'headlinePt' | 'event' | 'esPage' | 'day'> & { headline: string };
  /** Its newest events, the same ones its page lists first. */
  ids: string[];
}

/** Events of each topic in the file: enough to count, small enough for one request. */
export const NOW_IDS = 8;
/** Rows on the home page and in the edition; the page of topics has them all. */
export const MAX_FOLLOWED_ROWS = 5;

export interface FollowedRow {
  slug: string;
  href: string;
  /** The page of the story the headline tells, where there is one in the page's language. */
  story?: string;
  icon?: string;
  name: { text: string; lang?: 'en' };
  headline?: { text: string; lang?: 'en' };
  day: string;
  /** What another topic tells of this country, when it is at least as new and has no row of its own. */
  also?: { href: string; name: { text: string; lang?: 'en' }; headline: { text: string; lang?: 'en' }; day: string };
  /** Stories the reader has not seen; absent when they never opened the topic. */
  fresh?: number;
  /** As many as the file carries: there may be more. */
  more: boolean;
}

export function followedRows(topics: readonly TopicNow[], follows: readonly string[], seen: SeenStore, o: { locale: string; basePath: string }): FollowedRow[] {
  const bySlug = new Map(topics.map((t) => [t.slug, t]));
  const english = o.locale === 'en' ? {} : { lang: 'en' as const };
  const own = ({ es: 'Es', fr: 'Fr', pt: 'Pt' } as Record<string, 'Es' | 'Fr' | 'Pt' | undefined>)[o.locale];
  type Named = Pick<TopicNow, 'nameEs' | 'nameFr' | 'namePt' | 'headlineEs' | 'headlineFr' | 'headlinePt'> & { name: string; headline?: string };
  const text = (t: Named, what: 'name' | 'headline') => {
    const said = own && t[`${what}${own}`];
    return said ? { text: said } : t[what] ? { text: t[what], ...english } : undefined;
  };
  // The page of a name exists in English and Spanish.
  const page = (slug: string) => isName(slug) ? `${o.basePath}${o.locale === 'es' ? 'es/' : ''}entity/${slug}/` : `${o.basePath}${o.locale === 'en' ? '' : `${o.locale}/`}${slug}/`;
  const story = (t: Pick<TopicNow, 'slug' | 'event' | 'esPage' | 'day'>): string | undefined => {
    if (!t.event || (o.locale !== 'en' && !(o.locale === 'es' && t.esPage))) return undefined;
    return eventPermalink(t.slug, t.day, t.event, o.locale === 'es' ? spanishBase(o.basePath) : o.basePath);
  };
  const newest = (r: FollowedRow) => r.also?.day ?? r.day;
  const rows = follows.flatMap((slug): FollowedRow[] => {
    const t = bySlug.get(slug);
    if (!t) return [];
    const known = seen[slug] && new Set(seen[slug].seen);
    const fresh = known ? t.ids.filter((id) => !known.has(id)).length : undefined;
    return [{
      slug,
      href: page(slug),
      ...(story(t) ? { story: story(t) } : {}),
      ...(t.icon ? { icon: t.icon } : {}),
      name: text(t, 'name') ?? { text: slug },
      ...(t.headline ? { headline: text(t, 'headline') } : {}),
      day: t.day,
      ...(t.also && t.also.day >= t.day && !follows.includes(t.also.slug) ? { also: { href: story(t.also) ?? page(t.also.slug), name: text(t.also, 'name')!, headline: text(t.also, 'headline')!, day: t.also.day } } : {}),
      ...(fresh === undefined ? {} : { fresh }),
      more: fresh === t.ids.length && fresh >= NOW_IDS,
    }];
  }).sort((a, b) => Math.sign(b.fresh ?? 0) - Math.sign(a.fresh ?? 0) || newest(b).localeCompare(newest(a)));
  return inTurns(rows, topics, follows);
}

/**
 * A field followed whole brings twenty topics and the home page has room for
 * five: with "Science" and "South America" chosen, batteries and chips took
 * them all. What was followed one by one goes first; then each field in turn.
 */
function inTurns(rows: readonly FollowedRow[], topics: readonly TopicNow[], follows: readonly string[]): FollowedRow[] {
  const areas = areasOf(topics.map((t) => ({ ...t, open: Boolean(t.open) }))).filter((a) => a.slugs.length > 1 && areaFollowed(a, follows));
  const byArea = new Set(areas.flatMap((a) => a.slugs));
  const field = new Map(topics.map((t) => [t.slug, t.domain]));
  const taken = new Map<string | undefined, number>();
  const turn = new Map(rows.filter((r) => byArea.has(r.slug)).map((r) => {
    const n = (taken.get(field.get(r.slug)) ?? 0) + 1;
    taken.set(field.get(r.slug), n);
    return [r.slug, n] as const;
  }));
  return [...rows].sort((a, b) => (turn.get(a.slug) ?? 0) - (turn.get(b.slug) ?? 0));
}
