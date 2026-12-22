import {geoInterpolate, geoOrthographic, geoDistance, type GeoProjection} from 'd3-geo';
import {Easing, interpolate} from 'remotion';

export type Cam = {lon: number; lat: number; scale: number};
export type Key = Cam & {t: number; ease?: 'inOut' | 'out' | 'linear'};

const EASE = {
  inOut: Easing.bezier(0.65, 0, 0.35, 1),
  out: Easing.bezier(0.16, 1, 0.3, 1),
  linear: (x: number) => x,
};

/** Camera at time t (seconds) along keyframes: great-circle position, log-scale zoom. */
export const camAt = (keys: Key[], t: number): Cam => {
  if (t <= keys[0].t) return keys[0];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t <= b.t) {
      const raw = (t - a.t) / Math.max(0.0001, b.t - a.t);
      const p = EASE[b.ease ?? 'inOut'](Math.min(1, Math.max(0, raw)));
      const [lon, lat] = geoInterpolate([a.lon, a.lat], [b.lon, b.lat])(p);
      const scale = Math.exp(interpolate(p, [0, 1], [Math.log(a.scale), Math.log(b.scale)]));
      return {lon, lat, scale};
    }
  }
  return keys[keys.length - 1];
};

/** A hop between two places that pulls back to the globe mid-way. */
export const hop = (from: Cam, to: Cam, t0: number, dur: number, outScale = 520): Key[] => {
  const mid = geoInterpolate([from.lon, from.lat], [to.lon, to.lat])(0.5);
  return [
    {...from, t: t0},
    {lon: mid[0], lat: mid[1], scale: Math.min(outScale, from.scale, to.scale), t: t0 + dur * 0.5, ease: 'inOut'},
    {...to, t: t0 + dur, ease: 'out'},
  ];
};

export const makeProjection = (cam: Cam, cx: number, cy: number): GeoProjection =>
  geoOrthographic()
    .rotate([-cam.lon, -cam.lat])
    .scale(cam.scale)
    .translate([cx, cy])
    .clipAngle(90)
    .precision(0.3);

/** The lon/lat box (west, south, east, north) a camera shows on the 1080×1920 frame, grown by `margin`. */
export const viewBox = (cam: Cam, margin = 1): [number, number, number, number] => {
  const halfW = Math.asin(Math.min(1, (540 * margin) / cam.scale)) * (180 / Math.PI);
  const halfH = Math.asin(Math.min(1, (960 * margin) / cam.scale)) * (180 / Math.PI);
  const cos = Math.max(0.2, Math.cos((cam.lat * Math.PI) / 180));
  return [cam.lon - halfW / cos, Math.max(-89, cam.lat - halfH), cam.lon + halfW / cos, Math.min(89, cam.lat + halfH)];
};

/**
 * How much of a detailed crop (geo-crop.ts) may show: 1 while the view stays
 * inside its box, 0 once the view spills past it by 3 % of the view's size.
 * The crop is cut for the framings the camera holds, and its land is lighter
 * than the world's, so a wider frame (the opening zoom, a context beat) would
 * show its rectangle: it gets the world outlines alone, and the detail fades
 * in as the camera closes in.
 */
export const detailCover = (cam: Cam, bbox: [number, number, number, number]): number => {
  const v = viewBox(cam);
  const w = v[2] - v[0];
  const h = v[3] - v[1];
  const spill = Math.max(0, (bbox[0] - v[0]) / w, (v[2] - bbox[2]) / w, (bbox[1] - v[1]) / h, (v[3] - bbox[3]) / h);
  return Math.max(0, Math.min(1, 1 - spill / 0.03));
};

