/**
 * country-names-in-view.ts — a name for each country on the screen, put
 * where the reader sees the country (plan 3.5).
 *
 * The 2D map has names from its tiles; the globe draws its own coastlines
 * and had none, so a close view of a strait was lines nobody could place. A
 * name at the country's centre does not help there: Iran's is off the
 * screen at Hormuz. This lays a grid over the view and names each country at
 * the grid point deepest inside its visible part.
 */
export interface CountryShape {
  code: string;
  name: string;
  /** Rings of [lon, lat]; holes included (even-odd rule). */
  rings: readonly (readonly (readonly number[])[])[];
  bbox: readonly number[];
}

/** Degrees; `east` < `west` when the view crosses the antimeridian. */
export interface ViewRect { west: number; south: number; east: number; north: number }

export interface PlacedName { code: string; name: string; lon: number; lat: number; size: number }

const COLS = 32;
const ROWS = 18;

/** The countries of a Natural Earth GeoJSON. */
export function countryShapes(geojson: unknown): CountryShape[] {
  type Ring = number[][];
  const features = (geojson as { features?: { properties: { ISO_A2: string; NAME: string }; bbox?: number[]; geometry: { type: string; coordinates: unknown } }[] }).features ?? [];
  return features.map(f => {
    const rings = f.geometry.type === 'Polygon' ? (f.geometry.coordinates as Ring[]) : (f.geometry.coordinates as Ring[][]).flat();
    const lons = rings.flat().map(p => p[0]);
    const lats = rings.flat().map(p => p[1]);
    return {
      code: f.properties.ISO_A2,
      name: f.properties.NAME,
      rings,
      bbox: f.bbox ?? [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
    };
  });
}

function inside(shape: CountryShape, lon: number, lat: number): boolean {
  const [w, s, e, n] = shape.bbox;
  if (lon < w || lon > e || lat < s || lat > n) return false;
  let hit = false;
  for (const ring of shape.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
    }
  }
  return hit;
}

/** One name per country with at least `minCells` of the grid's points, the largest on screen first. */
export function countryNamesInView(shapes: readonly CountryShape[], view: ViewRect, minCells = 3): PlacedName[] {
  const width = view.east > view.west ? view.east - view.west : view.east - view.west + 360;
  const at = (c: number, r: number) => {
    const lon = view.west + ((c + 0.5) / COLS) * width;
    return { lon: lon > 180 ? lon - 360 : lon, lat: view.south + ((r + 0.5) / ROWS) * (view.north - view.south) };
  };
  const owner = Array.from({ length: ROWS * COLS }, (_, i) => {
    const p = at(i % COLS, Math.floor(i / COLS));
    return shapes.findIndex(s => inside(s, p.lon, p.lat));
  });
  const cells = new Map<number, number[]>();
  owner.forEach((o, i) => { if (o >= 0) cells.set(o, [...(cells.get(o) ?? []), i]); });

  /** Steps from this cell to the nearest one that is not the country's, or to the edge. */
  const depth = (i: number) => {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    for (let d = 1; ; d++) {
      for (let dr = -d; dr <= d; dr++) {
        for (let dc = -d; dc <= d; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== d) continue;
          const [rr, cc] = [r + dr, c + dc];
          if (rr < 0 || cc < 0 || rr >= ROWS || cc >= COLS || owner[rr * COLS + cc] !== owner[i]) return d;
        }
      }
    }
  };

  return [...cells]
    .filter(([, list]) => list.length >= minCells)
    .map(([o, list]) => {
      const mean = { c: 0, r: 0 };
      for (const i of list) { mean.c += (i % COLS) / list.length; mean.r += Math.floor(i / COLS) / list.length; }
      const best = list
        .map(i => ({ i, d: depth(i), off: Math.hypot((i % COLS) - mean.c, Math.floor(i / COLS) - mean.r) }))
        .sort((a, b) => b.d - a.d || a.off - b.off)[0];
      const p = at(best.i % COLS, Math.floor(best.i / COLS));
      return { code: shapes[o].code, name: shapes[o].name, ...p, size: list.length };
    })
    .sort((a, b) => b.size - a.size);
}
