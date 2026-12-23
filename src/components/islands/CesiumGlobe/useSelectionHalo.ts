/**
 * useSelectionHalo — draws what is selected on the globe (audit F1): a white
 * ring with the name over a point or a pile, or a white glow over a line,
 * always in front of the terrain and the other markers.
 *
 * The ring follows the entity's own position property when it has one
 * (a satellite or a flight moves; a ring left at the click position pointed
 * at nothing a second later). A line's glow reads the positions of the arc
 * it covers every frame, so it also follows an arc that is still being drawn.
 * Every entity here carries `properties.halo`, so a click passes through it
 * to the marker underneath (useConflictData's pickEntity).
 */
import { useEffect } from 'react';
import {
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Color,
  ConstantPositionProperty,
  HorizontalOrigin,
  LabelStyle,
  PolylineGlowMaterialProperty,
  VerticalOrigin,
  type Entity,
  type PositionProperty,
  type Viewer as CesiumViewer,
} from 'cesium';
import { GLOBE_MARK_COLORS, MARK_LIGHT } from '../../../lib/layer-colors';

const RING_SIZE = 46;
const RING_URI = `data:image/svg+xml;base64,${typeof btoa === 'function'
  ? btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="${RING_SIZE}" height="${RING_SIZE}" viewBox="0 0 46 46"><circle cx="23" cy="23" r="19" fill="none" stroke="${GLOBE_MARK_COLORS.edge}" stroke-width="5" opacity="0.7"/><circle cx="23" cy="23" r="19" fill="none" stroke="${MARK_LIGHT}" stroke-width="2.5"/></svg>`)
  : ''}`;

export interface HaloTarget {
  /** Where the ring sits, when the selected thing does not move. */
  at?: { lat: number; lon: number } | null;
  /** A moving entity to follow instead (generic picks: satellites, flights). */
  follow?: Entity | null;
  /** Name on the ring. */
  label?: string;
  /** A line: glow over the arc entity tagged with this lineId. */
  lineId?: string;
}

function findLineEntity(viewer: CesiumViewer, lineId: string): Entity | undefined {
  const t = viewer.clock.currentTime;
  return viewer.entities.values.find(e => e.polyline && e.properties?.lineId?.getValue(t) === lineId);
}

export function useSelectionHalo(viewer: CesiumViewer | null, target: HaloTarget): void {
  const { at, follow, label, lineId } = target;
  const lat = at?.lat;
  const lon = at?.lon;
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const added: Entity[] = [];
    const labelGraphics = (text: string | undefined) => (text ? {
      text,
      font: "600 13px 'DM Sans', sans-serif",
      fillColor: Color.WHITE,
      outlineColor: Color.fromCssColorString(GLOBE_MARK_COLORS.edge),
      outlineWidth: 3,
      style: LabelStyle.FILL_AND_OUTLINE,
      showBackground: true,
      backgroundColor: Color.fromCssColorString(GLOBE_MARK_COLORS.edge).withAlpha(0.82),
      backgroundPadding: new Cartesian2(7, 4),
      verticalOrigin: VerticalOrigin.BOTTOM,
      horizontalOrigin: HorizontalOrigin.CENTER,
      pixelOffset: new Cartesian2(0, -(RING_SIZE / 2 + 4)),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    } : undefined);

    const position: PositionProperty | undefined = follow?.position
      ?? (lat !== undefined && lon !== undefined ? new ConstantPositionProperty(Cartesian3.fromDegrees(lon, lat, 0)) : undefined);
    if (position) {
      added.push(viewer.entities.add({
        position,
        properties: { halo: true },
        billboard: {
          image: RING_URI,
          width: RING_SIZE,
          height: RING_SIZE,
          verticalOrigin: VerticalOrigin.CENTER,
          horizontalOrigin: HorizontalOrigin.CENTER,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: labelGraphics(label),
      }));
    }

    if (lineId) {
      const positionsOf = () => {
        const src = findLineEntity(viewer, lineId);
        return (src?.polyline?.positions?.getValue(viewer.clock.currentTime) as Cartesian3[] | undefined) ?? [];
      };
      added.push(viewer.entities.add({
        properties: { halo: true },
        polyline: {
          positions: new CallbackProperty(positionsOf, false) as never,
          width: 9,
          material: new PolylineGlowMaterialProperty({ glowPower: 0.3, color: Color.WHITE.withAlpha(0.9) }),
          depthFailMaterial: new PolylineGlowMaterialProperty({ glowPower: 0.3, color: Color.WHITE.withAlpha(0.5) }),
        },
      }));
      if (label) {
        const mid = new CallbackProperty(() => {
          const pts = positionsOf();
          return pts.length ? pts[Math.floor(pts.length / 2)] : undefined;
        }, false);
        added.push(viewer.entities.add({ position: mid as never, properties: { halo: true }, label: labelGraphics(label) }));
      }
    }

    viewer.scene.requestRender();
    return () => {
      if (viewer.isDestroyed()) return;
      for (const e of added) { try { viewer.entities.remove(e); } catch { /* already gone */ } }
      viewer.scene.requestRender();
    };
  }, [viewer, lat, lon, follow, label, lineId]);
}
