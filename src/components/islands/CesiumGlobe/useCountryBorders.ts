/**
 * useCountryBorders — coastlines and country borders on the tracker globe
 * (review 2026-12, F-06). One batched Primitive of geodesic polylines from
 * public/geo/countries-110m.json, added once per viewer and removed on
 * unmount. The file is same-origin and static, so a failure is a real fault:
 * it is returned as status 'error' for the degraded-sources list rather than
 * swallowed.
 */
import { useEffect, useState } from 'react';
import {
  ArcType,
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  Math as CesiumMath,
  PolylineColorAppearance,
  PolylineGeometry,
  Primitive,
  type Viewer as CesiumViewer,
} from 'cesium';
import { countryBorderRings, withHeight } from './country-borders';
import { GLOBE_COLORS } from '../../../lib/layer-colors';

/** Lifted a little off the ellipsoid so the lines never z-fight the globe surface. */
const BORDER_HEIGHT_M = 800;
const BORDER_COLOR = GLOBE_COLORS.border;
const BORDER_ALPHA = 0.55;
const BORDER_WIDTH_PX = 1.25;

function basePath(): string {
  const raw = (import.meta as any).env?.BASE_URL ?? '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

let geojsonPromise: Promise<unknown> | null = null;
function loadCountries(): Promise<unknown> {
  if (!geojsonPromise) {
    geojsonPromise = fetch(`${basePath()}geo/countries-110m.json`).then((r) => {
      if (!r.ok) throw new Error(`countries-110m.json: HTTP ${r.status}`);
      return r.json();
    });
    // A failed load is retried by the next globe mount, not cached forever.
    geojsonPromise.catch(() => { geojsonPromise = null; });
  }
  return geojsonPromise;
}

export interface CountryBordersState {
  status: 'loading' | 'ok' | 'error';
  rings: number;
  error?: string;
}

export function useCountryBorders(viewer: CesiumViewer | null): CountryBordersState {
  const [state, setState] = useState<CountryBordersState>({ status: 'loading', rings: 0 });

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    let cancelled = false;
    let primitive: Primitive | null = null;

    loadCountries()
      .then((geojson) => {
        if (cancelled || viewer.isDestroyed()) return;
        const rings = countryBorderRings(geojson);
        if (rings.length === 0) throw new Error('countries-110m.json has no polygon rings');
        const color = ColorGeometryInstanceAttribute.fromColor(Color.fromCssColorString(BORDER_COLOR).withAlpha(BORDER_ALPHA));
        const instances = rings.map((ring) => new GeometryInstance({
          geometry: new PolylineGeometry({
            positions: Cartesian3.fromDegreesArrayHeights(withHeight(ring, BORDER_HEIGHT_M)),
            width: BORDER_WIDTH_PX,
            arcType: ArcType.GEODESIC,
            granularity: CesiumMath.RADIANS_PER_DEGREE,
          }),
          attributes: { color },
        }));
        primitive = viewer.scene.primitives.add(new Primitive({
          geometryInstances: instances,
          appearance: new PolylineColorAppearance({ translucent: true }),
          // Synchronous: no web worker (and no worker URL) needed for ~300
          // rings, and the lines appear in the same frame as the data.
          asynchronous: false,
        })) as Primitive;
        viewer.scene.requestRender();
        setState({ status: 'ok', rings: rings.length });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        console.warn('[globe] country borders unavailable:', message);
        setState({ status: 'error', rings: 0, error: message });
      });

    return () => {
      cancelled = true;
      if (primitive && !viewer.isDestroyed()) {
        viewer.scene.primitives.remove(primitive);
      }
    };
  }, [viewer]);

  return state;
}
