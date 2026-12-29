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
import { geoArea, geoBounds, geoCentroid, geoContains, geoDistance, geoInterpolate } from 'd3-geo';
import type { Feature, FeatureCollection } from 'geojson';
import { countriesNamed } from '../../../src/lib/event-places.js';
import { normalizeName, type Gazetteer, type GazetteerEntry } from '../../../src/lib/gazetteer.js';
import { makeProjection } from './camera.js';
import type { Cam, Place } from './types.js';

export interface PlaceHit {
  id: string;
  name: string;
  lon: number;
  lat: number;
  kind: GazetteerEntry['kind'];
  own: boolean;
  /** The story names no place and its topic has no home: no pin, no tint, the whole globe. */
  nowhere?: boolean;
}

/** An outlet named after a city is not a place ("told The New York Times"). */
const withoutOutlets = (text: string) => text.replace(/\b(?:New York (?:Times|Post)|Washington Post|Jerusalem Post|Times of (?:Israel|India|London)|Los Angeles Times|Moscow Times|Kyiv (?:Post|Independent)|South China Morning Post|Boston Globe|Chicago Tribune)\b/gi, ' ');

const RAD = 180 / Math.PI;

const KIND_RANK: Record<GazetteerEntry['kind'], number> = { point: 3, center: 2, country: 1 };

/** Title-case a gazetteer name for the screen ("deir mimas" stays as written when it has capitals). */
const display = (name: string) => (/[A-Z]/.test(name) ? name : name.replace(/\b\p{L}/gu, (c) => c.toUpperCase()));

/**
 * Every place named in `text`, deduplicated by name: the tracker's own
 * entries first, then the more specific kinds (a map point beats a country
 * centroid), then longer names. Ids are stable for one call (p1, p2, …).
 */
