/**
 * rss-digests.ts — what an RSS item of a digest links to, when it was
 * published, and which digests are not worth an item (2026-12 audit, item 7).
 *
 * Until 2026-12-19 every digest item linked `/{tracker}/#digest-YYYY-MM-DD`,
 * an anchor no page has (the dashboard does not render digests), carried a
 * pubDate of 00:00 whatever the hour of the update, and the nightly's empty
 * "No new dated events…" digests went into the feeds like news.
 *
 * Now:
 *  - the link is the event page of the event the digest is about, when it
 *    recorded `eventIds` and one of them is a known event (the one whose
 *    title shares the most words with the summary); otherwise the tracker
 *    dashboard;
 *  - the guid keeps the old `#digest-…` URL text, marked
 *    `isPermaLink="false"`, so readers that already have an item do not
 *    show it again;
 *  - pubDate is `provenance.generatedAt` when it falls on the digest's date,
 *    else the date at 00:00 UTC as before;
 *  - a hollow digest (nothing but meta changed, or "no new …" with no news
 *    section changed — the rule of scripts/lib/social-judge.ts
 *    isHollowDigest) is left out.
 *
 * Pure: no I/O.
 */
import type { DigestEntry, TimelineEra } from './schemas';
import { eventPermalink } from './event-slug';
import { flattenTimelineEvents } from './timeline-utils';

/** Sections whose update means something happened (meta is a timestamp). */
const NEWS_SECTIONS = /^(events|timeline|map-points|map-lines|strike-targets|retaliation|casualties|claims|political|econ|assets)$/;
/** A first sentence that says the run found nothing. */
const NOTHING_FOUND = /^(no new|no verifi|nightly review[^.]*found no|searches?[^.]*(found|turned up|returned) no(thing)?)/i;

type DigestLike = Pick<DigestEntry, 'date' | 'summary'> & Partial<Pick<DigestEntry, 'sectionsUpdated' | 'eventIds' | 'provenance' | 'title' | 'source'>>;

/** Same rule as scripts/lib/social-judge.ts isHollowDigest, which keeps such digests out of the social prompt. */
export function isHollowDigest(d: DigestLike): boolean {
  if (!d.summary || !d.summary.trim()) return true;
  // A digest without sectionsUpdated predates the field: keep it.
  if (!Array.isArray(d.sectionsUpdated)) return NOTHING_FOUND.test(d.summary.trim());
  const sections = d.sectionsUpdated.filter((s) => s && s !== 'meta');
  if (sections.length === 0) return true;
  return !sections.some((s) => NEWS_SECTIONS.test(s)) && NOTHING_FOUND.test(d.summary.trim());
}

export interface KnownEvent {
  id: string;
  title?: string;
  /** YYYY-MM-DD, as the event route builds the page. */
  resolvedDate: string;
}

const words = (s: string) => new Set((s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{4,}/g) ?? []));

/** The recorded event the summary is about: the only one, or the one sharing clearly more words. */
export function digestEvent(d: DigestLike, events: ReadonlyMap<string, KnownEvent>): KnownEvent | null {
  const known = [...new Set(d.eventIds ?? [])].map((id) => events.get(id)).filter((e): e is KnownEvent => !!e);
  if (known.length <= 1) return known[0] ?? null;
  const summary = words(d.summary);
  const scored = known.map((e) => ({ e, shared: [...words(e.title ?? '')].filter((w) => summary.has(w)).length }))
    .sort((a, b) => b.shared - a.shared);
  return scored[0].shared >= 2 && scored[0].shared > scored[1].shared ? scored[0].e : null;
}

/** When the digest was written: generatedAt on the digest's own day, else that day at 00:00 UTC. */
export function digestPubDate(d: DigestLike): Date {
  const at = d.provenance?.generatedAt;
  const t = at ? Date.parse(at) : NaN;
  if (Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d.date) return new Date(t);
  return new Date(d.date);
}

export interface DigestItemLinks {
  link: string;
  /** The pre-2026-12-19 item URL, kept as a non-permalink guid. */
  guid: string;
}

/**
 * Link and guid of the `n`th digest of its date (1-based) on a tracker.
 * `basePath` ends with "/".
 */
export function digestItemLinks(
  slug: string, d: DigestLike, n: number, basePath: string, events: ReadonlyMap<string, KnownEvent>, site: URL | string,
): DigestItemLinks {
  const ev = digestEvent(d, events);
  const link = ev ? `${eventPermalink(slug, ev.resolvedDate, ev.id, basePath)}/` : `${basePath}${slug}/`;
  const guid = new URL(`${basePath}${slug}/#digest-${d.date}${n > 1 ? `-${n}` : ''}`, site).href;
  return { link, guid };
}

/** `<guid isPermaLink="false">…</guid>` for an item's customData. */
export function guidXml(guid: string): string {
  return `<guid isPermaLink="false">${guid.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</guid>`;
}

/** The tracker's events by id, as the event pages are built (resolvable dates only). */
export function eventIndex(timeline: TimelineEra[]): Map<string, KnownEvent> {
  const out = new Map<string, KnownEvent>();
  for (const e of flattenTimelineEvents(timeline)) if (e.id && !out.has(e.id)) out.set(e.id, { id: e.id, title: e.title, resolvedDate: e.resolvedDate });
  return out;
}

export interface DigestFeedItem {
  title: string;
  pubDate: Date;
  link: string;
  customData: string;
  digest: DigestLike;
}

/**
 * One tracker's digests as feed items, hollow ones left out. `n` (the
 * position among the same date's digests, which made the old item URL
 * unique) is counted over the digests `keep` selects, as each feed did.
 */
export function digestFeedItems<D extends DigestLike>(
  slug: string, digests: readonly D[], timeline: TimelineEra[], basePath: string, site: URL | string,
  keep: (d: D) => boolean = () => true,
): Array<DigestFeedItem & { digest: D }> {
  const events = eventIndex(timeline);
  const seen = new Map<string, number>();
  const out: Array<DigestFeedItem & { digest: D }> = [];
  for (const d of digests) {
    if (!keep(d)) continue;
    const n = (seen.get(d.date) ?? 0) + 1;
    seen.set(d.date, n);
    if (isHollowDigest(d)) continue;
    const { link, guid } = digestItemLinks(slug, d, n, basePath, events, site);
    out.push({
      title: d.title ?? '', pubDate: digestPubDate(d), link, digest: d,
      customData: `${guidXml(guid)}<category>${d.source || 'daily'}</category>`,
    });
  }
  return out;
}
