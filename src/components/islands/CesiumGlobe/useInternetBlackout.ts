import { useEffect, useRef, useState } from 'react';
import {
  Cartesian3,
  Color,
  LabelStyle,
  VerticalOrigin,
  HorizontalOrigin,
  type Viewer as CesiumViewer,
  type Entity,
} from 'cesium';
import { readableLabelWithScaling } from './cesium-helpers';
import { setGlobeLabels, OVERLAY_LABEL_PRIORITY, type GlobeLabelSpec } from './globe-labels';
import { INTERNET_BLACKOUTS } from '../../../lib/snapshots';
import { SEVERITY_COLORS } from '../../../lib/layer-colors';




const SEVERITY_STYLES: Record<string, { color: string; fillAlpha: number; outlineAlpha: number; fontSize: string }> = {
  total: { color: SEVERITY_COLORS.high, fillAlpha: 0.15, outlineAlpha: 0.6, fontSize: '14px' },
  major: { color: SEVERITY_COLORS.medium, fillAlpha: 0.10, outlineAlpha: 0.5, fontSize: '12px' },
  partial: { color: SEVERITY_COLORS.low, fillAlpha: 0.07, outlineAlpha: 0.4, fontSize: '12px' },
};

/** Internet blackout overlays synced to timeline */
export function useInternetBlackout(
  viewer: CesiumViewer | null,
  enabled: boolean,
  currentDate?: string,
) {
  const [count, setCount] = useState(0);
  const entitiesRef = useRef<Entity[]>([]);

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;

    entitiesRef.current.forEach(e => {
      try { viewer.entities.remove(e); } catch { /* ok */ }
    });
    entitiesRef.current = [];

    if (!enabled) {
      setCount(0);
      return;
    }

    const dateStr = currentDate || new Date().toISOString().split('T')[0];
    let active = 0;
    // Overlay names share the label placement with the points (globe-labels.ts).
    const labels = new Map<Entity, GlobeLabelSpec>();

    for (const bo of INTERNET_BLACKOUTS) {
      if (dateStr < bo.startDate) continue;
      if (bo.endDate && dateStr > bo.endDate) continue;

      active++;
      const style = SEVERITY_STYLES[bo.severity] || SEVERITY_STYLES.partial;
      const color = Color.fromCssColorString(style.color);

      // Zone polygon
      const positions = bo.polygon.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat, 600));
      const polyEntity = viewer.entities.add({
        name: `Internet Blackout: ${bo.region}`,
        polygon: {
          hierarchy: positions as any,
          material: color.withAlpha(style.fillAlpha),
          outline: true,
          outlineColor: color.withAlpha(style.outlineAlpha),
          outlineWidth: 2,
          height: 600,
        },
      });
      entitiesRef.current.push(polyEntity);

      // Dashed border
      const borderEntity = viewer.entities.add({
        polyline: {
          positions: [...positions, positions[0]],
          width: 2.5,
          material: color.withAlpha(style.outlineAlpha),
          clampToGround: false,
        },
      });
      entitiesRef.current.push(borderEntity);

      // Large label
      const boLabel = readableLabelWithScaling({ px: parseInt(style.fontSize, 10), bold: true }, 1e5, 1.2, 6e6, 0.2);
      const labelEntity = viewer.entities.add({
        position: Cartesian3.fromDegrees(bo.center[0], bo.center[1], 1500),
        label: {
          text: bo.label,
          show: false,
          fillColor: color.withAlpha(0.95),
          outlineColor: Color.BLACK,
          outlineWidth: 4,
          style: LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: VerticalOrigin.CENTER,
          horizontalOrigin: HorizontalOrigin.CENTER,
          ...boLabel.graphics,
        },
      });
      entitiesRef.current.push(labelEntity);
      labels.set(labelEntity, { id: bo.id, priority: OVERLAY_LABEL_PRIORITY, text: bo.label, px: boLabel.scaling.fontPx, scaling: boLabel.scaling, centred: true });

      // Source sub-label
      if (bo.source) {
        const srcLabel = readableLabelWithScaling({ px: 8 }, 1e5, 0.8, 3e6, 0.0);
        const srcEntity = viewer.entities.add({
          position: Cartesian3.fromDegrees(bo.center[0], bo.center[1] - 0.4, 1500),
          label: {
            text: `SRC: ${bo.source}`,
            show: false,
            fillColor: color.withAlpha(0.5),
            outlineColor: Color.BLACK,
            outlineWidth: 2,
            style: LabelStyle.FILL_AND_OUTLINE,
            verticalOrigin: VerticalOrigin.CENTER,
            horizontalOrigin: HorizontalOrigin.CENTER,
            ...srcLabel.graphics,
          },
        });
        entitiesRef.current.push(srcEntity);
        labels.set(srcEntity, { id: `${bo.id}-src`, priority: OVERLAY_LABEL_PRIORITY - 1, text: `SRC: ${bo.source}`, px: srcLabel.scaling.fontPx, scaling: srcLabel.scaling, centred: true });
      }
    }

    setGlobeLabels(viewer, 'blackouts', labels);
    setCount(active);

    return () => {
      if (!viewer.isDestroyed()) {
        entitiesRef.current.forEach(e => {
          try { viewer.entities.remove(e); } catch { /* ok */ }
        });
      }
      entitiesRef.current = [];
      if (!viewer.isDestroyed()) setGlobeLabels(viewer, 'blackouts', null);
    };
  }, [enabled, viewer, currentDate]);

  return { count };
}
