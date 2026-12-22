import React, {useMemo} from 'react';
import {AbsoluteFill, interpolate} from 'remotion';
import {geoGraticule10, geoPath, type GeoProjection} from 'd3-geo';
import type {FeatureCollection} from 'geojson';
import world from './geo/world-110m.json';
import {C, H, W} from './theme';
import {detailCover, makeProjection, type Cam} from './camera';

/** Detailed shapes of one area (geo-crop.ts); `bbox` is west, south, east, north. */
export type Region = {bbox?: [number, number, number, number]; countries: FeatureCollection; rivers?: FeatureCollection};

type Props = {
  cam: Cam;
  cx?: number;
  cy?: number;
  /** Every detailed area of the video; the ones around the camera are drawn. */
  regions?: Region[];
  focus?: string[];
  focusAmount?: number;
  highlights?: {name: string; color: string; amount: number}[];
  dim?: number;
  svg?: (p: GeoProjection) => React.ReactNode;
  html?: (p: GeoProjection) => React.ReactNode;
};

const graticule = geoGraticule10();
const WORLD = world as unknown as FeatureCollection;

export const MapView: React.FC<Props> = ({cam, cx = W / 2, cy = H * 0.47, regions = [], focus = [], focusAmount = 1, highlights = [], dim = 0, svg, html}) => {
  const projection = useMemo(() => makeProjection(cam, cx, cy), [cam.lon, cam.lat, cam.scale, cx, cy]);
  const path = geoPath(projection);
  // The detailed area the camera is over (its box, with a margin), if any.
  const region = regions.find((r) => !r.bbox || (cam.lon >= r.bbox[0] - 3 && cam.lon <= r.bbox[2] + 3 && cam.lat >= r.bbox[1] - 3 && cam.lat <= r.bbox[3] + 3));
  // Detailed regional coastlines fade in once the globe is zoomed past ~1,400 px radius,
  // and only while the view stays inside the area they were cut for (no crop edge in a wider frame).
  const detail = region ? interpolate(cam.scale, [1400, 2600], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}) * (region.bbox ? detailCover(cam, region.bbox) : 1) : 0;
  const sphere = path({type: 'Sphere'}) ?? '';
  const isFocus = (name: string) => focus.includes(name);
  const hl = (name: string) => highlights.find((h) => h.name === name && h.amount > 0);
  const focusFill = (name: string, base: string) => {
    const h = hl(name);
    if (h) return mix(isFocus(name) ? mix(base, C.focus, focusAmount) : base, mix(base, h.color, 0.5), h.amount);
    return isFocus(name) ? mix(base, C.focus, focusAmount) : base;
  };
  const strokeW = interpolate(cam.scale, [400, 4000, 30000], [0.8, 1.4, 2.2], {extrapolateRight: 'clamp'});

  return (
    <AbsoluteFill style={{backgroundColor: C.bg}}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <radialGradient id="glow" cx="50%" cy="50%" r="50%">
            <stop offset="80%" stopColor="#1B3B66" stopOpacity={0.35} />
            <stop offset="100%" stopColor="#1B3B66" stopOpacity={0} />
          </radialGradient>
          <radialGradient id="sea" cx="40%" cy="35%" r="75%">
            <stop offset="0%" stopColor={C.oceanEdge} />
            <stop offset="100%" stopColor={C.ocean} />
          </radialGradient>
        </defs>
        {cam.scale < 2000 ? <circle cx={cx} cy={cy} r={cam.scale * 1.12} fill="url(#glow)" /> : null}
        <path d={sphere} fill="url(#sea)" />
        <path d={path(graticule) ?? ''} fill="none" stroke="#1A2A40" strokeWidth={0.8} opacity={interpolate(cam.scale, [400, 3000], [0.8, 0.25], {extrapolateRight: 'clamp'})} />
        <g opacity={1 - detail * 0.999}>
          {WORLD.features.map((f, i) => {
            const name = String((f.properties as {name?: string})?.name ?? '');
            return <path key={i} d={path(f) ?? ''} fill={focusFill(name, C.land)} stroke={hl(name) ? mix(C.border, hl(name)!.color, hl(name)!.amount) : isFocus(name) ? mix(C.border, C.focusStroke, focusAmount) : C.border} strokeWidth={isFocus(name) || hl(name) ? strokeW * 1.6 : strokeW * 0.7} />;
          })}
        </g>
        {region && detail > 0 ? (
          <g opacity={detail}>
            {region.countries.features.map((f, i) => {
              const name = String((f.properties as {name?: string})?.name ?? '');
              return <path key={i} d={path(f) ?? ''} fill={focusFill(name, C.landNear)} stroke={C.border} strokeWidth={strokeW} />;
            })}
            {region.countries.features.filter((f) => isFocus(String((f.properties as {name?: string})?.name))).map((f, i) => (
              <path key={`fo${i}`} d={path(f) ?? ''} fill="none" stroke={C.focusStroke} strokeOpacity={focusAmount} strokeWidth={strokeW * 2.2} strokeLinejoin="round" />
            ))}
            {region.rivers?.features.map((f, i) => (
              <path key={`r${i}`} d={path(f) ?? ''} fill="none" stroke="#2D5E9E" strokeWidth={strokeW * 1.4} opacity={0.8} />
            ))}
          </g>
        ) : null}
        {svg ? svg(projection) : null}
      </svg>
      {dim > 0 ? <AbsoluteFill style={{backgroundColor: `rgba(4,6,10,${dim})`}} /> : null}
      {html ? <AbsoluteFill>{html(projection)}</AbsoluteFill> : null}
    </AbsoluteFill>
  );
};

/** Linear blend of two #rrggbb colours. */
export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const k = Math.max(0, Math.min(1, t));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * k).toString(16).padStart(2, '0')).join('');
}
