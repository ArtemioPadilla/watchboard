/**
 * Browser side of the event places (event-places.ts): the payload carries
 * `eventPlaces` ({id, lat, lon, place, date, tier}); the map, the globe and the
 * mobile map tab draw them as points of one extra category, labelled with
 * the event's own title (from the payload's events, so a localized page shows
 * its translated title) and a card note saying where the place came from.
 */
import type { MapPoint } from './schemas';
import type { FlatEvent } from './timeline-utils';
import { tf, t, type Locale } from '../i18n/translations';

/** Mirrors event-places.ts (kept apart so the browser bundle needs none of the gazetteer). */
export const EVENT_PLACE_CATEGORY = 'event-place';
export const EVENT_PLACE_COLOR = '#c9cdd6';

export interface EventPlaceRecord {
  id: string;
  lat: number;
  lon: number;
  place: string;
  date: string;
  tier: 1 | 2 | 3 | 4;
}

/**
 * The tracker's points plus its placed events, and its categories plus the
 * event-place category when there is any. An event without a title in
 * `events` (it cannot be linked or named) is left out.
 */
export function withEventPlaces<C extends { id: string; label: string; color: string }>(
  points: readonly MapPoint[],
  categories: readonly C[],
  places: readonly EventPlaceRecord[] | undefined,
  events: readonly FlatEvent[],
  locale: Locale,
): { points: MapPoint[]; categories: (C | { id: string; label: string; color: string })[] } {
  if (!places?.length) return { points: [...points], categories: [...categories] };
  const titles = new Map(events.map((e) => [e.id, e.title]));
  const extra: MapPoint[] = [];
  for (const p of places) {
    const title = titles.get(p.id);
    if (!title) continue;
    extra.push({
      id: p.id, lat: p.lat, lon: p.lon, cat: EVENT_PLACE_CATEGORY, label: title,
      sub: tf('map.eventPlaceNote', locale, { place: p.place }), tier: p.tier, date: p.date,
    });
  }
  if (!extra.length) return { points: [...points], categories: [...categories] };
  return {
    points: [...points, ...extra],
    categories: [...categories, { id: EVENT_PLACE_CATEGORY, label: t('map.eventPlaceCategory', locale), color: EVENT_PLACE_COLOR }],
  };
}
