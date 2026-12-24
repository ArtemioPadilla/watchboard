/**
 * tracker-static-map.ts — the card fallback map, drawn by us.
 *
 * A card without a usable event photo showed an OpenStreetMap tile (and, in
 * December 2026, OSM's "Access blocked" picture once the tile request lost
 * its Referer, #701). OSM's tile servers are a volunteer service whose usage
 * policy discourages this kind of hot-linking, and the tile is one 256 px
 * square at zoom 5, unrelated to the tracker's own map bounds. So the build
 * now draws one small SVG per tracker from the Natural Earth 1:110m country
 * shapes already served at /geo/countries-110m.json (public domain, the
 * file the globe uses): ocean, land, the tracker's country highlighted,
 * borders, and a marker in the tracker's colour at its map centre. About
 * 3–9 KB each (MAX_STATIC_MAP_BYTES is the test's ceiling), no third party.
 *
 * Pure: the caller passes the GeoJSON. Rendered by src/pages/maps/[tracker].svg.ts.
 */

export const STATIC_MAP_SIZE = 512;
/** The budget per map (scripts/ci/site-size.ts watches the whole site; ~140 maps stay under 2 MB). */
export const MAX_STATIC_MAP_BYTES = 15 * 1024;
/** Narrowest and widest view, in degrees of longitude: a city tracker still shows its region, a theatre-wide one is not a world map. */
export const MIN_SPAN_DEG = 16;
export const MAX_SPAN_DEG = 60;
const MAX_LAT = 80;

export interface StaticMapInput {
  center: { lat: number; lon: number };
  bounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  /** ISO 3166-1 alpha-2 of the tracker's country, highlighted. */
  country?: string;
  /** Marker colour (the tracker's `color`). */
  color?: string;
  /** false: no mark at the centre, for a page that puts its own (an event's place). */
  mark?: boolean;
}

type Ring = number[][];
interface Feature {
  properties?: { ISO_A2?: string; NAME?: string };
  geometry?: { type: string; coordinates: unknown };
}
export interface CountryCollection {
  features: Feature[];
}

const OCEAN = '#0b1626';
const LAND = '#1d2b3d';
const LAND_HIGHLIGHT = '#2c4058';
const BORDER = '#3a506b';
const DEFAULT_MARKER = '#e5a50a';

function clampLat(lat: number): number {
  return Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
}

function mercY(lat: number): number {
  const r = (clampLat(lat) * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + r / 2));
}

/** The view: centre and pixels per radian. */
export function viewFor(input: StaticMapInput): { lon0: number; y0: number; k: number } {
  const { center, bounds } = input;
  let spanLon = MIN_SPAN_DEG;
  let spanY = 0;
  if (bounds && Number.isFinite(bounds.lonMax - bounds.lonMin) && bounds.lonMax > bounds.lonMin && bounds.latMax > bounds.latMin) {
    spanLon = Math.min(MAX_SPAN_DEG, Math.max(MIN_SPAN_DEG, (bounds.lonMax - bounds.lonMin) * 1.1));
    spanY = Math.abs(mercY(bounds.latMax) - mercY(bounds.latMin)) * 1.1;
  }
  const spanX = (spanLon * Math.PI) / 180;
  // Never zoom out past the longitude span's equivalent: a tall country stays legible.
  const span = Math.min(Math.max(spanX, spanY), (MAX_SPAN_DEG * Math.PI) / 180);
  return { lon0: center.lon, y0: mercY(center.lat), k: STATIC_MAP_SIZE / span };
}

