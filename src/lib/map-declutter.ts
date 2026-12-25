/**
 * map-declutter.ts — what a tracker map leaves out so the rest can be read
 * (plan F3), decided without Leaflet or Cesium:
 *
 *  - Labels never overlap. The label with the highest priority is placed
 *    first and one that would collide is left out, as Mapbox does with
 *    `symbol-sort-key` (priority: a base or a hand-flagged label, then
 *    tier, then recency). iran-conflict drew 98 permanent labels on top of
 *    one another.
 *  - Points that fall on (nearly) the same screen spot are one marker with
 *    a count, as Esri's point clustering does; it splits as you zoom in.
 *  - The first view frames where the points are, not the tracker's
 *    configured bounds, which had grown to take in every outlier (iran-
 *    conflict's ran from the Netherlands to Indonesia; 90 % of its points
 *    sit around the Gulf). The points left outside are counted on a chip.
 *
 * Screen positions use Web Mercator world pixels at a zoom: relative
 * positions do not change when the map pans, so both the clusters and the
 * labels are recomputed on zoom only.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

const TILE = 256;
const MAX_LAT = 85.05112878;

/** Web Mercator world pixel coordinates at `zoom` (Leaflet's `project`). */
export function worldPx(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const s = Math.sin((clamped * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale,
  };
}

// ── Labels ──────────────────────────────────────────────────────────

export interface LabelSubject {
  tier: number;
  date: string;
  base?: boolean;
  showLabel?: boolean;
}

/**
 * Higher goes first. A base or a label an editor flagged outranks any
 * tier; then tier 1 over 4; then the newest. `newest` is the ISO day of the
 * newest point, so the recency term does not depend on the clock.
 */
export function labelPriority(pt: LabelSubject, newest: string): number {
  const flagged = pt.base || pt.showLabel ? 10_000 : 0;
  const tier = (5 - Math.min(4, Math.max(1, pt.tier || 4))) * 1_000;
  const ageDays = Math.max(0, (Date.parse(newest) - Date.parse(pt.date)) / 86_400_000);
  const recency = Number.isFinite(ageDays) ? Math.max(0, 365 - Math.min(365, ageDays)) : 0;
  return flagged + tier + recency;
}

/** Longest permanent label, in characters; the full text stays on the card. */
export const LABEL_MAX_CHARS = 28;

/**
 * The text a permanent label shows: the place before a dash or colon
 * ("Natanz — Strike (Day 96)" → "Natanz"), without parentheses, cut at a
 * word with "…" past LABEL_MAX_CHARS. iran-conflict's flagged labels ran
 * to 80 characters and covered the Gulf.
 */
export function shortLabel(label: string, max = LABEL_MAX_CHARS): string {
  let s = label.split(/\s+[—–]\s+|:\s+/)[0];
  const bare = s.replace(/\s*\([^)]*\)/g, '').trim();
  if (bare) s = bare;
  return clipLabel(s, max);
}

/** Longest name the selected point's tag on the map shows; the card has the rest. */
export const SELECTED_LABEL_MAX_CHARS = 48;

