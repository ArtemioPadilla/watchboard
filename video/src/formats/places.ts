/**
 * Where a story happens, which country to tint and how to frame it — so no
 * camera is set by hand.
 *
 *   - places: every gazetteer entry (src/lib/gazetteer.ts: the trackers' own
 *     map points, their centres, country centroids) named in a text, the
 *     tracker's own entries first;
 *   - focus: the country that contains a point (d3 geoContains over the map's
 *     own country shapes, so the name is the one the map draws);
 *   - fitCam: centre and zoom that keep a set of points inside the frame.
 */
import { geoBounds, geoCentroid, geoContains, geoDistance, geoInterpolate } from 'd3-geo';
import type { Feature, FeatureCollection } from 'geojson';
import { normalizeName, type Gazetteer, type GazetteerEntry } from '../../../src/lib/gazetteer.js';
import type { Cam, Place } from './types.js';

export interface PlaceHit {
  id: string;
  name: string;
  lon: number;
  lat: number;
  kind: GazetteerEntry['kind'];
  own: boolean;
}

const KIND_RANK: Record<GazetteerEntry['kind'], number> = { point: 3, center: 2, country: 1 };

/** Title-case a gazetteer name for the screen ("deir mimas" stays as written when it has capitals). */
const display = (name: string) => (/[A-Z]/.test(name) ? name : name.replace(/\b\p{L}/gu, (c) => c.toUpperCase()));

/**
 * Every place named in `text`, deduplicated by name: the tracker's own
 * entries first, then the more specific kinds (a map point beats a country
 * centroid), then longer names. Ids are stable for one call (p1, p2, …).
 */
export function placesIn(text: string, slug: string, gz: Gazetteer, max = 12): PlaceHit[] {
  const hay = ` ${normalizeName(text)} `;
  const hits = new Map<string, { e: GazetteerEntry; own: boolean; len: number }>();
  for (const e of gz.entries) {
    const names = [e.normalized, ...e.aliases.map(normalizeName)];
    const matched = names.filter((n) => n.length >= 4 && hay.includes(` ${n} `));
    if (!matched.length) continue;
    const own = e.trackers.includes(slug);
    const key = e.normalized;
    const prev = hits.get(key);
    const len = Math.max(...matched.map((m) => m.length));
    if (!prev || (own && !prev.own)) hits.set(key, { e, own, len });
  }
  const sorted = [...hits.values()].sort(
    (a, b) => Number(b.own) - Number(a.own) || KIND_RANK[b.e.kind] - KIND_RANK[a.e.kind] || b.len - a.len || a.e.name.localeCompare(b.e.name),
  );
  // A shorter name inside a longer one already found ("Beirut" in "West Beirut") adds nothing.
  const kept: typeof sorted = [];
  for (const h of sorted) {
    if (kept.some((k) => k.e.normalized.includes(h.e.normalized) && k.e.normalized !== h.e.normalized)) continue;
    kept.push(h);
  }
  return kept.slice(0, max).map((h, i) => ({ id: `p${i + 1}`, name: display(h.e.name), lon: h.e.lon, lat: h.e.lat, kind: h.e.kind, own: h.own }));
}

export const nameOf = (f: Feature): string => String((f.properties as { name?: unknown; NAME?: unknown } | null)?.name ?? (f.properties as { NAME?: unknown } | null)?.NAME ?? '');

/** The country a point is in, by the shapes given (first match), else the nearest centroid within 2°. */
export function countryAt(lon: number, lat: number, ...layers: (FeatureCollection | null | undefined)[]): string | null {
  for (const fc of layers) {
    if (!fc) continue;
    for (const f of fc.features) if (f.geometry && geoContains(f, [lon, lat])) return nameOf(f) || null;
  }
  // Coastal points (a port, an island) can fall just outside a simplified coastline.
  let best: { name: string; d: number } | null = null;
  for (const fc of layers) {
    if (!fc) continue;
    for (const f of fc.features) {
      if (!f.geometry) continue;
      const d = geoDistance([lon, lat], geoCentroid(f)) * (180 / Math.PI);
      const [[w, s], [e, n]] = geoBounds(f);
      const inBox = lon >= w - 0.5 && lon <= e + 0.5 && lat >= s - 0.5 && lat <= n + 0.5;
      if (inBox && (!best || d < best.d)) best = { name: nameOf(f), d };
    }
    if (best) break;
  }
  return best?.name || null;
}

