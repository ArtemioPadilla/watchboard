/**
 * The map's "Also in…" (audit F6), client side: what the dashboard payload
 * carries for an item whose event shares a happening with other trackers
 * (built by also-in-build.ts from ontology/page-graph.ts), and how the
 * selection card names and links each entry.
 */
import type { AlsoInEntry } from './ontology/page-graph';
import { eventPermalink } from './event-slug';

export interface MapAlsoInEntry extends AlsoInEntry {
  /** The tracker's Spanish name, where one is recorded (tracker-names-es.ts). */
  trackerNameEs?: string;
}

export interface MapAlsoIn {
  entries: MapAlsoInEntry[];
  /** Every entry of the happening, `entries` being the first few. */
  total: number;
}

/** Map item id → its "Also in" list. */
export type MapAlsoInIndex = Readonly<Record<string, MapAlsoIn>>;

export function alsoInTrackerName(entry: MapAlsoInEntry, locale: string): string {
  return locale === 'es' && entry.trackerNameEs ? entry.trackerNameEs : entry.trackerName;
}

/** The entry's event page, or undefined when it has none. */
export function alsoInHref(entry: MapAlsoInEntry, basePath = '/'): string | undefined {
  return entry.hasPage ? eventPermalink(entry.tracker, entry.date, entry.event, basePath) : undefined;
}
