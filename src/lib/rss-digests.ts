/**
 * rss-digests.ts — the items of the news feeds.
 *
 * An item is an event of the topic, the same rows as "What changed" on its
 * page. Until 24 Dec 2026 it was a digest: one per topic and day for urgent
 * news, each replacing the one before, so of six Port Sudan stories in a day
 * the feed kept the last; and its guid was numbered by position, so the
 * digest of 14:14 became "-2" at 14:56 and readers showed it again and hid the
 * new one. Now:
 *  - the guid is the topic and the event's id, which a corrected date or a
 *    later event do not change, marked `isPermaLink="false"`;
 *  - the link is the event's page; "Unverified" goes in the description of one
 *    that is marked so;
 *  - pubDate is when the event was filed or last touched if that is known,
 *    else its day at 00:00 UTC;
 *  - a digest is an item only when it tells something no event does (figures
 *    revised), never a hollow one ("no new …", the rule of
 *    scripts/lib/social-judge.ts), without the "Breaking:" its title may
 *    carry: urgency is the item's category.
 *
 * Pure: no I/O.
 */
import { wholeDigestTitle } from './digest-text';
import { alertPicture } from './media-utils';
import type { DigestEntry, TimelineEra } from './schemas';
import { eventPermalink } from './event-slug';
import { flattenTimelineEvents, type FlatEvent } from './timeline-utils';
import { withDisclosure } from './ai-disclosure';

/** Sections whose update means something happened (meta is a timestamp). */
const NEWS_SECTIONS = /^(events|timeline|map-points|map-lines|strike-targets|retaliation|casualties|claims|political|econ|assets)$/;
/** A first sentence that says the run found nothing. */
const NOTHING_FOUND = /^(no new|no verifi|nightly review[^.]*found no|searches?[^.]*(found|turned up|returned) no(thing)?)/i;

type DigestLike = Pick<DigestEntry, 'date' | 'summary'> & Partial<Pick<DigestEntry, 'sectionsUpdated' | 'eventIds' | 'dayEventIds' | 'provenance' | 'title' | 'source'>>;

/** Same rule as scripts/lib/social-judge.ts isHollowDigest, which keeps such digests out of the social prompt. */
export function isHollowDigest(d: DigestLike): boolean {
  if (!d.summary || !d.summary.trim()) return true;
  // A digest without sectionsUpdated predates the field: keep it.
  if (!Array.isArray(d.sectionsUpdated)) return NOTHING_FOUND.test(d.summary.trim());
  const sections = d.sectionsUpdated.filter((s) => s && s !== 'meta');
  if (sections.length === 0) return true;
  return !sections.some((s) => NEWS_SECTIONS.test(s)) && NOTHING_FOUND.test(d.summary.trim());
}

/** When the digest was written: generatedAt on the digest's own day, else that day at 00:00 UTC. */
export function digestPubDate(d: DigestLike): Date {
  const at = d.provenance?.generatedAt;
  const t = at ? Date.parse(at) : NaN;
  if (Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d.date) return new Date(t);
  return new Date(d.date);
}

/** `<guid isPermaLink="false">…</guid>` for an item's customData. */
export function guidXml(guid: string): string {
  return `<guid isPermaLink="false">${guid.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</guid>`;
}

/** The event's photo, for readers that draw one and for the browser alerts (worker/handlers/cron.ts). The namespace goes on the element: no feed has to declare it. */
export function pictureXml(url: string | undefined): string {
  return url ? `<media:content xmlns:media="http://search.yahoo.com/mrss/" url="${url.replace(/&(?!amp;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" medium="image"></media:content>` : '';
}

export interface FeedItem { title: string; pubDate: Date; link: string; description: string; customData: string }

const DAY_MS = 86_400_000;
/** From this day a digest's guid is the moment it was written; before, readers know it by its day. */
const TIMED_GUID_FROM = '2026-12-25';

/** When an event was filed, if its `lastUpdated` is a moment close to its day; else the day. */
export function eventPubDate(e: Pick<FlatEvent, 'resolvedDate' | 'lastUpdated'>): Date {
  const day = new Date(`${e.resolvedDate}T00:00:00Z`);
  const t = Date.parse(e.lastUpdated ?? '');
  return Number.isFinite(t) && t >= day.getTime() && t - day.getTime() <= 30 * DAY_MS ? new Date(t) : day;
}