export function featureByName(name: string, ...layers: (FeatureCollection | null | undefined)[]): Feature | null {
  for (const fc of layers) {
    const f = fc?.features.find((x) => nameOf(x) === name);
    if (f) return f;
  }
  return null;
}

/** Names the 1:110m map spells its own way. */
const WORLD_ALIASES: Record<string, string> = {
  'United States': 'United States of America',
  USA: 'United States of America',
  'Democratic Republic of the Congo': 'Dem. Rep. Congo',
  'DR Congo': 'Dem. Rep. Congo',
  'Republic of the Congo': 'Congo',
  'South Sudan': 'S. Sudan',
  'Central African Republic': 'Central African Rep.',
  'Bosnia and Herzegovina': 'Bosnia and Herz.',
  'Dominican Republic': 'Dominican Rep.',
  'Equatorial Guinea': 'Eq. Guinea',
  'Czech Republic': 'Czechia',
  'Ivory Coast': "Côte d'Ivoire",
  Eswatini: 'eSwatini',
  'Western Sahara': 'W. Sahara',
  'Palestinian Territories': 'Palestine',
};

/** The map's own name for a country name (exact, or through the alias table), or null. */
export function worldName(name: string, world: FeatureCollection): string | null {
  for (const n of [name, WORLD_ALIASES[name]]) if (n && featureByName(n, world)) return n;
  return null;
}

/** Half the frame, in pixels, that the framed points may use (the rest is headline and captions). */
export const FRAME_HALF_PX = 300;
export const MIN_SCALE = 480;
export const MAX_SCALE = 24000;

const RAD = 180 / Math.PI;

/**
 * Centre and zoom that fit `points` within FRAME_HALF_PX of the centre of an
 * orthographic globe, with a floor on the angular radius so a single city is
 * not zoomed to street level. `minRadiusDeg` sets that floor.
 */
export function fitCam(points: [number, number][], minRadiusDeg = 0.9): Cam {
  if (!points.length) return { lon: 0, lat: 20, scale: MIN_SCALE };
  let center: [number, number] = points[0];
  if (points.length > 1) {
    // Iterated midpoint of the two farthest points, then refined toward the centroid of all.
    let far = { a: points[0], b: points[0], d: -1 };
    for (const a of points) for (const b of points) {
      const d = geoDistance(a, b);
      if (d > far.d) far = { a, b, d };
    }
    center = geoInterpolate(far.a, far.b)(0.5) as [number, number];
  }
  const radius = Math.max(minRadiusDeg / RAD, ...points.map((p) => geoDistance(center, p)));
  // sin, not the angle: past ~60° the orthographic edge compresses.
  const scale = FRAME_HALF_PX / Math.sin(Math.min(radius, Math.PI / 2 - 0.05));
  return { lon: round(center[0], 3), lat: round(center[1], 3), scale: Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))) };
}

/** A country's frame: its bounding box (a country centroid alone says nothing about size). */
export function fitFeature(f: Feature, extra: [number, number][] = []): Cam {
  const [[w, s], [e, n]] = geoBounds(f);
  // Countries spanning the antimeridian (Russia, Fiji, the US) come back with w > e: use the centroid instead.
  const corners: [number, number][] = w <= e ? [[w, s], [e, n], [w, n], [e, s]] : [geoCentroid(f) as [number, number]];
  return fitCam([...corners, ...extra], 1.2);
}

/** Shift a camera so the framed point sits `dy` px below the frame centre (positive = lower). */
export function offsetCam(cam: Cam, dxPx: number, dyPx: number): Cam {
  const dLat = (dyPx / cam.scale) * RAD;
  const dLon = (dxPx / cam.scale) * RAD / Math.max(0.2, Math.cos((cam.lat * Math.PI) / 180));
  return { lon: round(cam.lon - dLon, 3), lat: round(Math.max(-80, Math.min(80, cam.lat + dLat)), 3), scale: cam.scale };
}

export const toPlace = (h: Pick<PlaceHit, 'name' | 'lon' | 'lat'>): Place => ({ name: h.name, lon: h.lon, lat: h.lat });

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
