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