/** `label` cut at a word to at most `max` characters, with an ellipsis when cut. */
export function clipLabel(label: string, max: number): string {
  const s = label.trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;&-]+$/, '')}…`;
}

/**
 * Rough pixel width of a one-line label at `fontPx` (the tooltips' 12 px).
 * `advance` is the mean width of a letter in ems: 0.57 covers nine in ten of
 * the corpus's 6,819 names in DM Sans (measured 2026-12-23); 0.6 is any mono.
 */
export function estimateLabelWidth(text: string, fontPx = 12, advance = 0.57): number {
  return Math.ceil(text.length * fontPx * advance) + 14;
}

export interface LabelCandidate {
  id: string;
  /** The anchor (the marker), in screen or world pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  priority: number;
  /** Gap between the anchor and the label's bottom edge (label sits above). */
  offset?: number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function labelBox(c: LabelCandidate): Box {
  const off = c.offset ?? 8;
  return { x0: c.x - c.w / 2, y0: c.y - off - c.h, x1: c.x + c.w / 2, y1: c.y - off };
}

function overlaps(a: Box, b: Box, pad: number): boolean {
  return a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;
}

/** A drawn marker a label must not cover; `id` is the point it draws. */
export interface Obstacle extends Box {
  id?: string;
}

/** The square a marker of radius `r` covers around (x, y). */
export function markerBox(x: number, y: number, r: number, id?: string): Obstacle {
  return { x0: x - r, y0: y - r, x1: x + r, y1: y + r, ...(id !== undefined ? { id } : {}) };
}

/**
 * The labels to show: highest priority first, each placed only if its box
 * clears every box already placed by `pad` pixels and covers no marker in
 * `obstacles` but its own (audit F5: a name drawn over another point hid
 * it). Ties keep input order. `always` ids (the selection) are placed first
 * whatever their priority, and over anything.
 */
export function placeLabels(
  cands: readonly LabelCandidate[],
  opts: { pad?: number; always?: ReadonlySet<string>; obstacles?: readonly Obstacle[] } = {},
): Set<string> {
  const pad = opts.pad ?? 3;
  const always = opts.always ?? new Set<string>();
  const obstacles = opts.obstacles ?? [];
  const order = cands
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Number(always.has(b.c.id)) - Number(always.has(a.c.id)) || b.c.priority - a.c.priority || a.i - b.i);
  const placed: Box[] = [];
  const out = new Set<string>();
  for (const { c } of order) {
    const box = labelBox(c);
    if (!always.has(c.id)) {
      if (placed.some(p => overlaps(box, p, pad))) continue;
      if (obstacles.some(o => o.id !== c.id && overlaps(box, o, 0))) continue;
    }
    placed.push(box);
    out.add(c.id);
  }
  return out;
}

// ── Clusters ────────────────────────────────────────────────────────

export interface PixelCluster<T> {
  /** The lead member's id. */
  id: string;
  lat: number;
  lon: number;
  /** The lead first, then by priority. */
  members: T[];
}

/**
 * Greedy clustering in screen space: the highest-priority point not yet
 * taken leads a cluster at its own position and takes every free point
 * within `radiusPx` of it at `zoom`.
 */
export function clusterByPixels<T extends LatLon & { id: string }>(
  items: readonly T[],
  zoom: number,
  radiusPx: number,
  priority: (item: T) => number = () => 0,
): PixelCluster<T>[] {
  const groups = clusterOnScreen(
    items.map(item => ({ item, ...worldPx(item.lat, item.lon, zoom), priority: priority(item) })),
    radiusPx,
  );
  return groups.map(members => ({ id: members[0].id, lat: members[0].lat, lon: members[0].lon, members }));
}

/** What a marker on a screen spot stands for: its number is of the window alone. */
export interface SpotCount<T> {
  /** Members the number counts: the window's, or all of them when none is in it. */
  counted: T[];
  /** Members from before the window, listed after those of it. */
  earlier: T[];
}

/**
 * The window's members of a group and the rest. With "7 days" chosen, the
 * bright marker of Hormuz said 35 with five of them of that week.
 */
export function countSpot<T>(members: readonly T[], inWindow: (item: T) => boolean): SpotCount<T> {
  const counted = members.filter(inWindow);
  if (counted.length === 0) return { counted: [...members], earlier: [] };
  return { counted, earlier: members.filter(m => !inWindow(m)) };
}

/** What the window holds leads its group: more than any `labelPriority`. */
export const IN_WINDOW_PRIORITY = 100_000;

/** Points closer than this on screen share one numbered marker, on the 2D map and the globe. */
export const CLUSTER_RADIUS_PX = 10;

/** Diameter of a numbered marker, in px. */
export function clusterMarkerSize(count: number): number {
  return count >= 100 ? 30 : count >= 10 ? 26 : 22;
}

/** An item already projected to the screen (the globe projects its own). */
export interface ScreenItem<T> { item: T; x: number; y: number; priority: number }

/**
 * The same greedy rule over projected positions: groups in order, each led
 * by its highest-priority item (ties keep the input order), a single item a
 * group of one. Used by the 2D map (clusterByPixels) and the 3D globe.
 */
export function clusterOnScreen<T>(items: readonly ScreenItem<T>[], radiusPx: number): T[][] {
  const order = items.map((it, i) => ({ ...it, i })).sort((a, b) => b.priority - a.priority || a.i - b.i);
  const taken = new Set<number>();
  const r2 = radiusPx * radiusPx;
  const out: T[][] = [];
  for (const seed of order) {
    if (taken.has(seed.i)) continue;
    taken.add(seed.i);
    const members = [seed.item];
    for (const other of order) {
      if (taken.has(other.i)) continue;
      const dx = other.x - seed.x;
      const dy = other.y - seed.y;
      if (dx * dx + dy * dy <= r2) {
        taken.add(other.i);
        members.push(other.item);
      }
    }
    out.push(members);
  }
  return out;
}

/**
 * The globe's spots: groups of two or more, led by what the window holds, and
 * how many of it each number counts (countSpot). A spot that counts one keeps
 * its leader's own mark.
 */
export function spotsOnScreen<T>(items: readonly ScreenItem<T>[], radiusPx: number, inWindow: (item: T) => boolean): (SpotCount<T> & { members: T[] })[] {
  const ranked = items.map(it => (inWindow(it.item) ? { ...it, priority: it.priority + IN_WINDOW_PRIORITY } : it));
  return clusterOnScreen(ranked, radiusPx).filter(g => g.length > 1).map(members => ({ members, ...countSpot(members, inWindow) }));
}

// ── First view ──────────────────────────────────────────────────────

export interface Bounds {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

export function boundsOf(points: readonly LatLon[]): Bounds | undefined {
  if (points.length === 0) return undefined;
  let latMin = Infinity, latMax = -Infinity, lonMin = Infinity, lonMax = -Infinity;
  for (const p of points) {
    if (p.lat < latMin) latMin = p.lat;
    if (p.lat > latMax) latMax = p.lat;
    if (p.lon < lonMin) lonMin = p.lon;
    if (p.lon > lonMax) lonMax = p.lon;
  }
  return { latMin, latMax, lonMin, lonMax };
}

export function contains(b: Bounds, p: LatLon): boolean {
  return p.lat >= b.latMin && p.lat <= b.latMax && p.lon >= b.lonMin && p.lon <= b.lonMax;
}

function quantile(sorted: readonly number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface Frame<T> {
  bounds: Bounds;
  /** Points the frame leaves out (outliers), in input order. */
  outside: T[];
}

/** Never frame tighter than this (degrees, ≈ 65 km): a city tracker still shows its surroundings. */
export const FRAME_MIN_SPAN = 0.6;
/** The core box grows by this share of its span on each side… */
export const FRAME_GROWTH = 0.75;
/** …and by at least this many degrees. */
export const FRAME_MIN_GROWTH = 2;
/** Leave out at most this share of the points; past it, frame them all. */
export const FRAME_MAX_OUTSIDE = 0.2;

/**
 * Where the first view should look. The core is the 10th–90th percentile
 * box of latitudes and longitudes; it grows by FRAME_GROWTH of its span (at
 * least FRAME_MIN_GROWTH degrees) on each side, and every point inside that
 * is framed. If the frame would
 * leave out more than FRAME_MAX_OUTSIDE of the points, or there are fewer
 * than 5, every point is framed. Falls back to `fallback` without points.
 */
export function frameForPoints<T extends LatLon>(points: readonly T[], fallback?: Bounds): Frame<T> | undefined {
  const all = boundsOf(points);
  if (!all) return fallback ? { bounds: fallback, outside: [] } : undefined;
  let framed: readonly T[] = points;
  let outside: T[] = [];
  if (points.length >= 5) {
    const lats = points.map(p => p.lat).sort((a, b) => a - b);
    const lons = points.map(p => p.lon).sort((a, b) => a - b);
    const core = {
      latMin: quantile(lats, 0.1), latMax: quantile(lats, 0.9),
      lonMin: quantile(lons, 0.1), lonMax: quantile(lons, 0.9),
    };
    const gLat = Math.max(FRAME_MIN_GROWTH, (core.latMax - core.latMin) * FRAME_GROWTH);
    const gLon = Math.max(FRAME_MIN_GROWTH, (core.lonMax - core.lonMin) * FRAME_GROWTH);
    const grown = { latMin: core.latMin - gLat, latMax: core.latMax + gLat, lonMin: core.lonMin - gLon, lonMax: core.lonMax + gLon };
    const inside = points.filter(p => contains(grown, p));
    const left = points.filter(p => !contains(grown, p));
    if (left.length <= points.length * FRAME_MAX_OUTSIDE) {
      framed = inside;
      outside = left;
    }
  }
  const b = boundsOf(framed)!;
  return { bounds: padBounds(b, FRAME_MIN_SPAN), outside };
}

/** Grows a box to at least `minSpan` degrees each way, around its centre, plus 8 % of padding. */
export function padBounds(b: Bounds, minSpan: number): Bounds {
  const cLat = (b.latMin + b.latMax) / 2;
  const cLon = (b.lonMin + b.lonMax) / 2;
  const hLat = Math.max(minSpan, b.latMax - b.latMin) * 0.54;
  const hLon = Math.max(minSpan, b.lonMax - b.lonMin) * 0.54;
  return {
    latMin: Math.max(-85, cLat - hLat), latMax: Math.min(85, cLat + hLat),
    lonMin: Math.max(-180, cLon - hLon), lonMax: Math.min(180, cLon + hLon),
  };
}
