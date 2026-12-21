/**
 * useGeoLayers.ts — Cesium renderers for the E5 layers:
 *  - useFrontline: DeepStateMAP polygons (feed, 30 min TTL, behind
 *    PUBLIC_ENABLE_DEEPSTATE until permission is recorded).
 *  - useGdacs: GDACS Orange/Red alert pins from /_hourly/gdacs.json.
 *  - useStaticGeoLayer: a provenance-stamped GeoJSON from public/geo/layers.
 *
 * All three go through live-source.ts (status, stale-on-error) and clear
 * their entities when disabled. They never throw into React: a bad payload
 * surfaces as status 'error' on the toggle.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cartesian2, Cartesian3, Color, PolygonHierarchy, VerticalOrigin, HorizontalOrigin, LabelStyle, NearFarScalar,
  type Viewer as CesiumViewer, type Entity,
} from 'cesium';
import { readableLabelWithScaling } from './cesium-helpers';
import { MIN_LABEL_PX } from '../../../lib/globe-label-size';
import { setGlobeLabels, OVERLAY_LABEL_PRIORITY, type GlobeLabelSpec } from './globe-labels';
import { useLiveSource } from '../../../lib/use-live-source';
import type { LiveStatus } from '../../../lib/live-source';
import { DEEPSTATE_URL, parseDeepStateResponse, type Frontline } from '../../../lib/deepstate';
import type { GdacsFile } from '../../../../scripts/lib/gdacs';
import { GeoLayerSchema, staticLayerMeta, type GeoLayer } from '../../../lib/geo-layer-schema';
import { getLiveLayer } from '../../../lib/live-layers';
import { radioIconSvgFor, svgDataUri, filterByCountry } from '../../../lib/radio-icons';

function basePath(): string {
  const raw = (import.meta as any).env?.BASE_URL ?? '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export const DEEPSTATE_ENABLED = String((import.meta as any).env?.PUBLIC_ENABLE_DEEPSTATE ?? '') === 'true';

interface LayerResult { count: number; status: LiveStatus; updatedAt: number | null; error?: string; label?: string }

function useEntityCleanup(viewer: CesiumViewer | null, ref: React.MutableRefObject<Entity[]>) {
  useEffect(() => () => {
    if (viewer && !viewer.isDestroyed()) ref.current.forEach(e => { try { viewer.entities.remove(e); } catch { /* ok */ } });
    ref.current = [];
  }, [viewer, ref]);
}

export function useFrontline(viewer: CesiumViewer | null, enabled: boolean): LayerResult {
  const entitiesRef = useRef<Entity[]>([]);
  const [count, setCount] = useState(0);
  const spec = useMemo(() => ({
    key: 'deepstate:frontline',
    url: DEEPSTATE_URL,
    ttlMs: getLiveLayer('deepstate-frontline')?.kind === 'feed' ? (getLiveLayer('deepstate-frontline') as any).ttlMs : 30 * 60_000,
    parse: parseDeepStateResponse,
    isEmpty: (f: Frontline) => f.polygons.length === 0,
  }), []);
  const active = enabled && DEEPSTATE_ENABLED;
  const { data, status, updatedAt, error } = useLiveSource<Frontline>(spec, { enabled: active && !!viewer });

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const clear = () => { entitiesRef.current.forEach(e => { try { viewer.entities.remove(e); } catch { /* ok */ } }); entitiesRef.current = []; };
    if (!active || !data) { clear(); setCount(0); return; }
    clear();
    for (const p of data.polygons) {
      const outer = p.rings[0];
      if (!outer || outer.length < 3) continue;
      const holes = p.rings.slice(1).map(r => new PolygonHierarchy(Cartesian3.fromDegreesArray(r.flat())));
      entitiesRef.current.push(viewer.entities.add({
        name: `${p.label} (DeepStateMAP ${data.datetime})`,
        polygon: {
          hierarchy: new PolygonHierarchy(Cartesian3.fromDegreesArray(outer.flat()), holes),
          material: Color.fromCssColorString(p.fill).withAlpha(Math.min(0.5, p.fillOpacity + 0.1)),
          outline: true,
          outlineColor: Color.fromCssColorString(p.stroke).withAlpha(0.9),
          height: 0,
        },
      }));
    }
    setCount(data.polygons.length);
    return clear;
  }, [viewer, active, data]);
  useEntityCleanup(viewer, entitiesRef);

  return { count, status: active ? status : 'disabled', updatedAt, error, label: data?.datetime };
}

const GDACS_COLORS: Record<string, string> = { Red: '#ff1744', Orange: '#ff9100' };
const GDACS_GLYPH: Record<string, string> = { EQ: '◉', TC: '๑', FL: '≋', VO: '▲', WF: '✦', DR: '☼', TS: '≈', OTHER: '●' };