/** Longitude relative to the view centre, in (-180, 180]. */
function rel(lon: number, lon0: number): number {
  let d = lon - lon0;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

function project(ring: Ring, view: ReturnType<typeof viewFor>): Array<[number, number]> {
  const half = STATIC_MAP_SIZE / 2;
  const out: Array<[number, number]> = [];
  let prev: number | undefined;
  for (const [lon, lat] of ring) {
    let d = rel(lon, view.lon0);
    // Keep a ring continuous across the seam opposite the centre.
    if (prev !== undefined) {
      while (d - prev > 180) d -= 360;
      while (d - prev < -180) d += 360;
    }
    prev = d;
    out.push([half + ((d * Math.PI) / 180) * view.k, half - (mercY(lat) - view.y0) * view.k]);
  }
  return out;
}

/** Sutherland–Hodgman against the square [−m, S+m]²: the clip window is convex, so any polygon clips correctly. */
export function clipToSquare(pts: Array<[number, number]>, size = STATIC_MAP_SIZE, margin = 2): Array<[number, number]> {
  const lo = -margin;
  const hi = size + margin;
  const edges: Array<{ inside: (p: [number, number]) => boolean; cut: (a: [number, number], b: [number, number]) => [number, number] }> = [
    { inside: (p) => p[0] >= lo, cut: (a, b) => [lo, a[1] + ((b[1] - a[1]) * (lo - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[0] <= hi, cut: (a, b) => [hi, a[1] + ((b[1] - a[1]) * (hi - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[1] >= lo, cut: (a, b) => [a[0] + ((b[0] - a[0]) * (lo - a[1])) / (b[1] - a[1]), lo] },
    { inside: (p) => p[1] <= hi, cut: (a, b) => [a[0] + ((b[0] - a[0]) * (hi - a[1])) / (b[1] - a[1]), hi] },
  ];
  let out = pts;
  for (const e of edges) {
    if (!out.length) break;
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const cIn = e.inside(cur);
      const pIn = e.inside(prev);
      if (cIn) {
        if (!pIn) out.push(e.cut(prev, cur));
        out.push(cur);
      } else if (pIn) {
        out.push(e.cut(prev, cur));
      }
    }
  }
  return out;
}

function ringsOf(f: Feature): Ring[] {
  const g = f.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates as Ring[];
  if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).flat();
  return [];
}

/** Points closer than this to the last one kept are dropped: the 1:110m shapes are already coarse, and it halves the bytes of a 60° view. */
const MIN_STEP_PX = 2;

/** Path data for rings: integer pixels, relative steps, near-repeated points dropped, rings that vanish after clipping skipped. */
function pathOf(rings: Ring[], view: ReturnType<typeof viewFor>): string {
  const parts: string[] = [];
  for (const ring of rings) {
    const clipped = clipToSquare(project(ring, view));
    if (clipped.length < 3) continue;
    const xs = clipped.map((p) => p[0]);
    const ys = clipped.map((p) => p[1]);
    // Entirely on the margin (a polygon outside the view collapses onto the frame).
    if (Math.max(...xs) - Math.min(...xs) < 1 || Math.max(...ys) - Math.min(...ys) < 1) continue;
    let d = '';
    let lx = NaN;
    let ly = NaN;
    let n = 0;
    for (const [x, y] of clipped) {
      const rx = Math.round(x);
      const ry = Math.round(y);
      if (n > 0 && Math.abs(rx - lx) < MIN_STEP_PX && Math.abs(ry - ly) < MIN_STEP_PX) continue;
      // Relative steps after the first point: one or two digits instead of three.
      d += n === 0 ? `M${rx} ${ry}` : `l${rx - lx}${ry - ly < 0 ? '' : ' '}${ry - ly}`;
      lx = rx;
      ly = ry;
      n++;
    }
    if (n >= 3) parts.push(`${d}Z`);
  }
  return parts.join('');
}

function escapeAttr(s: string): string {
  return s.replace(/[^#a-zA-Z0-9(),.% -]/g, '');
}

/** The SVG for one tracker. */
export function renderStaticMap(input: StaticMapInput, countries: CountryCollection): string {
  const view = viewFor(input);
  const S = STATIC_MAP_SIZE;
  const others: Ring[] = [];
  const home: Ring[] = [];
  for (const f of countries.features) {
    if (f.properties?.ISO_A2 === 'AQ') continue; // encircles the pole: no ring of it is a polygon in this projection
    const rings = ringsOf(f);
    if (input.country && f.properties?.ISO_A2 === input.country.toUpperCase()) home.push(...rings);
    else others.push(...rings);
  }
  const color = /^#[0-9a-f]{3,8}$/i.test(input.color ?? '') ? input.color! : DEFAULT_MARKER;
  const cx = S / 2;
  const cy = S / 2;
  const land = pathOf(others, view);
  const homeD = pathOf(home, view);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">`,
    `<rect width="${S}" height="${S}" fill="${OCEAN}"/>`,
    land ? `<path d="${land}" fill="${LAND}" stroke="${BORDER}" stroke-width="1" stroke-linejoin="round"/>` : '',
    homeD ? `<path d="${homeD}" fill="${LAND_HIGHLIGHT}" stroke="${BORDER}" stroke-width="1.5" stroke-linejoin="round"/>` : '',
    ...(input.mark === false ? [] : [
      `<circle cx="${cx}" cy="${cy}" r="22" fill="${escapeAttr(color)}" fill-opacity="0.18"/>`,
      `<circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="${escapeAttr(color)}" stroke-width="3"/>`,
      `<circle cx="${cx}" cy="${cy}" r="5" fill="${escapeAttr(color)}"/>`,
    ]),
    '</svg>',
  ].join('');
}

export const WORLD_MAP = { width: 960, height: 400 } as const;

/** The whole inhabited world, flat, with a dot per topic: the home page's picture of the map. */
export function renderWorldMap(dots: ReadonlyArray<{ lat: number; lon: number; fresh?: boolean }>, countries: CountryCollection): string {
  const { width: W, height: H } = WORLD_MAP;
  const [top, bottom] = [74, -56];
  const at = (lon: number, lat: number): [number, number] => [((lon + 180) / 360) * W, ((top - lat) / (top - bottom)) * H];
  let land = '';
  for (const f of countries.features) for (const ring of ringsOf(f)) {
    let last: [number, number] | undefined;
    let d = '';
    for (const [lon, lat] of ring) {
      const p = at(lon, Math.max(bottom - 4, Math.min(top + 4, lat)));
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < MIN_STEP_PX) continue;
      d += `${last ? 'L' : 'M'}${Math.round(p[0])} ${Math.round(p[1])}`;
      last = p;
    }
    if (d.includes('L')) land += `${d}Z`;
  }
  const seen = new Set<string>();
  const marks = [...dots].sort((a, b) => Number(a.fresh ?? false) - Number(b.fresh ?? false)).map((dot) => {
    const [x, y] = at(dot.lon, dot.lat).map(Math.round);
    const key = `${x} ${y} ${dot.fresh}`;
    if (seen.has(key)) return '';
    seen.add(key);
    return dot.fresh
      ? `<circle cx="${x}" cy="${y}" r="9" fill="${DEFAULT_MARKER}" opacity=".22"/><circle cx="${x}" cy="${y}" r="3.5" fill="${DEFAULT_MARKER}"/>`
      : `<circle cx="${x}" cy="${y}" r="2.5" fill="${BORDER}"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${OCEAN}"/><path d="${land}" fill="${LAND}" stroke="${BORDER}" stroke-width=".6"/>${marks}</svg>`;
}
