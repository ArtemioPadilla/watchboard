/**
 * Detailed coastlines for close-ups: Natural Earth 1:10m (public domain),
 * cropped to the area each video zooms into. The world view uses the 1:110m
 * shapes bundled in geo/world-110m.json; past a zoom of ~1,400 px radius the
 * 110m outline of Lebanon is a triangle, so MapView fades in these instead.
 *
 * CI downloads the two 10m files from a pinned Natural Earth release and
 * checks their sha256 (NATURAL_EARTH below); without them the video renders
 * on the 110m shapes alone, coarser but never wrong.
 *
 * Rings are clipped to the crop box (Sutherland–Hodgman), simplified
 * (Douglas–Peucker at about one pixel of the deepest zoom), rounded to 2 or 3
 * decimals and re-oriented to d3-geo's convention (exterior clockwise), or
 * d3 fills the whole sphere instead of the country.
 */
import { readFileSync } from 'node:fs';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import type { Cam } from './types.js';
import { viewBox } from './camera.js';

export const NATURAL_EARTH = {
  release: 'v5.1.2',
  countries: {
    file: 'ne_10m_admin_0_countries.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries.geojson',
    sha256: '239eec57ac17f100a11e2536cffc56752c318b50ae765b0918ff7aab4ce8f255',
  },
  rivers: {
    file: 'ne_10m_rivers_lake_centerlines.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_rivers_lake_centerlines.geojson',
    sha256: 'bb854a900ecbd3b408df46d5e16e3e0f974ba55993f9d8b5c26e855273c0905a',
  },
} as const;

export type BBox = [number, number, number, number]; // west, south, east, north

/** Below this radius MapView shows the 110m world only; no crop needed. */
export const DETAIL_SCALE = 1400;

/** The lon/lat box a camera shows on a 1080×1920 frame (with a margin), or null at globe zoom. */
export function camBox(cam: Cam, margin = 1.25): BBox | null {
  if (cam.scale < DETAIL_SCALE) return null;
  return viewBox(cam, margin);
}

export const unionBox = (a: BBox, b: BBox): BBox => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

const boxArea = (b: BBox) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);

/** Merge only when the merged area is no bigger than its parts together, and their zooms are close. */
export const MERGE = { waste: 1, zoom: 1.5 };

/**
 * Group camera boxes into regions. Two merge only when one area costs about
 * what the two would, at a similar zoom: every point of a region is cut at
 * its deepest zoom, so merging a city with the continent next to it wrote the
 * whole continent at street detail (the 2026-12-21 brief: one region from
 * Yemen to Ukraine, 779 KB of plan.json in every render page).
 */
export function regionsFor(cams: Cam[]): { bbox: BBox; scale: number }[] {
  // `parts`: the summed area of the boxes merged so far, so waste cannot build up merge by merge.
  const out: { bbox: BBox; scale: number; parts: number }[] = [];
  for (const cam of cams) {
    const box = camBox(cam);
    if (!box) continue;
    let cur = { bbox: box, scale: cam.scale, parts: boxArea(box) };
    // A merge can make the result fit another region: repeat until none does.
    for (;;) {
      const k = out.findIndex((r) => {
        const zoom = Math.max(r.scale, cur.scale) / Math.min(r.scale, cur.scale);
        return zoom <= MERGE.zoom && boxArea(unionBox(r.bbox, cur.bbox)) <= MERGE.waste * (r.parts + cur.parts);
      });
      if (k < 0) break;
      const [r] = out.splice(k, 1);
      cur = { bbox: unionBox(r.bbox, cur.bbox), scale: Math.max(r.scale, cur.scale), parts: r.parts + cur.parts };
    }
    out.push(cur);
  }
  return out.map(({ bbox, scale }) => ({ bbox, scale }));
}

type Pt = [number, number];

const area = (r: Pt[]) => {
  let s = 0;
  for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return s / 2;
};

/** d3-geo: exterior rings clockwise (negative shoelace with y up), holes counter-clockwise. */
export function orient(ring: Pt[], exterior: boolean): Pt[] {
  const a = area(ring);
  return (exterior && a > 0) || (!exterior && a < 0) ? [...ring].reverse() : ring;
}

export function clipRing(ring: Pt[], b: BBox): Pt[] | null {
  const [x0, y0, x1, y1] = b;
  const clip = (pts: Pt[], inside: (p: Pt) => boolean, inter: (p: Pt, q: Pt) => Pt) => {
    const out: Pt[] = [];
    if (!pts.length) return out;
    let prev = pts[pts.length - 1];
    for (const cur of pts) {
      if (inside(cur)) {
        if (!inside(prev)) out.push(inter(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(inter(prev, cur));
      prev = cur;
    }
    return out;
  };
  const ix = (p: Pt, q: Pt, x: number): Pt => [x, p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1])];
  const iy = (p: Pt, q: Pt, y: number): Pt => [p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]), y];
  let pts = ring.slice(0, -1);
  pts = clip(pts, (p) => p[0] >= x0, (p, q) => ix(p, q, x0));
  pts = clip(pts, (p) => p[0] <= x1, (p, q) => ix(p, q, x1));
  pts = clip(pts, (p) => p[1] >= y0, (p, q) => iy(p, q, y0));
  pts = clip(pts, (p) => p[1] <= y1, (p, q) => iy(p, q, y1));
  if (pts.length < 3) return null;
  return [...pts, pts[0]];
}

