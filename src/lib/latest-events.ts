import type { FlatEvent } from './timeline-utils';

/**
 * Most events the tracker page hands to the LatestEvents island. The widget
 * shows the newest day (6 cards, "+N more" up to the rest of that day); it
 * used to receive every event of the tracker (~2 MB of inline props on
 * /iran-conflict/, review 2026-12 F-01).
 */
export const LATEST_EVENTS_LIMIT = 20;

/**
 * The newest `limit` events, newest first. The sort is the one LatestEvents
 * runs (stable, by `resolvedDate` descending), so for any day with at most
 * `limit` events the widget shows exactly what it showed with the full list.
 */
export function selectLatestEvents(events: FlatEvent[], limit = LATEST_EVENTS_LIMIT): FlatEvent[] {
  return events
    .slice()
    .sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate))
    .slice(0, limit);
}