export function placesIn(text: string, slug: string, gz: Gazetteer, max = 12): PlaceHit[] {
  const hay = ` ${normalizeName(withoutOutlets(text))} `;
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

/**
 * Places the 1:110m shapes put in the wrong country: they have no Gaza Strip
 * (its points fell in Israel) and draw Crimea with Russia, against the UN
 * General Assembly's 68/262. West, south, east, north.
 */
const TERRITORIES: { box: [number, number, number, number]; name: string }[] = [
  { box: [34.2, 31.21, 34.57, 31.6], name: 'Palestine' },
  { box: [32.4, 44.3, 36.65, 46.1], name: 'Ukraine' },
];

/** "Red Sea", "Strait of Hormuz": no country to tint. */
export const isWater = (name: string) => /\b(sea|strait|straits|gulf|ocean|channel|canal)\b/i.test(name);

/** The country a point is in, by the shapes given (first match), else the nearest centroid within 2°. */
export function countryAt(lon: number, lat: number, ...layers: (FeatureCollection | null | undefined)[]): string | null {
  const known = TERRITORIES.find(({ box: [w, s, e, n] }) => lon >= w && lon <= e && lat >= s && lat <= n);
  if (known && featureByName(known.name, ...layers)) return known.name;
  for (const fc of layers) {
    if (!fc) continue;
    for (const f of fc.features) if (f.geometry && geoContains(f, [lon, lat])) return nameOf(f) || null;
  }
  // Coastal points (a port, an island) can fall just outside a simplified coastline: the nearest coast has them
  // (by the nearest centre, Istanbul was in Bulgaria).
  let best: { name: string; d: number } | null = null;
  for (const fc of layers) {
    if (!fc) continue;
    for (const f of fc.features) {
      if (!f.geometry) continue;
      const [[w, s], [e, n]] = geoBounds(f);
      if (w <= e && (lon < w - COAST_DEG || lon > e + COAST_DEG || lat < s - COAST_DEG || lat > n + COAST_DEG)) continue;
      const d = edgeDistance(f, lon, lat);
      if (d <= COAST_DEG && (!best || d < best.d)) best = { name: nameOf(f), d };
    }
    if (best) break;
  }
  return best?.name || null;
}

/** How far off a simplified coast a point may lie, in degrees. */
const COAST_DEG = 1;

/** A town on a border river falls on the wrong bank of these coarse shapes: Alberdi, Paraguay, was in Argentina. */
const BORDER_DEG = 0.6;
export function onBorderOf(country: string, lon: number, lat: number, world: FeatureCollection): boolean {
  const f = featureByName(country, world);
  return !!f && edgeDistance(f, lon, lat) <= BORDER_DEG;
}

/** Degrees from a point to the nearest border of a shape, on a local flat map. */
function edgeDistance(f: Feature, lon: number, lat: number): number {
  const g = f.geometry;
  const rings = g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
  const kx = Math.cos(lat / RAD);
  let best = Infinity;
  for (const r of rings) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = [(r[i - 1][0] - lon) * kx, r[i - 1][1] - lat];
    const [dx, dy] = [(r[i][0] - lon) * kx - ax, r[i][1] - lat - ay];
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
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

const regionNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
/** A country's English name from its code, also for those COUNTRY_NAMES lacks. */
const LABELS: Record<string, string> = { TR: 'Turkey', MM: 'Myanmar', CD: 'Democratic Republic of the Congo', CG: 'Republic of the Congo', CI: 'Ivory Coast', BA: 'Bosnia and Herzegovina', PS: 'Palestinian Territories', SB: 'Solomon Is.', TT: 'Trinidad and Tobago', FK: 'Falkland Is.' };
export const countryLabel = (code: string) => LABELS[code] ?? (/^[A-Z]{2}$/.test(code) ? regionNames.of(code) : undefined) ?? code;

/** The map's own name for a country name (exact, or through the alias table), or null. */
export function worldName(name: string, world: FeatureCollection): string | null {
  for (const n of [name, WORLD_ALIASES[name]]) if (n && featureByName(n, world)) return n;
  return null;
}

/** Countries a text names, at their centre: the gazetteer lists fewer than half of those on the map. */
export function countriesIn(text: string, world: FeatureCollection): PlaceHit[] {
  return [...countriesNamed(text)].flatMap((code) => {
    const name = worldName(countryLabel(code), world);
    const f = name ? featureByName(name, world) : null;
    if (!name || !f) return [];
    const [lon, lat] = geoCentroid(f);
    return [{ id: '', name, lon, lat, kind: 'country' as const, own: false }];
  });
}

/** "in Iraq", "into southern Lebanon": the text says it happened in that country, not that the country acted; so does "eastern Burkina Faso". */
const SIDE = '(?:north|south|east|west|northern|southern|eastern|western|central|(?:north|south)(?:east|west)(?:ern)?)';
const LOCATIVE = `(?:(?:in|into|inside|across|near)(?: (?:the|${SIDE}))*|${SIDE})`;

/**
 * "about 150 km south of Asunción" says how far it was from there: the
 * evacuation of Alberdi was pinned on Asunción on 2026-12-27. Closer than
 * FAR_KM the named town is still the best pin there is.
 */
const FAR_KM = 75;
const DISTANCE = /\b(\d[\d,]*)\s?(km|kilomet(?:er|re)s|miles)\s(?:\p{L}+\s)?(?:of|from)\s\p{Lu}[\p{L}'’-]*(?:\s\p{Lu}[\p{L}'’-]*)*/gu;
const withoutFarTowns = (text: string) =>
  text.replace(DISTANCE, (all, n: string, unit: string) => (Number(n.replace(/,/g, '')) * (unit === 'miles' ? 1.6 : 1) >= FAR_KM ? '' : all));

/**
 * Where an event happened, by whole words only ("Israeli shells" does not name
 * Israel): a place named in the title, then in the opening of the detail, then
 * one of the tracker's own places further down; the first named wins. A
 * country is only a place after a locative, since "Israel strikes" says who
 * acted and its pin would sit in the wrong country. Undefined rather than a
 * guess: on 2026-12-22 a shelling in Gaza City was pinned on Tel Aviv.
 */
export function whereItHappened(title: string, detail: string, places: PlaceHit[], world: FeatureCollection): PlaceHit | undefined {
  const isCountry = (p: PlaceHit) => p.kind === 'country' || worldName(p.name, world) !== null;
  const firstIn = (text: string, pool: PlaceHit[]): PlaceHit | undefined => {
    const hay = ` ${normalizeName(withoutFarTowns(withoutOutlets(text)))} `;
    return pool
      .map((p) => {
        const name = normalizeName(p.name);
        const at = isCountry(p) ? hay.search(new RegExp(` ${LOCATIVE} ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (?!state )`)) : hay.indexOf(` ${name} `);
        return { p, at: name ? at : -1 };
      })
      .filter((x) => x.at >= 0)
      .sort((a, b) => a.at - b.at)[0]?.p;
  };
  const cities = places.filter((p) => !isCountry(p));
  const countries = places.filter(isCountry);
  const own = cities.filter((p) => p.own);
  const opening = detail.slice(0, 300);
  // Further on a country is background: "prices rose since the war in Iran" put euro-zone inflation there.
  const firstSentence = opening.split(/(?<=[.!?])\s+(?=[A-Z])/)[0];
  const hit =
    firstIn(title, own) ?? firstIn(title, cities) ?? firstIn(opening, own) ?? firstIn(opening, cities) ??
    firstIn(title, countries) ?? firstIn(detail, own) ?? firstIn(firstSentence, countries);
  return hit && isCountry(hit) ? { ...hit, kind: 'country' } : hit;
}

/** Half the frame, in pixels, that the framed points may use (the rest is headline and captions). */
export const FRAME_HALF_PX = 300;
export const MIN_SCALE = 480;
export const MAX_SCALE = 24000;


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

/**
 * The widest a country is framed. One that spans more (the US with Alaska
 * and Hawaii, Russia across the antimeridian) is framed by its largest part,
 * the mainland: its full bounding box used to give the whole globe, and the
 * centroid alone a 1.2° close-up of the Pacific or Siberia.
 */
export const WIDE_COUNTRY_DEG = 24;

const cornersOf = (f: Feature): [number, number][] | null => {
  const [[w, s], [e, n]] = geoBounds(f);
  return w <= e ? [[w, s], [e, n], [w, n], [e, s]] : null;
};

/** A country's frame: its bounding box (a country centroid alone says nothing about size). */
export function fitFeature(f: Feature, extra: [number, number][] = []): Cam {
  const all = cornersOf(f);
  const tooWide = !all || fitCam(all, 1.2).scale < scaleForRadius(WIDE_COUNTRY_DEG);
  let core = f;
  if (tooWide && f.geometry?.type === 'MultiPolygon') {
    const parts = f.geometry.coordinates.map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates } }) as Feature);
    core = parts.reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a));
  }
  const corners = core === f ? all : cornersOf(core);
  if (!corners) return fitCam([geoCentroid(core) as [number, number], ...extra], WIDE_COUNTRY_DEG);
  return fitCam([...corners, ...extra], 1.2);
}

