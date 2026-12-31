/**
 * public-api.ts — the shapes of /api/v1 that take a decision: which events a
 * topic has and when, their pages, whether a topic is paused, and what is
 * breaking. Pure; scripts/generate-api.ts writes the files and /api/ documents
 * them (tests/docs-examples.test.ts runs what it says).
 *
 * Until 24 Dec 2026 the API counted and served only events with an exact day:
 * 17,765 of 22,129, none at all of a topic told by years or months; it said
 * nowhere that an event was unverified or a topic paused; and breaking.json
 * announced an archived topic with a headline of October.
 */
import { dateSpan } from './chapters';
import { eventPermalink } from './event-slug';
import { resolveTypeId } from './ontology/event-types';
import type { TimelineEvent } from './schemas';
import { resolveEventDate } from './timeline-utils';

export interface ApiEvent {
  id: string;
  /** First day the event's date can mean, YYYY-MM-DD; null when it is before the year 1000 or no date at all. */
  date: string | null;
  /** Last day, only when the date is a month, a year or a range. */
  dateEnd?: string;
  /** The date as the topic writes it: "Dec 24, 2026", "March 1916", "c. 1200 BCE". */
  when: string;
  title: string;
  type: string;
  typeId: string;
  detail: string;
  /** "unverified": below the sourcing bar (see /methodology/). Absent otherwise. */
  status?: string;
  confidence?: string;
  confidenceReason?: string;
  /** Its page, when its date is a day. */
  eventUrl?: string;
  sources: Array<TimelineEvent['sources'][number] & { linked: boolean }>;
}

type RawEvent = Pick<TimelineEvent, 'id' | 'year' | 'title' | 'type' | 'detail' | 'sources'> &
  Partial<Pick<TimelineEvent, 'status' | 'confidence' | 'confidenceReason'>>;

/** Every event of a topic, newest first; the ones without a usable date go last. `slug`: the topic, for the address of each one's page. */
export function apiEvents(timeline: readonly { events: readonly RawEvent[] }[], today: string, slug?: string): ApiEvent[] {
  const out: ApiEvent[] = [];
  for (const era of timeline) {
    for (const ev of era.events) {
      const day = slug ? resolveEventDate(String(ev.year ?? '')) : null;
      const span = dateSpan(String(ev.year ?? ''), today);
      out.push({
        id: ev.id,
        date: span?.start ?? null,
        ...(span && span.end !== span.start ? { dateEnd: span.end } : {}),
        when: String(ev.year ?? ''),
        title: ev.title,
        type: ev.type,
        typeId: resolveTypeId(ev.type),
        detail: ev.detail,
        ...(ev.status ? { status: ev.status } : {}),
        ...(ev.confidence ? { confidence: ev.confidence } : {}),
        ...(ev.confidenceReason ? { confidenceReason: ev.confidenceReason } : {}),
        ...(day ? { eventUrl: `https://watchboard.dev${eventPermalink(slug!, day, ev.id)}` } : {}),
        // `linked: false`: a name with no page recorded.
        sources: (ev.sources ?? []).map((s) => ({ ...s, linked: !!s.url })),
      });
    }
  }
  return out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

export const EVENTS_PER_PAGE = 500;

/** events/{slug}/{n}.json: every event, EVENTS_PER_PAGE a file, newest first. */
export function eventPages(slug: string, events: readonly ApiEvent[]): { path: string; data: Record<string, unknown> }[] {
  const pages = Math.max(1, Math.ceil(events.length / EVENTS_PER_PAGE));
  return Array.from({ length: pages }, (_, i) => ({
    path: `events/${slug}/${i + 1}.json`,
    data: {
      slug, total: events.length, page: i + 1, pages,
      next: i + 1 < pages ? `/api/v1/events/${slug}/${i + 2}.json` : null,
      events: events.slice(i * EVENTS_PER_PAGE, (i + 1) * EVENTS_PER_PAGE),
    },
  }));
}

/** `paused` as the topic's page says it: nothing new for weeks, not updated until there is. */
export function pausedOf(config: { frozen?: { since: string; reason?: string } }): { paused: true; pausedSince: string; pausedReason?: string } | { paused: false } {
  const f = config.frozen;
  return f ? { paused: true, pausedSince: f.since, ...(f.reason ? { pausedReason: f.reason.replace(/^Prune:\s*/, '') } : {}) } : { paused: false };
}

/** Hours after which an urgent fact is no longer breaking. */
export const BREAKING_HOURS = 72;

export interface BreakingItem {
  slug: string; name: string; icon?: string;
  headline: string; subtitle?: string;
  /** When the topic got the fact, and the day it happened. */
  breakingSince: string; eventDate: string | null; eventUrl?: string;
  lastUpdated: string;
}

interface BreakingInput {
  config: { slug: string; name: string; icon?: string; status: string; frozen?: unknown };
  meta: { breaking?: boolean; lastUpdated?: string };
  digests: readonly { source?: string; summary?: string; eventIds?: string[]; provenance?: { generatedAt?: string } }[];
  events: readonly ApiEvent[];
}

/**
 * The topic's urgent fact of the last BREAKING_HOURS, or null: the event its
 * last urgent update wrote, not the headline of the page, which may be older.
 */
export function breakingItem({ config, meta, digests, events }: BreakingInput, now: Date): BreakingItem | null {
  if (!meta.breaking || config.status !== 'active' || config.frozen) return null;
  const last = digests.filter((d) => d.source === 'breaking' && d.provenance?.generatedAt)
    .sort((a, b) => b.provenance!.generatedAt!.localeCompare(a.provenance!.generatedAt!))[0];
  const since = last?.provenance?.generatedAt;
  if (!last || !since || now.getTime() - Date.parse(since) > BREAKING_HOURS * 3_600_000) return null;
  const event = events.find((e) => last.eventIds?.includes(e.id));
  // An old event the update touched is no urgent news either.
  if (event?.date && now.getTime() - Date.parse(`${event.date}T00:00:00Z`) > (BREAKING_HOURS + 48) * 3_600_000) return null;
  const headline = event?.title ?? last.summary;
  if (!headline) return null;
  return {
    slug: config.slug, name: config.name, ...(config.icon ? { icon: config.icon } : {}),
    headline, ...(event ? { subtitle: event.detail } : {}),
    breakingSince: since, eventDate: event?.date ?? null,
    ...(event?.date && !event.dateEnd ? { eventUrl: `https://watchboard.dev${eventPermalink(config.slug, event.date, event.id)}` } : {}),
    lastUpdated: meta.lastUpdated ?? since,
  };
}