export function useGdacs(viewer: CesiumViewer | null, enabled: boolean): LayerResult {
  const entitiesRef = useRef<Entity[]>([]);
  const [count, setCount] = useState(0);
  const spec = useMemo(() => ({
    key: 'gdacs:file',
    url: `${basePath()}_hourly/gdacs.json`,
    ttlMs: 15 * 60_000,
    parse: async (res: Response): Promise<GdacsFile> => {
      const j = (await res.json()) as GdacsFile;
      if (j?.version !== 1 || !Array.isArray(j.alerts)) throw new Error('gdacs.json: unexpected shape');
      return j;
    },
    isEmpty: () => false, // a quiet week is data
  }), []);
  const { data, status, updatedAt, error } = useLiveSource<GdacsFile>(spec, { enabled: enabled && !!viewer });

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const clear = () => { entitiesRef.current.forEach(e => { try { viewer.entities.remove(e); } catch { /* ok */ } }); entitiesRef.current = []; };
    if (!enabled || !data) { clear(); setGlobeLabels(viewer, 'gdacs', null); setCount(0); return; }
    clear();
    const labels = new Map<Entity, GlobeLabelSpec>();
    const gdacsLabel = readableLabelWithScaling({ px: 10 }, 1e5, 1.0, 1e7, 0.5, 2.5e7);
    for (const a of data.alerts) {
      const color = Color.fromCssColorString(GDACS_COLORS[a.level] ?? '#ffffff');
      const text = `${GDACS_GLYPH[a.eventType] ?? '●'} ${a.eventType}${a.severityValue != null && a.severityUnit ? ` ${a.severityValue}${a.severityUnit}` : ''}`;
      const entity = viewer.entities.add({
        name: `GDACS ${a.level} ${a.eventType}: ${a.title}`,
        description: `${a.severity ?? ''}${a.population ? ` · ${a.population}` : ''}\n${a.url}`,
        position: Cartesian3.fromDegrees(a.lon, a.lat, 0),
        point: { pixelSize: a.level === 'Red' ? 12 : 9, color: color.withAlpha(0.9), outlineColor: Color.BLACK, outlineWidth: 1.5 },
        label: {
          text, show: false,
          fillColor: color, outlineColor: Color.BLACK, outlineWidth: 2, style: LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: VerticalOrigin.BOTTOM, horizontalOrigin: HorizontalOrigin.CENTER, pixelOffset: new Cartesian2(0, -12),
          ...gdacsLabel.graphics,
        },
      });
      entitiesRef.current.push(entity);
      // A Red alert outranks an Orange one; both come after the tracker's own points.
      labels.set(entity, { id: a.url || `${a.lat},${a.lon}`, priority: OVERLAY_LABEL_PRIORITY + (a.level === 'Red' ? 2 : 1), text, px: gdacsLabel.scaling.fontPx, scaling: gdacsLabel.scaling, offset: 12 });
    }
    setGlobeLabels(viewer, 'gdacs', labels);
    setCount(data.alerts.length);
    return () => { clear(); if (!viewer.isDestroyed()) setGlobeLabels(viewer, 'gdacs', null); };
  }, [viewer, enabled, data]);
  useEntityCleanup(viewer, entitiesRef);

  return { count, status: enabled ? status : 'disabled', updatedAt, error, label: data?.generated?.slice(0, 10) };
}

/** Points as dots (radio layers get SVG billboards instead), lines as polylines; polygons as fills.
 *  `radioCountryCodes` (the tracker's map.radioCountryCodes) scopes radio-towers/radio-stations
 *  to an exact properties.countryCode match — not a padded bounding box, which was measured to
 *  leak hundreds of foreign stations/towers into a tracker's radio layer. */