/** A story about a city still shows where the city is: at least this much around it. */
export const POINT_CONTEXT_DEG = 4.5;
/** A country frames whole up to this radius; past it (Saudi Arabia, Russia) a city story frames its region instead. */
export const COUNTRY_FRAME_MAX_DEG = 12;

/** The zoom at which `fitCam` frames a radius of `deg` degrees. */
export const scaleForRadius = (deg: number) => Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, FRAME_HALF_PX / Math.sin(Math.min(deg / RAD, Math.PI / 2 - 0.05)))));

/**
 * The brief's frame for one story with no arcs. A country or a tracker's
 * centre: the whole country. A city: its country with the city in it when the
 * country is small enough, else the region around the city; with no country,
 * the region. Never the 120 km close-up a single point used to get (Tehran,
 * Jeddah and the DR Congo filled the frame with one red colour on 2026-12-21).
 */
export function storyCam(place: { lon: number; lat: number; kind?: string }, country: Feature | null): Cam {
  const pt: [number, number] = [place.lon, place.lat];
  const region = fitCam([pt], POINT_CONTEXT_DEG);
  if (!country) return region;
  if (place.kind === 'country' || place.kind === 'center') return fitFeature(country);
  const whole = fitFeature(country, [pt]);
  return whole.scale >= scaleForRadius(COUNTRY_FRAME_MAX_DEG) ? whole : region;
}

/** Shift a camera so the framed point sits `dy` px below the frame centre (positive = lower). */
export function offsetCam(cam: Cam, dxPx: number, dyPx: number): Cam {
  const dLat = (dyPx / cam.scale) * RAD;
  const dLon = (dxPx / cam.scale) * RAD / Math.max(0.2, Math.cos((cam.lat * Math.PI) / 180));
  return { lon: round(cam.lon - dLon, 3), lat: round(Math.max(-80, Math.min(80, cam.lat + dLat)), 3), scale: cam.scale };
}

/**
 * The camera moved (and, only if its points span more than the band, pulled
 * back) so that every point is drawn between `top` and `bottom`, the part of
 * the frame no text covers; `cy` is where the centre is drawn. On 2026-12-25
 * the whole of Palestine was centred and Khan Younis, the place of the
 * strike, lay under the captions, so its pin was never seen.
 */
export function keepClear(cam: Cam, points: [number, number][], cy: number, top: number, bottom: number): Cam {
  const spread = (c: Cam) => {
    const ys = points.map((pt) => makeProjection(c, 540, cy)(pt)?.[1]).filter((y): y is number => y !== undefined);
    return ys.length ? { min: Math.min(...ys), max: Math.max(...ys) } : null;
  };
  let out = cam;
  // The globe is round: a shift of the centre moves a far point a little less, so it takes a few passes.
  for (let i = 0; i < 6; i++) {
    const y = spread(out);
    if (!y) return cam;
    if (y.max - y.min > bottom - top) {
      out = { ...out, scale: Math.max(MIN_SCALE, Math.floor((out.scale * (bottom - top)) / (y.max - y.min) * 0.99)) };
      continue;
    }
    const by = y.max > bottom ? bottom - y.max : y.min < top ? top - y.min : 0;
    if (Math.abs(by) < 1) break;
    out = offsetCam(out, 0, by);
  }
  return out;
}

export const toPlace = (h: Pick<PlaceHit, 'name' | 'lon' | 'lat'>): Place => ({ name: h.name, lon: h.lon, lat: h.lat });

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
