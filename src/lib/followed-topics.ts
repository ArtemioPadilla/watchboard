/**
 * followed-topics.ts — the list "What you follow" on the home page and in the
 * day's edition, and whole on /topics/: which topics, in which order and how many stories are new to
 * this reader. Pure; follow-client.ts draws it from /api/topics-now.json.
 */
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
  /** YYYY-MM-DD of its newest event, or of its last update. */
  day: string;
  /** A country's topic: the newest event another topic tells of that country. */
  also?: Pick<TopicNow, 'slug' | 'name' | 'nameEs' | 'nameFr' | 'namePt' | 'headlineEs' | 'headlineFr' | 'headlinePt' | 'day'> & { headline: string };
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
  const newest = (r: FollowedRow) => r.also?.day ?? r.day;
  return follows.flatMap((slug): FollowedRow[] => {
    const t = bySlug.get(slug);
    if (!t) return [];
    const known = seen[slug] && new Set(seen[slug].seen);
    const fresh = known ? t.ids.filter((id) => !known.has(id)).length : undefined;
    return [{
      slug,
      href: page(slug),
      ...(t.icon ? { icon: t.icon } : {}),
      name: text(t, 'name') ?? { text: slug },
      ...(t.headline ? { headline: text(t, 'headline') } : {}),
      day: t.day,
      ...(t.also && t.also.day >= t.day && !follows.includes(t.also.slug) ? { also: { href: page(t.also.slug), name: text(t.also, 'name')!, headline: text(t.also, 'headline')!, day: t.also.day } } : {}),
      ...(fresh === undefined ? {} : { fresh }),
      more: fresh === t.ids.length && fresh >= NOW_IDS,
    }];
  }).sort((a, b) => Math.sign(b.fresh ?? 0) - Math.sign(a.fresh ?? 0) || newest(b).localeCompare(newest(a)));
}
