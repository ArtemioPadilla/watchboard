/**
 * country-at.ts — which countries a point is in or next to, from the Natural
 * Earth 1:110m shapes in public/geo/countries-110m.json. The shapes are
 * coarse and lack the smallest states, so the answer is a set: every country
 * within `reach` degrees. Pure; the caller passes the file's content.
 */
import type { CountryCollection } from './tracker-static-map';

type Ring = number[][];
interface Shape { code: string; box: [number, number, number, number]; rings: Ring[] }

const shapesOf = new WeakMap<CountryCollection, Shape[]>();

/** Natural Earth leaves these without a code ("-99"). */
const CODES: Record<string, string> = { France: 'FR', Norway: 'NO', Kosovo: 'XK', Somaliland: 'SO', 'N. Cyprus': 'CY', Taiwan: 'TW' };

function shapes(world: CountryCollection): Shape[] {
  let out = shapesOf.get(world);
  if (out) return out;
  out = world.features.flatMap((f) => {
    const g = f.geometry;
    const rings = !g ? [] : g.type === 'Polygon' ? (g.coordinates as Ring[]) : g.type === 'MultiPolygon' ? (g.coordinates as Ring[][]).flat() : [];
    const iso = f.properties?.ISO_A2 ?? '';
    const code = /^[A-Z]{2}$/.test(iso) ? iso : CODES[f.properties?.NAME ?? ''];
    if (!code || !rings.length) return [];
    const xs = rings.flat().map((p) => p[0]);
    const ys = rings.flat().map((p) => p[1]);
    return [{ code, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as Shape['box'], rings }];
  });
  shapesOf.set(world, out);
  return out;
}

/** Even-odd over all the rings: a hole (Lesotho in South Africa) is outside. */
function inside(rings: Ring[], x: number, y: number): boolean {
  let odd = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    }
  }
  return odd;
}

function edgeWithin(rings: Ring[], x: number, y: number, reach: number): boolean {
  const kx = Math.cos((y * Math.PI) / 180);
  for (const r of rings) {
    for (let i = 1; i < r.length; i++) {
      const ax = (r[i - 1][0] - x) * kx, ay = r[i - 1][1] - y;
      const bx = (r[i][0] - x) * kx, by = r[i][1] - y;
      const dx = bx - ax, dy = by - ay;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      if (Math.hypot(ax + t * dx, ay + t * dy) <= reach) return true;
    }
  }
  return false;
}

/** ISO codes of the countries that hold the point or lie within `reach` degrees (0.3 ≈ 33 km). */
export function countriesAt(world: CountryCollection, lat: number, lon: number, reach = 0.3): Set<string> {
  const out = new Set<string>();
  for (const s of shapes(world)) {
    const [x0, y0, x1, y1] = s.box;
    const m = reach / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    if (lon < x0 - m || lon > x1 + m || lat < y0 - reach || lat > y1 + reach) continue;
    if (inside(s.rings, lon, lat) || edgeWithin(s.rings, lon, lat, reach)) out.add(s.code);
  }
  return out;
}