/** The detailed area to draw under a camera: the one that covers its view best, the smaller (finer) one on a tie. */
export const regionUnder = <R extends {bbox?: [number, number, number, number]}>(cam: Cam, regions: R[]): {region: R; cover: number} | null => {
  const size = (r: R) => (r.bbox ? (r.bbox[2] - r.bbox[0]) * (r.bbox[3] - r.bbox[1]) : Infinity);
  let best: {region: R; cover: number} | null = null;
  for (const region of regions) {
    const cover = region.bbox ? detailCover(cam, region.bbox) : 1;
    if (cover > 0 && (!best || cover > best.cover || (cover === best.cover && size(region) < size(best.region)))) best = {region, cover};
  }
  return best;
};

export const visible = (cam: Cam, lon: number, lat: number) =>
  geoDistance([cam.lon, cam.lat], [lon, lat]) < Math.PI / 2 - 0.05;

/** A context beat: the slot opens twice as wide, then pushes into its own framing over `dur` seconds. `before`/`after`: seconds the arrival and the pushed-in framing are held. */
export const BEAT = {wide: 0.5, dur: 1.0, before: 1.6, after: 1.4} as const;

/** The frame a slot opens on before its context beat: the place among its neighbours. */
export const contextCam = (c: Cam): Cam => ({...c, scale: c.scale * BEAT.wide});

/**
 * When slot [start, end) takes its context beat, asked for at `at`: moved
 * into the window where it fits — late enough that the arrival has landed
 * and been seen, early enough that the framing it pushes into is held before
 * the next slot — or null when the slot is too short for one.
 */
export const beatTime = (at: number | null | undefined, start: number, end: number, arrive: number): number | null => {
  if (typeof at !== 'number') return null;
  const lo = start + arrive + BEAT.before;
  const hi = end - BEAT.dur - BEAT.after;
  return lo > hi ? null : Math.min(hi, Math.max(lo, at));
};

/**
 * Keyframes through one camera per slot: each slot holds its camera with a
 * slow push-in, and a move to a far place (over `hopDeg`) pulls back to the
 * globe mid-way, so the viewer sees where the story went.
 *
 * `beats[i]` (moved to where it fits, `beatTime`) splits slot i in two: it arrives on
 * a context frame twice as wide (`contextCam`), holds it,
 * and at that time pushes into its own framing — a second movement inside
 * the slot instead of one framing held for the whole voice (the explainer
 * rule: every zoom starts from a context frame both views share).
 */
export const keysThrough = (cams: Cam[], starts: number[], opts: {hopDur?: number; hopDeg?: number; push?: number; beats?: (number | null | undefined)[]} = {}): Key[] => {
  const {hopDur = 1.3, hopDeg = 12, push = 1.06, beats = []} = opts;
  const arriveOf = (i: number) => (i === 0 ? 0 : Math.min(hopDur, Math.max(0.4, (starts[i + 1] - starts[i]) * 0.4)));
  const beatOf = (i: number) => beatTime(beats[i], starts[i], starts[i + 1], arriveOf(i));
  const wideOf = (i: number): Cam => (beatOf(i) === null ? cams[i] : contextCam(cams[i]));
  const keys: Key[] = [{...wideOf(0), t: 0}];
  for (let i = 0; i < cams.length; i++) {
    const held = {...cams[i], scale: cams[i].scale * push};
    const first = wideOf(i);
    if (i > 0) {
      const from = keys[keys.length - 1];
      const far = geoDistance([from.lon, from.lat], [first.lon, first.lat]) * (180 / Math.PI) > hopDeg;
      const dur = arriveOf(i);
      if (far) keys.push(...hop(from, first, starts[i], dur, 520).slice(1));
      else keys.push({...from, t: starts[i]}, {...first, t: starts[i] + dur * 0.8, ease: 'inOut'});
    }
    const b = beatOf(i);
    if (b !== null) {
      // Hold the context with a slight drift, then push into the slot's own framing.
      keys.push({...first, scale: first.scale * 1.03, t: b, ease: 'linear'}, {...cams[i], t: b + BEAT.dur, ease: 'inOut'});
    }
    keys.push({...held, t: starts[i + 1], ease: 'linear'});
  }
  return keys;
};
