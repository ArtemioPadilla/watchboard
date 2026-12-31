/**
 * map-selection.ts — the one selection model of the 2D map and the globe
 * (audit F1).
 *
 * Before: the globe kept four selection states (a floating-card carousel of
 * up to five entities, the expanded event, the URL's event and the
 * cinematic highlight) and the 2D map one more, none of them drawn on the
 * map. Now each surface holds at most one `MapSelection`, draws it (ring +
 * name), dims the rest, and shows it in one card (SelectionCard.tsx).
 *
 * Pure: no DOM, no Leaflet, no Cesium, so it is unit-tested directly.
 * Patterns: Palantir Map's selection panel and stacked-selection list,
 * Flightradar24's "hide others", kepler.gl's hover-shows / click-pins.
 */
import type { MapLine, MapPoint } from './schemas';
import type { FlatEvent } from './timeline-utils';
import { eventPermalink, spanishBase } from './event-slug';

export type MapSelection =
  | { kind: 'point'; id: string }
  | { kind: 'line'; id: string }
  /** Several points on (nearly) the same spot: the card lists them. */
  | { kind: 'stack'; ids: string[] };

/**
 * Points within this many decimal degrees share a spot: 2 decimals ≈ 1 km.
 * 1,417 of 6,788 points sat on another one (2026-12-20); a click on the
 * pile used to open whichever was drawn last.
 */
export const STACK_DECIMALS = 2;

export function stackKey(lat: number, lon: number): string {
  return `${lat.toFixed(STACK_DECIMALS)},${lon.toFixed(STACK_DECIMALS)}`;
}

/** The visible points on the same spot as `pt`, newest first (pt included). */
export function stackAt(points: readonly MapPoint[], pt: MapPoint): MapPoint[] {
  const key = stackKey(pt.lat, pt.lon);
  return points
    .filter(p => stackKey(p.lat, p.lon) === key)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.label.localeCompare(b.label)));
}

/** What a click on `pt` selects: the point, or the pile it sits in. */
export function selectionForClick(points: readonly MapPoint[], pt: MapPoint): MapSelection {
  const pile = stackAt(points, pt);
  return pile.length > 1 ? { kind: 'stack', ids: pile.map(p => p.id) } : { kind: 'point', id: pt.id };
}

/** URL form (view-state `sel`): `p.<id>` or `l.<id>`. A stack is not shared. */
export function selectionToParam(sel: MapSelection | null): string | undefined {
  if (!sel) return undefined;
  if (sel.kind === 'point') return `p.${sel.id}`;
  if (sel.kind === 'line') return `l.${sel.id}`;
  return undefined;
}

/** Reads `sel` back; an id that no longer exists selects nothing. */
export function selectionFromParam(
  param: string | undefined,
  points: readonly MapPoint[],
  lines: readonly MapLine[],
): MapSelection | null {
  if (!param || param.length < 3 || param[1] !== '.') return null;
  const id = param.slice(2);
  if (param[0] === 'p' && points.some(p => p.id === id)) return { kind: 'point', id };
  if (param[0] === 'l' && lines.some(l => l.id === id)) return { kind: 'line', id };
  return null;
}

/** Ids of the points the selection covers (a line covers none). */
export function selectedPointIds(sel: MapSelection | null): Set<string> {
  if (!sel || sel.kind === 'line') return new Set();
  return new Set(sel.kind === 'point' ? [sel.id] : sel.ids);
}

/**
 * What is drawn of `points` and `lines`: the categories that are on, and the
 * selection whatever its category. A link with an item of a category that was
 * off opened without it, and "Only this" left an empty map.
 */
export function withSelection(
  sel: MapSelection | null,
  points: readonly MapPoint[],
  lines: readonly MapLine[],
  isOn: (cat: string) => boolean,
): { points: MapPoint[]; lines: MapLine[] } {
  const ids = selectedPointIds(sel);
  return {
    points: points.filter(p => isOn(p.cat) || ids.has(p.id)),
    lines: lines.filter(l => isOn(l.cat) || (sel?.kind === 'line' && sel.id === l.id)),
  };
}

/**
 * Keeps a selection valid as data or filters change: an item that left the
 * visible set is dropped, a stack shrinks (to a point when one is left).
 */
export function reconcileSelection(
  sel: MapSelection | null,
  points: readonly MapPoint[],
  lines: readonly MapLine[],
): MapSelection | null {
  if (!sel) return null;
  if (sel.kind === 'point') return points.some(p => p.id === sel.id) ? sel : null;
  if (sel.kind === 'line') return lines.some(l => l.id === sel.id) ? sel : null;
  const ids = sel.ids.filter(id => points.some(p => p.id === id));
  if (ids.length === 0) return null;
  if (ids.length === 1) return { kind: 'point', id: ids[0] };
  return ids.length === sel.ids.length ? sel : { kind: 'stack', ids };
}