export function useStaticGeoLayer(viewer: CesiumViewer | null, id: string | null, enabled: boolean, radioCountryCodes?: string[]): LayerResult {
  const entitiesRef = useRef<Entity[]>([]);
  const [count, setCount] = useState(0);
  const meta = id ? staticLayerMeta(id) : undefined;
  const radioSvg = id ? radioIconSvgFor(id) : null;
  const spec = useMemo(() => (id ? {
    key: `static-geo:${id}`,
    url: `${basePath()}geo/layers/${id}.geojson`,
    ttlMs: 24 * 60 * 60_000,
    parse: async (res: Response): Promise<GeoLayer> => GeoLayerSchema.parse(await res.json()),
    isEmpty: (l: GeoLayer) => l.features.length === 0,
  } : null), [id]);
  const { data, status, updatedAt, error } = useLiveSource<GeoLayer>(spec, { enabled: enabled && !!viewer && !!id });

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const clear = () => { entitiesRef.current.forEach(e => { try { viewer.entities.remove(e); } catch { /* ok */ } }); entitiesRef.current = []; };
    // `id` is null when no layer is selected, and the source spec above is null
    // with it, so `data` cannot arrive without one. Saying so here is what lets
    // the entity `name` below be a string: it was `string | null`, and Cesium's
    // `name` / `label.text` take `string | undefined` — four of the type
    // baseline's entries, all from this one unnarrowed parameter.
    const layerKey = `static:${id ?? ''}`;
    if (!enabled || !data || !id) { clear(); setGlobeLabels(viewer, layerKey, null); setCount(0); return; }
    clear();
    const labels = new Map<Entity, GlobeLabelSpec>();
    const nameLabel = readableLabelWithScaling({ px: MIN_LABEL_PX }, 1e5, 1, 3e6, 1, 3e6);
    const color = Color.fromCssColorString(meta?.color ?? '#ffffff');
    // Radio layers (filterByCountry: true) are scoped to the tracker's own
    // countries by exact countryCode match; every other static layer
    // (nuclear plants, cables, chokepoints) renders every feature.
    const scopedFeatures = meta?.filterByCountry ? filterByCountry(data.features, radioCountryCodes) : data.features;
    let rendered = 0;
    for (const f of scopedFeatures) {
      const g = f.geometry;
      // Fall back to the layer id (e.g. "radio-towers") only for the entity's
      // internal `name`, which Cesium doesn't render. The visible `label`
      // must stay unset when a feature has no real name of its own —
      // otherwise every unnamed feature in a layer gets the same, meaningless
      // label carpeting the globe (most radio towers have no OSM name tag).
      const rawName = (f.properties as any)?.name;
      const hasName = typeof rawName === 'string' && rawName.length > 0;
      const name = hasName ? rawName : id;
      rendered++;
      if (g.type === 'Point') {
        const [lon, lat] = g.coordinates as number[];
        const lift = radioSvg ? 14 : 8;
        const entity = viewer.entities.add({
          name, description: JSON.stringify(f.properties),
          position: Cartesian3.fromDegrees(lon, lat, 0),
          billboard: radioSvg
            ? { image: svgDataUri(radioSvg), width: 22, height: 22, verticalOrigin: VerticalOrigin.CENTER, scaleByDistance: new NearFarScalar(2e5, 1.1, 8e6, 0.55) }
            : undefined,
          point: radioSvg ? undefined : { pixelSize: 6, color: color.withAlpha(0.85), outlineColor: Color.BLACK, outlineWidth: 1 },
          // pixelOffset lifts the label clear of the marker: -8px cleared the
          // old 6px dot, but the 22px radio billboards need more headroom
          // (~half the icon height) or the label overlaps the icon.
          label: hasName ? { text: name, show: false, fillColor: color, outlineColor: Color.BLACK, outlineWidth: 2, style: LabelStyle.FILL_AND_OUTLINE, verticalOrigin: VerticalOrigin.BOTTOM, pixelOffset: new Cartesian2(0, -lift), ...nameLabel.graphics } : undefined,
        });
        entitiesRef.current.push(entity);
        // Reference names (plants, chokepoints, towers) come last of the overlays.
        if (hasName) labels.set(entity, { id: `${rendered}:${name}`, priority: OVERLAY_LABEL_PRIORITY - 100, text: name, px: nameLabel.scaling.fontPx, scaling: nameLabel.scaling, offset: lift });
      } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
        const lines = g.type === 'LineString' ? [g.coordinates as number[][]] : (g.coordinates as number[][][]);
        for (const line of lines) {
          if (line.length < 2) continue;
          entitiesRef.current.push(viewer.entities.add({
            name, polyline: { positions: Cartesian3.fromDegreesArray(line.flatMap(p => [p[0], p[1]])), width: 1.2, material: color.withAlpha(0.6), clampToGround: false },
          }));
        }
      } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);
        for (const rings of polys) {
          if (!rings[0] || rings[0].length < 3) continue;
          entitiesRef.current.push(viewer.entities.add({
            name, polygon: { hierarchy: new PolygonHierarchy(Cartesian3.fromDegreesArray(rings[0].flatMap(p => [p[0], p[1]]))), material: color.withAlpha(0.25), outline: true, outlineColor: color },
          }));
        }
      }
    }
    setGlobeLabels(viewer, layerKey, labels);
    setCount(rendered);
    return () => { clear(); if (!viewer.isDestroyed()) setGlobeLabels(viewer, layerKey, null); };
  }, [viewer, enabled, data, meta?.color, meta?.filterByCountry, id, radioSvg, radioCountryCodes]);
  useEntityCleanup(viewer, entitiesRef);

  return { count, status: enabled && id ? status : 'disabled', updatedAt, error, label: data?._provenance.retrievedAt.slice(0, 10) };
}
