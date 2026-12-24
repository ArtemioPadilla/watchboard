/**
 * useCountryBorders — coastlines, country borders and country names on the
 * tracker globe (review 2026-12, F-06; names, plan 3.5). One batched Primitive of geodesic polylines from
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
  LabelStyle,
  VerticalOrigin,
  type Entity,
  type Viewer as CesiumViewer,
} from 'cesium';
import { countryBorderRings, withHeight } from './country-borders';
import { GLOBE_COLORS } from '../../../lib/layer-colors';
import { countryNamesInView, countryShapes, type CountryShape } from '../../../lib/country-names-in-view';
import { COUNTRY_LABEL_PRIORITY, setGlobeLabels, type GlobeLabelSpec } from './globe-labels';
import { freeView } from './useCesiumCamera';
import { useLocale } from '../../../i18n/useLocale';

/** Lifted a little off the ellipsoid so the lines never z-fight the globe surface. */
const BORDER_HEIGHT_M = 800;
const BORDER_COLOR = GLOBE_COLORS.border;
const BORDER_ALPHA = 0.55;
const BORDER_WIDTH_PX = 1.25;
const NAME_PX = 13;
/** The scale stands on the time bar: no name there either. */
const SCALE_PX = 45;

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
  const [shapes, setShapes] = useState<CountryShape[] | null>(null);
  const locale = useLocale();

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
        setShapes(countryShapes(geojson));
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

  // Each name goes where the country is on the screen, so they are placed
  // again whenever the camera stops; the points' labels go first.
  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || !shapes) return;
    const regions = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
    let drawn: Entity[] = [];
    const clear = () => { drawn.forEach(e => viewer.entities.remove(e)); drawn = []; };
    const place = () => {
      clear();
      const rect = viewer.camera.computeViewRectangle();
      const labels = new Map<Entity, GlobeLabelSpec>();
      // Looking straight down with north up, the strip under the time bar is
      // the south of the view: a name there would not be read.
      const { height, coveredBelow } = freeView(viewer);
      const northUp = viewer.camera.pitch < -1.5 && Math.abs(CesiumMath.negativePiToPi(viewer.camera.heading)) < 0.1;
      const hidden = rect && northUp && rect.height < 1 ? (rect.height * (coveredBelow + SCALE_PX)) / height : 0;
      const names = rect ? countryNamesInView(shapes, {
        west: CesiumMath.toDegrees(rect.west), south: CesiumMath.toDegrees(rect.south + hidden),
        east: CesiumMath.toDegrees(rect.east), north: CesiumMath.toDegrees(rect.north),
      }) : [];
      for (const n of names) {
        // Natural Earth has "-99" for the code of a few (France, Norway).
        const text = (/^[A-Z]{2}$/.test(n.code) && regions.of(n.code)) || n.name;
        const entity = viewer.entities.add({
          position: Cartesian3.fromDegrees(n.lon, n.lat, BORDER_HEIGHT_M),
          label: {
            text,
            show: false,
            font: `${NAME_PX}px 'DM Sans', sans-serif`,
            fillColor: Color.fromCssColorString(GLOBE_COLORS.name),
            outlineColor: Color.fromCssColorString(GLOBE_COLORS.sea),
            outlineWidth: 3,
            style: LabelStyle.FILL_AND_OUTLINE,
            verticalOrigin: VerticalOrigin.CENTER,
          },
        });
        drawn.push(entity);
        labels.set(entity, { id: n.name, priority: COUNTRY_LABEL_PRIORITY + n.size / 1000, text, px: NAME_PX, centred: true });
      }
      setGlobeLabels(viewer, 'countries', labels);
      viewer.scene.requestRender();
    };
    const off = viewer.camera.moveEnd.addEventListener(place);
    place();
    return () => {
      off();
      if (viewer.isDestroyed()) return;
      clear();
      setGlobeLabels(viewer, 'countries', null);
    };
  }, [viewer, shapes, locale]);

  return state;
}
