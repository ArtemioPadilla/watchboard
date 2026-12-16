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

export const visible = (cam: Cam, lon: number, lat: number) =>
  geoDistance([cam.lon, cam.lat], [lon, lat]) < Math.PI / 2 - 0.05;

/**
 * Keyframes through one camera per slot: each slot holds its camera with a
 * slow push-in, and a move to a far place (over `hopDeg`) pulls back to the
 * globe mid-way, so the viewer sees where the story went.
 */
export const keysThrough = (cams: Cam[], starts: number[], opts: {hopDur?: number; hopDeg?: number; push?: number} = {}): Key[] => {
  const {hopDur = 1.3, hopDeg = 12, push = 1.06} = opts;
  const keys: Key[] = [{...cams[0], t: 0}];
  for (let i = 0; i < cams.length; i++) {
    const held = {...cams[i], scale: cams[i].scale * push};
    if (i > 0) {
      const from = keys[keys.length - 1];
      const far = geoDistance([from.lon, from.lat], [cams[i].lon, cams[i].lat]) * (180 / Math.PI) > hopDeg;
      const dur = Math.min(hopDur, Math.max(0.4, (starts[i + 1] - starts[i]) * 0.4));
      if (far) keys.push(...hop(from, cams[i], starts[i], dur, 520).slice(1));
      else keys.push({...from, t: starts[i]}, {...cams[i], t: starts[i] + dur * 0.8, ease: 'inOut'});
    }
    keys.push({...held, t: starts[i + 1], ease: 'linear'});
  }
  return keys;
};