export function eventFeedItem(slug: string, e: FlatEvent, basePath: string, site: URL | string, category = 'event'): FeedItem {
  const text = e.status === 'unverified' ? `Unverified: below our sourcing bar so far. ${e.detail}` : e.detail;
  return {
    title: e.title,
    pubDate: eventPubDate(e),
    link: eventPermalink(slug, e.resolvedDate, e.id, basePath),
    description: withDisclosure(text),
    customData: `${guidXml(new URL(`${basePath}${slug}/#event-${e.id}`, site).href)}${pictureXml(alertPicture(e.media))}<category>${category}</category>`,
  };
}

/** The item of a digest, or null when it says nothing. */
function digestFeedItem(slug: string, d: DigestLike, basePath: string, site: URL | string): FeedItem | null {
  if (isHollowDigest(d)) return null;
  const at = d.provenance?.generatedAt;
  const key = at && d.date >= TIMED_GUID_FROM ? at : d.date;
  return {
    title: wholeDigestTitle(d.title ?? '', d.summary).replace(/^\s*Breaking:\s*/i, ''),
    pubDate: digestPubDate(d),
    link: `${basePath}${slug}/`,
    description: withDisclosure(d.summary),
    customData: `${guidXml(new URL(`${basePath}${slug}/#digest-${key}`, site).href)}<category>${d.source || 'daily'}</category>`,
  };
}

const newestFirst = (a: FeedItem, b: FeedItem) => b.pubDate.getTime() - a.pubDate.getTime();

/**
 * One topic's items: every event filed or dated in the last `days`, never
 * fewer than `atLeast`, and the digests of the same days that no event tells.
 */
export function topicFeedItems(
  slug: string, digests: readonly DigestLike[], timeline: TimelineEra[], basePath: string, site: URL | string,
  o: { now?: Date; days?: number; atLeast?: number } = {},
): FeedItem[] {
  const from = (o.now ?? new Date()).getTime() - (o.days ?? 21) * DAY_MS;
  const seen = new Set<string>();
  const events = flattenTimelineEvents(timeline)
    .filter((e) => e.id && e.resolvedDate && !seen.has(e.id) && !!seen.add(e.id))
    .map((e) => eventFeedItem(slug, e, basePath, site))
    .sort(newestFirst);
  const recent = events.filter((i) => i.pubDate.getTime() >= from);
  // The news of a digest that filed events is in them.
  const notes = digests.filter((d) => !d.eventIds?.length && !d.sectionsUpdated?.some((s) => s === 'events' || s === 'timeline')).map((d) => digestFeedItem(slug, d, basePath, site))
    .filter((i): i is FeedItem => !!i && i.pubDate.getTime() >= from);
  return [...(recent.length >= (o.atLeast ?? 0) ? recent : events.slice(0, o.atLeast)), ...notes].sort(newestFirst);
}

/** The events the urgent updates of a topic wrote, all those of a day and not the last one's. */
export function breakingFeedItems(
  slug: string, digests: readonly DigestLike[], timeline: TimelineEra[], basePath: string, site: URL | string,
): FeedItem[] {
  const ids = new Set(digests.filter((d) => d.source === 'breaking').flatMap((d) => [...(d.dayEventIds ?? []), ...(d.eventIds ?? [])]));
  const byId = new Map(flattenTimelineEvents(timeline).filter((e) => e.id && e.resolvedDate).map((e) => [e.id, e]));
  const unfiled = digests.filter((d) => d.source === 'breaking' && !(d.eventIds ?? []).some((id) => byId.has(id)))
    .map((d) => digestFeedItem(slug, d, basePath, site)).filter((i): i is FeedItem => !!i);
  return [...[...ids].map((id) => byId.get(id)).filter((e): e is FlatEvent => !!e)
    .map((e) => eventFeedItem(slug, e, basePath, site, 'breaking')), ...unfiled].sort(newestFirst);
}