/**
 * "Solo esto" (show only this): the selected items alone. A line keeps the
 * points at its two ends, so the arc still has its context.
 */
export function isolate(
  sel: MapSelection | null,
  points: readonly MapPoint[],
  lines: readonly MapLine[],
): { points: MapPoint[]; lines: MapLine[] } {
  if (!sel) return { points: [...points], lines: [...lines] };
  if (sel.kind === 'line') {
    const line = lines.find(l => l.id === sel.id);
    if (!line) return { points: [], lines: [] };
    const ends = new Set([stackKey(line.from[1], line.from[0]), stackKey(line.to[1], line.to[0])]);
    return { points: points.filter(p => ends.has(stackKey(p.lat, p.lon))), lines: [line] };
  }
  const ids = selectedPointIds(sel);
  return { points: points.filter(p => ids.has(p.id)), lines: [] };
}

/** Where the selection sits, for "Centre" and for the ring. */
export function selectionAnchor(
  sel: MapSelection | null,
  points: readonly MapPoint[],
  lines: readonly MapLine[],
): { lat: number; lon: number } | null {
  if (!sel) return null;
  if (sel.kind === 'line') {
    const l = lines.find(x => x.id === sel.id);
    return l ? { lat: (l.from[1] + l.to[1]) / 2, lon: (l.from[0] + l.to[0]) / 2 } : null;
  }
  const id = sel.kind === 'point' ? sel.id : sel.ids[0];
  const p = points.find(x => x.id === id);
  return p ? { lat: p.lat, lon: p.lon } : null;
}

/** Room kept between the selected place and the card, in px. */
const CARD_GAP = 24;

/**
 * How far to move the view ([x, y] for Leaflet's panBy) so the selection's
 * card does not cover its place, or null when it does not. Beside a narrow
 * card there is room to its right; a card as wide as the map (a phone) leaves
 * only what is above it.
 */
export function clearOfCard(
  at: { x: number; y: number },
  card: { left: number; right: number; top: number; bottom: number },
  mapWidth: number,
): [number, number] | null {
  if (at.x < card.left - CARD_GAP || at.x > card.right + CARD_GAP || at.y < card.top - CARD_GAP || at.y > card.bottom + CARD_GAP) return null;
  if (mapWidth - card.right > 3 * CARD_GAP) return [at.x - (card.right + mapWidth) / 2, 0];
  return [0, at.y - card.top / 2];
}

/** The date "See on the timeline" moves to. */
export function selectionDate(
  sel: MapSelection | null,
  points: readonly MapPoint[],
  lines: readonly MapLine[],
): string | null {
  if (!sel) return null;
  if (sel.kind === 'line') return lines.find(l => l.id === sel.id)?.date ?? null;
  const id = sel.kind === 'point' ? sel.id : sel.ids[0];
  return points.find(p => p.id === id)?.date ?? null;
}

/** Most sources the card names; the event's page has them all. */
const CARD_SOURCES = 2;

/** Who says it: the sources of the event with this item's id that have a page, the best tier first. */
export function sourcesOf(id: string, events: readonly FlatEvent[]): { name: string; url: string }[] {
  const seen = new Set<string>();
  return [...(events.find(e => e.id === id)?.sources ?? [])]
    .sort((a, b) => a.tier - b.tier)
    .flatMap(s => (s.url && !seen.has(s.name) && seen.add(s.name) ? [{ name: s.name, url: s.url }] : []))
    .slice(0, CARD_SOURCES);
}

/**
 * A mark of who holds a place, without a dated source (`asOf`) where others of
 * its category have one: its own date is not the day the place changed hands.
 */
export const holderUndated = (pt: MapPoint, points: readonly MapPoint[]): boolean => !pt.base && !pt.asOf && points.filter(p => p.asOf && p.cat === pt.cat).length > 1;

/**
 * The event page of a point or line, when its id is an event's (171 points
 * on 2026-12-20). Matching by title would guess; an id match does not. In
 * Spanish where the event says it has that page (`esPage`), else in English.
 */
export function eventHrefFor(
  id: string,
  events: readonly FlatEvent[],
  trackerSlug: string | undefined,
  basePath = '/',
): string | undefined {
  if (!trackerSlug) return undefined;
  const ev = events.find(e => e.id === id);
  return ev ? eventPermalink(trackerSlug, ev.resolvedDate, ev.id, ev.esPage ? spanishBase(basePath) : basePath) : undefined;
}
