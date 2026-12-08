/**
 * Pure helpers for the tracker globe's base geography (review 2026-12, F-06).
 *
 * The globe runs without a base imagery layer (Cesium's default is an Ion
 * asset that 401s here), so until now it was markers on a black sphere. The
 * coastlines and borders come from public/geo/countries-110m.json — Natural
 * Earth 1:110m admin-0, public domain, already shipped for the homepage globe
 * — drawn as outlines. No Cesium import here so this stays unit-testable.
 */

/** A ring as a flat [lon, lat, lon, lat, …] array. */
export type FlatRing = number[];

function isPosition(p: unknown): p is [number, number] {
  return Array.isArray(p) && p.length >= 2
    && typeof p[0] === 'number' && Number.isFinite(p[0]) && Math.abs(p[0]) <= 180
    && typeof p[1] === 'number' && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90;
}

function ringToFlat(ring: unknown): FlatRing | null {
  if (!Array.isArray(ring)) return null;
  const flat: number[] = [];
  for (const p of ring) {
    if (!isPosition(p)) continue;
    flat.push(p[0], p[1]);
  }
  return flat.length >= 4 ? flat : null;
}

/**
 * Every polygon ring (outer and holes) of every Polygon / MultiPolygon
 * feature, as flat lon/lat arrays. Malformed features and positions are
 * skipped rather than thrown on; a payload that is not a FeatureCollection
 * yields no rings.
 */
export function countryBorderRings(geojson: unknown): FlatRing[] {
  if (!geojson || typeof geojson !== 'object') return [];
  const features = (geojson as { type?: unknown; features?: unknown }).features;
  if ((geojson as { type?: unknown }).type !== 'FeatureCollection' || !Array.isArray(features)) return [];
  const rings: FlatRing[] = [];
  for (const f of features) {
    const g = (f as { geometry?: { type?: unknown; coordinates?: unknown } } | null)?.geometry;
    if (!g || !Array.isArray(g.coordinates)) continue;
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polygons) {
      if (!Array.isArray(poly)) continue;
      for (const ring of poly) {
        const flat = ringToFlat(ring);
        if (flat) rings.push(flat);
      }
    }
  }
  return rings;
}

/** Interleave a constant height: [lon, lat, …] → [lon, lat, h, …] for fromDegreesArrayHeights. */
export function withHeight(ring: FlatRing, heightM: number): number[] {
  const out: number[] = new Array((ring.length / 2) * 3);
  for (let i = 0, j = 0; i < ring.length; i += 2, j += 3) {
    out[j] = ring[i];
    out[j + 1] = ring[i + 1];
    out[j + 2] = heightM;
  }
  return out;
}