/** Douglas–Peucker on an open or closed line, tolerance in degrees. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 4 || tol <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let bestD = tol;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      // A closed ring starts and ends on the same point: measure from that point, not from a zero-length line.
      const d = len < 1e-12 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const round = (r: Pt[], d: number): Pt[] => {
  const k = 10 ** d;
  const out: Pt[] = [];
  for (const p of r) {
    const q: Pt = [Math.round(p[0] * k) / k, Math.round(p[1] * k) / k];
    const last = out[out.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q);
  }
  return out;
};

const hits = (ring: Position[], b: BBox) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of ring) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return !(maxX < b[0] || minX > b[2] || maxY < b[1] || minY > b[3]);
};

const polygonsOf = (g: Geometry | null): Position[][][] =>
  !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];

/** About one pixel at the region's deepest zoom, in degrees (borders are drawn 1.4-2.2 px wide). */
export const toleranceFor = (scale: number) => (1.2 / scale) * (180 / Math.PI);
/** Decimals that keep the rounding well under the tolerance: 0.01° is 0.4 px at zoom 2,300. */
export const decimalsFor = (tol: number) => (tol > 0.025 ? 2 : 3);
/** An island smaller than ~3 px each way is a dot of border colour: not worth its points. */
const tooSmall = (r: Pt[], tol: number) => {
  const xs = r.map((p) => p[0]);
  const ys = r.map((p) => p[1]);
  return Math.max(...xs) - Math.min(...xs) < tol * 2.5 && Math.max(...ys) - Math.min(...ys) < tol * 2.5;
};

export function cropCountries(src: FeatureCollection, b: BBox, tol: number): FeatureCollection {
  const features: Feature[] = [];
  for (const f of src.features) {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const name = String(props.NAME ?? props.name ?? props.ADMIN ?? '');
    const out: Pt[][][] = [];
    for (const poly of polygonsOf(f.geometry)) {
      if (!poly[0] || !hits(poly[0], b)) continue;
      const rings: Pt[][] = [];
      poly.forEach((ring, i) => {
        const c = clipRing(ring as Pt[], b);
        if (!c) return;
        const r = round(simplify(c, tol), decimalsFor(tol));
        if (r.length < 4 || tooSmall(r, tol)) return;
        rings.push(orient(r, i === 0));
      });
      if (rings.length) out.push(rings);
    }
    if (out.length) features.push({ type: 'Feature', properties: { name }, geometry: { type: 'MultiPolygon', coordinates: out } });
  }
  return { type: 'FeatureCollection', features };
}

/** Rivers inside the box, the major ones only (Natural Earth scalerank ≤ maxRank). */
export function cropRivers(src: FeatureCollection, b: BBox, tol: number, maxRank = 7): FeatureCollection {
  const features: Feature[] = [];
  for (const f of src.features) {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    if (Number(props.scalerank ?? 99) > maxRank) continue;
    const g = f.geometry;
    const lines = !g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    const keep: Pt[][] = [];
    for (const l of lines) {
      // Keep the runs of points inside the box (a river leaving it is cut, not closed).
      let run: Pt[] = [];
      for (const p of l as Pt[]) {
        const inside = p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
        if (inside) run.push(p);
        else if (run.length) {
          if (run.length >= 2) keep.push(round(simplify(run, tol), decimalsFor(tol)));
          run = [];
        }
      }
      if (run.length >= 2) keep.push(round(simplify(run, tol), decimalsFor(tol)));
    }
    const good = keep.filter((l) => l.length >= 2);
    if (good.length) features.push({ type: 'Feature', properties: { name: String(props.name ?? '') }, geometry: { type: 'MultiLineString', coordinates: good } });
  }
  return { type: 'FeatureCollection', features };
}

export interface GeoSources {
  countries: FeatureCollection | null;
  rivers: FeatureCollection | null;
}

export function loadGeoSources(dir: string | undefined): GeoSources {
  const read = (f: string): FeatureCollection | null => {
    if (!dir) return null;
    try {
      return JSON.parse(readFileSync(`${dir.replace(/\/$/, '')}/${f}`, 'utf8')) as FeatureCollection;
    } catch {
      return null;
    }
  };
  return { countries: read(NATURAL_EARTH.countries.file), rivers: read(NATURAL_EARTH.rivers.file) };
}

/** The regions a plan's cameras need, cropped. Empty when no camera zooms in or the 10m files are absent. */
export function cropForCams(cams: Cam[], src: GeoSources) {
  if (!src.countries) return [];
  return regionsFor(cams).map((r) => {
    const tol = toleranceFor(r.scale);
    return {
      bbox: r.bbox,
      countries: cropCountries(src.countries!, r.bbox, tol),
      ...(src.rivers ? { rivers: cropRivers(src.rivers, r.bbox, tol) } : {}),
    };
  });
}
