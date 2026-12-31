/**
 * Browser side of the event places (event-places.ts): the payload carries
 * `eventPlaces` ({id, lat, lon, place, date, tier, cat?}); the map and the globe draw
 * them as points of the category the event belongs to (`cat`, decided at build),
 * marked as approximate (drawn hollow on the 2D map), labelled with the event's
 * own title (from the payload's events, so a localized page shows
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
  /** The topic's own category it belongs to (event-places.ts categoryOfEvent), when one answers. */
  cat?: string;
}

/** A point placed from its event's title: the place is approximate. */
export type PlacedPoint = MapPoint & { approx: true };
export const isApprox = (p: MapPoint): boolean => (p as Partial<PlacedPoint>).approx === true;

/**
 * The tracker's points plus its placed events, and its categories plus one
 * for the placed events no category of the topic answers for. An event without a title in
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
  const named = new Map(events.map((e) => [e.id, e]));
  const extra: PlacedPoint[] = [];
  for (const p of places) {
    const { title, lang } = named.get(p.id) ?? {};
    if (!title) continue;
    extra.push({
      id: p.id, lat: p.lat, lon: p.lon, cat: p.cat ?? EVENT_PLACE_CATEGORY, label: title,
      sub: tf('map.eventPlaceNote', locale, { place: p.place }), tier: p.tier, date: p.date, approx: true, ...(lang ? { en: 1 as const } : {}),
    });
  }
  if (!extra.length) return { points: [...points], categories: [...categories] };
  return {
    points: [...points, ...extra],
    categories: !extra.some((p) => p.cat === EVENT_PLACE_CATEGORY) ? [...categories] : [...categories, { id: EVENT_PLACE_CATEGORY, label: t('map.eventPlaceCategory', locale), color: EVENT_PLACE_COLOR }],
  };
}
