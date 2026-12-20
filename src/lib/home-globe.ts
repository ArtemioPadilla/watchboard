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

/**
 * The cluster radius for a camera altitude (globe radii): about the ground
 * a hub marker covers on screen, never under 30 km, so trackers that share
 * one centre (Mexico City) stay grouped however close the camera gets.
 */
export function clusterRadiusKm(altitude: number): number {
  return Math.max(30, 120 * altitude);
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
