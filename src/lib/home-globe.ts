/**
 * home-globe.ts — what the homepage globe draws, decided without globe.gl
 * (plan F3, "menos cosas en pantalla"):
 *
 *  - Trackers whose map centres fall close together share one marker at the
 *    true position of the most important of them, with a count that opens
 *    the list. The old code nudged overlapping markers 1.5° apart, which put
 *    Gaza in the sea and Mexico's presidencies on top of each other anyway.
 *    The radius follows the camera, so a cluster splits as you zoom in.
 *  - Unverified light-scan pins that share a place merge into one, coloured
 *    by the worst severity among them.
 *  - Event dots are the selected tracker's most recent points only.
 */
import type { AlertSeverity } from './alert-severity';
import { SEVERITY_ORDER } from './alert-severity';

export interface GeoItem {
  lat: number;
  lon: number;
}

const EARTH_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: GeoItem, b: GeoItem): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Vertical field of view of globe.gl's camera (three-render-objects' default). */
export const GLOBE_CAMERA_FOV_DEG = 50;
/**
 * Screen distance two markers need to stay apart: the 24 px counter button
 * plus a gap, so neither the counters nor the WCAG 2.5.8 24 px target
 * circles around them overlap.
 */
export const CLUSTER_MIN_PX = 32;
/** The globe's height the desktop layout gives it; a fallback before layout. */
export const REFERENCE_VIEW_PX = 800;

/**
 * Ground kilometres one screen pixel covers at the centre of the view. The
 * camera stands `altitude` globe radii above the surface, so the visible
 * height there is 2 · altitude · R · tan(fov / 2).
 */
export function kmPerPixel(altitude: number, viewHeightPx: number = REFERENCE_VIEW_PX): number {
  const visibleKm = 2 * altitude * EARTH_KM * Math.tan(rad(GLOBE_CAMERA_FOV_DEG / 2));
  return visibleKm / Math.max(1, viewHeightPx);
}

/**
 * The cluster radius for a camera altitude (globe radii) and the globe's
 * height on screen: the ground CLUSTER_MIN_PX covers, never under 30 km, so
 * trackers that share one centre (Mexico City) stay grouped however close
 * the camera gets. It was a fixed 120 km per unit of altitude, which on a
 * phone, where the globe is ~300 px tall, left counters on top of each other.
 */
export function clusterRadiusKm(altitude: number, viewHeightPx: number = REFERENCE_VIEW_PX): number {
  return Math.max(30, kmPerPixel(altitude, viewHeightPx) * CLUSTER_MIN_PX);
}

/** The view height rounded to 32 px, so a resize by a few pixels rebuilds nothing. */
export function viewHeightBucket(px: number): number {
  return Math.max(32, Math.round(px / 32) * 32);
}

export interface Cluster<T> {
  /** Stable id: the seed member's key. */
  id: string;
  lat: number;
  lon: number;
  /** Members, the seed first, then by priority. */
  members: T[];
}

/**
 * Greedy clustering: the highest-priority item not yet taken seeds a cluster
 * at its own position and takes every free item within `radiusKm` of it.
 * Ties keep input order. O(n²), fine for ~150 trackers.
 */
export function clusterByDistance<T extends GeoItem>(
  items: readonly T[],
  radiusKm: number,
  key: (item: T) => string,
  priority: (item: T) => number = () => 0,
): Cluster<T>[] {
  const order = items.map((item, i) => ({ item, i, p: priority(item) }))
    .sort((a, b) => b.p - a.p || a.i - b.i);
  const taken = new Set<number>();
  const out: Cluster<T>[] = [];
  for (const seed of order) {
    if (taken.has(seed.i)) continue;
    taken.add(seed.i);
    const members = [seed.item];
    for (const other of order) {
      if (taken.has(other.i)) continue;
      if (haversineKm(seed.item, other.item) <= radiusKm) {
        taken.add(other.i);
        members.push(other.item);
      }
    }
    out.push({ id: key(seed.item), lat: seed.item.lat, lon: seed.item.lon, members });
  }
  return out;
}

/** Bucket an altitude so the clusters are recomputed only when the radius really changes. */
export function altitudeBucket(altitude: number): number {
  return Math.max(1 / 8, Math.round(altitude * 8) / 8);
}

/** Past this angle from the view centre a counter is too close to the limb to read. */
export const COUNTER_LIMB_DEG = 65;

/** Angle in degrees between two points on the globe, seen from its centre. */
export function centralAngleDeg(a: GeoItem, b: GeoItem): number {
  return (haversineKm(a, b) / EARTH_KM) * (180 / Math.PI);
}

export interface CounterCandidate {
  id: string;
  /** Screen position of the marker, px. */
  x: number;
  y: number;
  /** Bigger first: the number of trackers the counter stands for. */
  weight: number;
  /** Facing the camera, within COUNTER_LIMB_DEG of the view centre. */
  facing: boolean;
}

