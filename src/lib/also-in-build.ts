/**
 * Build-time entry to the map's "Also in…" (audit F6): for each item the map
 * can select whose id is an event of this tracker, the other trackers' events
 * of the happening it belongs to (ontology/page-graph.ts alsoIn, the list the
 * event page shows). The payload endpoints call `alsoInForMap()` once per
 * tracker; the selection card links each entry to its event page.
 *
 * The link is built from the day the event page itself uses: the event's
 * `year` as the loader resolves it (`eventPageDays`), not the date the
 * happening recorded. Those differ for an event filed in the next day's
 * partition ("Apr 29" in 2026-04-30.json: the page is on the 29th), and an
 * event whose `year` does not resolve ("Jul 16–17, 2026") has no page at all;
 * a link from the happening's date was a 404 in both cases.
 */
import { alsoIn, onEventPages, pageGraph } from './ontology/page-graph';
import type { MapAlsoIn, MapAlsoInEntry } from './also-in';
import { loadTrackerData } from './data';
import { eventTitle, hasSpanishPage } from './event-link';
import { loadAllTrackers } from './tracker-registry';
import { flattenTimelineEvents } from './timeline-utils';
import { topicName } from './local-text';

/** Entries kept per event; the event page lists them all. */
export const ALSO_IN_MAX = 4;

let eraLabels: Map<string, string | undefined> | null = null;
const daysByTracker = new Map<string, Map<string, string>>();

/**
 * Event id → the day of its page, for one tracker (empty for a tracker that
 * is not built). Memoised: the endpoints ask about the same few trackers.
 */
export function eventPageDays(slug: string): Map<string, string> {
  let days = daysByTracker.get(slug);
  if (days) return days;
  eraLabels ??= new Map(loadAllTrackers().filter((t) => t.status !== 'draft').map((t) => [t.slug, t.eraLabel]));
  days = new Map();
  if (eraLabels.has(slug)) {
    try {
      for (const ev of flattenTimelineEvents(loadTrackerData(slug, eraLabels.get(slug)).timeline)) days.set(ev.id, ev.resolvedDate);
    } catch {
      // A tracker whose data does not load builds no event pages either.
    }
  }
  daysByTracker.set(slug, days);
  return days;
}

/**
 * `ids`: the ids of the tracker's map points, lines and placed events. Only
 * those with another tracker's event in their happening are returned.
 */
export function alsoInForMap(slug: string, ids: Iterable<string>): Record<string, MapAlsoIn> {
  const pg = pageGraph();
  const out: Record<string, MapAlsoIn> = {};
  for (const id of new Set(ids)) {
    const found = alsoIn(pg, slug, id);
    if (!found) continue;
    const entries = onEventPages(found.entries.slice(0, ALSO_IN_MAX), (t, e) => eventPageDays(t).get(e))
      .map((e): MapAlsoInEntry => {
        const es = topicName(e.tracker, e.trackerName, 'es');
        const title = eventTitle(e.title, 'es');
        return {
          ...e,
          ...(es !== e.trackerName ? { trackerNameEs: es } : {}),
          ...(title.lang || title.text === e.title ? {} : { titleEs: title.text }),
          ...(e.hasPage && hasSpanishPage({ tracker: e.tracker, id: e.event, day: e.date }) ? { esPage: true as const } : {}),
        };
      });
    out[id] = { entries, total: found.entries.length };
  }
  return out;
}

/** The ids the map can select: points, lines and the placed events. */
export function mapItemIds(
  data: { mapPoints: readonly { id: string }[]; mapLines: readonly { id: string }[] },
  eventPlaces: readonly { id: string }[] = [],
): string[] {
  return [...data.mapPoints, ...data.mapLines, ...eventPlaces].map((x) => x.id);
}