/** The drawn square of a counter (.cc-cluster-count) and a pixel of rounding on each side. */
const COUNTER_BOX_PX = 26;

/** A button drawn over the globe, in the globe's own pixels. */
export interface ControlBox { left: number; top: number; right: number; bottom: number }
/** The counter stands beside its marker (`left: 16px` in .cc-cluster-count), centred on its height. */
const COUNTER_LEFT_PX = 16;
/** A number behind "Lights" can be neither read nor pressed whole. */
const underControl = (c: CounterCandidate, b: ControlBox): boolean =>
  c.x + COUNTER_LEFT_PX - 1 < b.right && c.x + COUNTER_LEFT_PX - 1 + COUNTER_BOX_PX > b.left && c.y - COUNTER_BOX_PX / 2 < b.bottom && c.y + COUNTER_BOX_PX / 2 > b.top;

const apart = (a: CounterCandidate, b: CounterCandidate, minPx: number): boolean => {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.hypot(dx, dy) >= minPx && Math.max(dx, dy) >= COUNTER_BOX_PX;
};

/**
 * Which cluster counters to show at the current camera, Mapbox-style: the
 * one standing for the most trackers is placed first and a counter closer
 * than `minPx` to one already placed is left out (its marker stays on the
 * globe, and a click on it still opens the list). The cluster radius keeps
 * markers apart at the view centre; towards the limb the sphere squeezes
 * them together, so only a screen-space check keeps the counters from
 * covering each other there (two groups 1,800 km apart were 8 px apart on
 * a phone). A counter is a square and `minPx` a straight line: 32 px on the
 * diagonal leave two 24 px squares a pixel over each other, so the squares
 * are kept apart too.
 */
export function placeCounters(cands: readonly CounterCandidate[], minPx: number = CLUSTER_MIN_PX, controls: readonly ControlBox[] = []): Set<string> {
  const order = cands
    .filter(c => c.facing && !controls.some(b => underControl(c, b)))
    .sort((a, b) => b.weight - a.weight);
  const placed: CounterCandidate[] = [];
  for (const c of order) {
    if (placed.every(p => apart(p, c, minPx))) placed.push(c);
  }
  return new Set(placed.map(p => p.id));
}

export interface PendingInput extends GeoItem {
  id: string;
  severity?: AlertSeverity;
}

export interface MergedPin<T extends PendingInput> {
  id: string;
  lat: number;
  lon: number;
  severity: AlertSeverity;
  items: T[];
}

/** The worst severity of a list; `low` for an empty list or unknown values. */
export function worstSeverity(list: readonly (AlertSeverity | undefined)[]): AlertSeverity {
  let best = SEVERITY_ORDER.length - 1;
  for (const s of list) {
    const i = s ? SEVERITY_ORDER.indexOf(s) : -1;
    if (i >= 0 && i < best) best = i;
  }
  return SEVERITY_ORDER[best];
}

/** Unverified pins within `radiusKm` of each other become one pin, worst severity first. */
export function mergePendingPins<T extends PendingInput>(pins: readonly T[], radiusKm = 60): MergedPin<T>[] {
  const rank = (p: T) => SEVERITY_ORDER.length - (p.severity ? SEVERITY_ORDER.indexOf(p.severity) : SEVERITY_ORDER.length - 1);
  return clusterByDistance(pins, radiusKm, p => p.id, rank).map(c => ({
    id: c.id,
    lat: c.lat,
    lon: c.lon,
    severity: worstSeverity(c.members.map(m => m.severity)),
    items: c.members,
  }));
}

/** Pin colour per severity: solid hex, so a canvas or an inline style can use it. */
export const PENDING_SEVERITY_COLORS: Record<AlertSeverity, string> = {
  critical: '#e74c3c',
  high: '#f39c12',
  elevated: '#f1c40f',
  low: '#8b949e',
};

export interface DatedPoint extends GeoItem {
  date: string;
}

/**
 * The `n` most recent points, newest first. Dates are ISO days (DateFieldSchema);
 * equal dates keep file order, which is how editors list a day's points.
 */
export function mostRecentPoints<T extends DatedPoint>(points: readonly T[], n: number): T[] {
  return points
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.date < b.p.date ? 1 : a.p.date > b.p.date ? -1 : a.i - b.i))
    .slice(0, n)
    .map(x => x.p);
}

/** Farther than this from the topic that leads a marker, a group is not "near" its country. */
const NEAR_KM = 1200;

/** Whether a group is round its leader: 28 topics "near Ukraine" had Gaza, Iraq and Germany among them. */
export const isNear = (lead: GeoItem, members: readonly GeoItem[]): boolean => members.every((m) => haversineKm(lead, m) <= NEAR_KM);
