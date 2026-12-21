import { useEffect, useMemo, useRef } from 'react';
import {
  Cartesian3,
  Cartographic,
  CallbackProperty,
  Color,
  HeightReference,
  Math as CesiumMath,
  NearFarScalar,
  DistanceDisplayCondition,
  VerticalOrigin,
  HorizontalOrigin,
  LabelStyle,
  ScreenSpaceEventType,
  ScreenSpaceEventHandler,
  defined,
  type Viewer as CesiumViewer,
  type Entity,
} from 'cesium';
import type { MapPoint, MapLine } from '../../../lib/schemas';
import {
  catToCesiumColor,
  lineToCesiumColor,
  frontZoneRadius,
  billboardSize,
  lineMaterialFor,
  linePositions,
  lineWidthFor,
} from './cesium-helpers';
import { getIconDataUri, iconTypeForCategory } from './cesium-icons';
import type { IconType } from './cesium-icons';
import { buildCategoryIndex, type MapCategoryDef } from '../../../lib/map-style';
import { profileFeatures, type ProfileFeatures } from '../../../lib/map-profile';
import { lineTimeFactor, newestInWindow, pointTimeFactor, type TimeWindow } from '../../../lib/time-window';
import { labelPriority, shortLabel } from '../../../lib/map-declutter';
import { setGlobeLabels, type GlobeLabelSpec } from './globe-labels';
import { clusterIdsOf, useGlobeClusters } from './useGlobeClusters';

// ── Point helpers ──

function isNavalVessel(pt: MapPoint): boolean {
  if (pt.cat !== 'asset') return false;
  const l = pt.label.toLowerCase();
  return l.includes('uss ') || l.includes('cvn') || l.includes('ddg') || l.includes('navy');
}

function isAirBase(pt: MapPoint): boolean {
  if (pt.cat !== 'asset') return false;
  return !!pt.base;
}

function navalZoneRadius(pt: MapPoint): number {
  const l = pt.label.toLowerCase();
  if (l.includes('lincoln') || l.includes('ford')) return 80_000;
  return 40_000;
}

// ── Hook ──

export interface GenericEntityInfo {
  name: string;
  description?: string;
  position?: { lat: number; lon: number };
  /** The entity itself, so the selection ring can follow one that moves. */
  entity?: Entity;
}

/** Selection wiring (audit F1, map-selection.ts). */
export interface ConflictSelectionOptions {
  /** A click on an arc: the line id it carries (`properties.lineId`). */
  onLineSelect?: (lineId: string) => void;
  /** A left click on nothing: clears the selection. */
  onBackgroundClick?: () => void;
  /** Selected point ids: the others are dimmed and lose their label. */
  selectedPointIds?: ReadonlySet<string>;
  /** Something is selected (a line selects no point, yet the points step back). */
  active?: boolean;
  /** Map profile (map-profile.ts): arcs, glyphs, pulses. Neutral when absent. */
  features?: ProfileFeatures;
  /** The timeline's window (plan F4): what came before it is faint and unnamed. */
  timeWindow?: TimeWindow;
  /** Items inside the window recede with age (a live tracker, or a replay; plan F4b). */
  aging?: boolean;
  /** The page must not move on its own (src/lib/motion.ts): ship outlines stop pulsing. */
  still?: boolean;
  /** A click on a numbered marker (useGlobeClusters): the ids it groups, newest first. */
  onStackSelect?: (ids: string[]) => void;
  /** Accessible name of a numbered marker. */
  clusterName?: (lead: MapPoint, count: number) => string;
}

/**
 * The entity under the cursor, skipping the selection ring (useSelectionHalo).
 * The tracker's own data wins: a satellite or a flight drawn over a point
 * never takes the click from it (audit F1, "a click lands on tracker data").
 */
function pickEntity(viewer: CesiumViewer, at: unknown, isTrackerData: (e: Entity) => boolean): Entity | null {
  const t = viewer.clock.currentTime;
  let other: Entity | null = null;
  for (const hit of viewer.scene.drillPick(at as any, 6)) {
    const e = hit?.id;
    if (!(e instanceof Object) || (e as Entity).properties?.halo?.getValue(t)) continue;
    if (isTrackerData(e as Entity)) return e as Entity;
    other ??= e as Entity;
  }
  return other;
}

/** Opacity of what is not selected while something is. */
const DIMMED_ALPHA = 0.3;

/** How a point's billboard shrinks with distance (NearFarScalar), and a ship's. */
const POINT_SCALE = [1e4, 1.5, 5e6, 0.5] as const;
const SHIP_SCALE = [1e4, 1.5, 5e6, 0.7] as const;

export interface GroundClick { lat: number; lon: number }

/** Long-press duration that counts as a right-click on touch screens. */
const LONG_PRESS_MS = 600;
const LONG_PRESS_MOVE_PX = 12;
/** Camera displacement during the hold beyond which the press is discarded. */
const LONG_PRESS_CAMERA_MOVE_M = 500;

export function useConflictData(
  viewer: CesiumViewer | null,
  points: MapPoint[],
  lines: MapLine[],
  onSelect: (pt: MapPoint) => void,
  onEntitySelect?: (info: GenericEntityInfo) => void,
  /** Right-click / long-press on terrain with no entity under the cursor (E4). */
  onGroundClick?: (pos: GroundClick) => void,
  /** The tracker's map categories: colour, label and icon family of each point. */
  categories?: readonly MapCategoryDef[],
  selection: ConflictSelectionOptions = {},
): void {
  const pointEntitiesRef = useRef<Entity[]>([]);
  const arcEntitiesRef = useRef<Entity[]>([]);
  const handlerRef = useRef<ScreenSpaceEventHandler | null>(null);
  const pointMapRef = useRef<Map<Entity, MapPoint>>(new Map());
  /** Every point's label, before the time window decides which are named. */
  const pointLabelsRef = useRef<Map<Entity, GlobeLabelSpec>>(new Map());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onGroundClickRef = useRef(onGroundClick);
  onGroundClickRef.current = onGroundClick;
  const onEntitySelectRef = useRef(onEntitySelect);
  onEntitySelectRef.current = onEntitySelect;
  const onLineSelectRef = useRef(selection.onLineSelect);
  onLineSelectRef.current = selection.onLineSelect;
  const onBackgroundClickRef = useRef(selection.onBackgroundClick);
  onBackgroundClickRef.current = selection.onBackgroundClick;
  const onStackSelectRef = useRef(selection.onStackSelect);
  onStackSelectRef.current = selection.onStackSelect;
  /** Each point's label priority, which also decides which point leads a group. */
  const priorityRef = useRef<Map<string, number>>(new Map());
  const features = selection.features ?? profileFeatures('neutral');
  const winStart = selection.timeWindow?.start;
  const winEnd = selection.timeWindow?.end;
  const aging = !!selection.aging;
  // Read by the ship pulse every frame; a ref so a change needs no rebuild.
  const stillRef = useRef(!!selection.still);
  stillRef.current = !!selection.still;

  // ── Points ──
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;

    // Remove old point entities
    pointEntitiesRef.current.forEach(e => {
      try { viewer.entities.remove(e); } catch { /* already removed */ }
    });
    pointEntitiesRef.current = [];
    pointMapRef.current.clear();

    // Create new point entities with billboard icons
    const catIndex = buildCategoryIndex(categories);
    // Every point gets a label, hidden until useLabelDeclutter places it.
    const newest = points.reduce((m, p) => (p.date > m ? p.date : m), '');
    const labels = new Map<Entity, GlobeLabelSpec>();
    for (const pt of points) {
      const resolved = catIndex.resolve(pt.cat);
      const color = catToCesiumColor(pt.cat, categories);
      const isFront = pt.cat === 'front';
      // Ship and airbase glyphs belong to the conflict profile; elsewhere a
      // base is a point of its category (map-profile.ts baseGlyph).
      const isShip = features.baseGlyph && isNavalVessel(pt);
      const isBase = features.baseGlyph && isAirBase(pt);
      const isAsset = pt.cat === 'asset';
      const labelText = shortLabel(pt.label);
      const labelPx = isShip ? 13 : 11;

      let markerColor = color;
      if (isShip) markerColor = Color.fromCssColorString('#00ccff');
      else if (isBase) markerColor = Color.fromCssColorString('#4aa3df');

      // Ships get a small altitude to float above ocean surface with terrain
      const altitude = isShip ? 500 : 0;

      // Determine icon type
      const iconType: IconType = isShip ? 'naval'
        : isBase ? 'airbase'
        : isFront ? 'front'
        : iconTypeForCategory(pt.cat, resolved.family);
      // Tier is drawn as the icon's outline (map-style.ts tierOutline).
      const iconUri = getIconDataUri(iconType, isShip || isBase ? undefined : resolved.color, isShip || isBase ? undefined : pt.tier);
      const size = isShip ? { width: 28, height: 28 }
        : isBase ? { width: 22, height: 18 }
        : billboardSize(resolved.family);

      // Pulsing ellipse outline for naval vessels
      const shipEllipseOutline = isShip && features.pulses
        ? new CallbackProperty(() => {
            if (stillRef.current) return markerColor.withAlpha(0.6);
            const t = performance.now() / 1000;
            const pulse = 0.4 + 0.4 * Math.sin(t * 2.5);
            return markerColor.withAlpha(pulse);
          }, false) as any
        : undefined;

      const markerScale = isShip ? SHIP_SCALE : POINT_SCALE;
      const entity = viewer.entities.add({
        position: Cartesian3.fromDegrees(pt.lon, pt.lat, altitude),
        name: pt.label,
        billboard: {
          image: iconUri,
          width: size.width,
          height: size.height,
          scaleByDistance: new NearFarScalar(...markerScale),
          verticalOrigin: VerticalOrigin.CENTER,
          horizontalOrigin: HorizontalOrigin.CENTER,
          heightReference: isShip ? HeightReference.RELATIVE_TO_GROUND : HeightReference.NONE,
          distanceDisplayCondition: isShip ? new DistanceDisplayCondition(0, 20e6) : undefined,
        },
        // 11 px at every distance (the old scaleByDistance took it to 4 px):
        // which labels show is useLabelDeclutter's job, not the camera's.
        label: {
          text: labelText,
          show: false,
          font: isShip ? `bold ${labelPx}px 'DM Sans', sans-serif` : `${labelPx}px 'DM Sans', sans-serif`,
          fillColor: isShip ? Color.fromCssColorString('#00eeff') : Color.fromCssColorString('#e8e9ed'),
          outlineColor: Color.fromCssColorString('#0a0b0e'),
          outlineWidth: 2,
          style: LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cartesian3(0, -(size.height / 2 + 4), 0) as any,
          heightReference: isShip ? HeightReference.RELATIVE_TO_GROUND : HeightReference.NONE,
        },
        ellipse: (isFront || isShip || isBase) ? {
          semiMajorAxis: isFront ? frontZoneRadius(pt.zoneRadius) : isShip ? navalZoneRadius(pt) : 50_000,
          semiMinorAxis: isFront ? frontZoneRadius(pt.zoneRadius) : isShip ? navalZoneRadius(pt) : 50_000,
          material: (isShip ? markerColor : isFront ? color : markerColor).withAlpha(
            isFront ? 0.08 : isShip ? 0.12 : 0.03,
          ),
          outline: true,
          outlineColor: isShip ? (shipEllipseOutline ?? markerColor.withAlpha(0.6)) : (isFront ? color : markerColor).withAlpha(
            isFront ? 0.25 : 0.15,
          ),
          outlineWidth: isShip ? 2.5 : 1,
        } : undefined,
      });

      pointEntitiesRef.current.push(entity);
      pointMapRef.current.set(entity, pt);
      labels.set(entity, {
        id: pt.id,
        text: labelText,
        px: labelPx,
        priority: labelPriority({
          tier: pt.tier,
          date: pt.date,
          base: pt.base || isAsset || isShip || isBase,
          showLabel: pt.showLabel || isFront,
        }, newest),
        offset: size.height / 2 + 4,
        marker: { r: Math.max(size.width, size.height) / 2, scale: markerScale },
      });
    }
    pointLabelsRef.current = labels;
    priorityRef.current = new Map([...labels.values()].map(l => [l.id, l.priority]));
    setGlobeLabels(viewer, 'points', labels);

    return () => {
      if (!viewer.isDestroyed()) {
        pointEntitiesRef.current.forEach(e => {
          try { viewer.entities.remove(e); } catch { /* already removed */ }
        });
      }
      pointEntitiesRef.current = [];
      pointMapRef.current.clear();
      pointLabelsRef.current = new Map();
      if (!viewer.isDestroyed()) setGlobeLabels(viewer, 'points', null);
    };
  }, [viewer, points, categories, features]);

  // ── Click handler ──
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;

    // Clean up previous handler
    if (handlerRef.current) {
      handlerRef.current.destroy();
      handlerRef.current = null;
    }

    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handlerRef.current = handler;

    handler.setInputAction((click: any) => {
      const entity = pickEntity(viewer, click.position, e =>
        pointMapRef.current.has(e)
        || typeof e.properties?.lineId?.getValue(viewer.clock.currentTime) === 'string'
        || !!clusterIdsOf(e, viewer.clock.currentTime));
      if (!entity) { onBackgroundClickRef.current?.(); return; }
      const groupIds = clusterIdsOf(entity, viewer.clock.currentTime);
      if (groupIds) {
        if (onStackSelectRef.current) onStackSelectRef.current(groupIds);
        else {
          const lead = [...pointMapRef.current.values()].find(p => p.id === groupIds[0]);
          if (lead) onSelectRef.current(lead);
        }
        return;
      }
      {
        const pt = pointMapRef.current.get(entity);
        const lineId = entity.properties?.lineId?.getValue(viewer.clock.currentTime);
        if (pt) {
          onSelectRef.current(pt);
        } else if (typeof lineId === 'string' && onLineSelectRef.current) {
          onLineSelectRef.current(lineId);
        } else if (entity.name && onEntitySelectRef.current) {
          // Cesium 1.148 types `description` as `string | Property`.
          const rawDesc: unknown = entity.description;
          const desc = typeof rawDesc === 'string'
            ? rawDesc
            : (rawDesc as { getValue?: (t: unknown) => unknown } | undefined)?.getValue?.(viewer.clock.currentTime);
          let position: { lat: number; lon: number } | undefined;
          try {
            const pos = entity.position?.getValue(viewer.clock.currentTime);
            if (pos) {
              const carto = Cartographic.fromCartesian(pos);
              position = {
                lat: CesiumMath.toDegrees(carto.latitude),
                lon: CesiumMath.toDegrees(carto.longitude),
              };
            }
          } catch { /* position unavailable */ }
          onEntitySelectRef.current({ name: entity.name, description: typeof desc === 'string' ? desc : undefined, position, entity });
        }
      }
    }, ScreenSpaceEventType.LEFT_CLICK);

    // Ground click → lat/lon for the dossier. Entities keep their left-click
    // behaviour; a right-click on an entity is ignored on purpose.
    const groundAt = (pos: { x: number; y: number }): GroundClick | null => {
      const picked = viewer.scene.pick(pos as any);
      if (defined(picked) && picked.id instanceof Object) return null;
      const cart = viewer.camera.pickEllipsoid(pos as any, viewer.scene.globe.ellipsoid);
      if (!cart) return null;
      const c = Cartographic.fromCartesian(cart);
      return { lat: CesiumMath.toDegrees(c.latitude), lon: CesiumMath.toDegrees(c.longitude) };
    };
    handler.setInputAction((click: any) => {
      const g = groundAt(click.position);
      if (g) onGroundClickRef.current?.(g);
    }, ScreenSpaceEventType.RIGHT_CLICK);

    // Touch: long-press without moving.
    const canvas = viewer.scene.canvas;
    let pressTimer: ReturnType<typeof setTimeout> | null = null;
    let start: { x: number; y: number } | null = null;
    let cameraAtStart: Cartesian3 | null = null;
    const clear = () => { if (pressTimer) clearTimeout(pressTimer); pressTimer = null; start = null; cameraAtStart = null; };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { clear(); return; }
      const rect = canvas.getBoundingClientRect();
      start = { x: e.touches[0].clientX - rect.left, y: e.touches[0].clientY - rect.top };
      cameraAtStart = viewer.camera.positionWC.clone();
      pressTimer = setTimeout(() => {
        if (!start) return;
        // Cesium keeps rotating the camera under a held finger; if it moved
        // the screen point no longer maps to the place first touched.
        const moved = cameraAtStart ? Cartesian3.distance(cameraAtStart, viewer.camera.positionWC) > LONG_PRESS_CAMERA_MOVE_M : false;
        const g = moved ? null : groundAt(start);
        clear();
        if (g) onGroundClickRef.current?.(g);
      }, LONG_PRESS_MS);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) { clear(); return; }
      const rect = canvas.getBoundingClientRect();
      const dx = e.touches[0].clientX - rect.left - start.x;
      const dy = e.touches[0].clientY - rect.top - start.y;
      if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_PX) clear();
    };
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', clear);
    canvas.addEventListener('touchcancel', clear);

    return () => {
      clear();
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', clear);
      canvas.removeEventListener('touchcancel', clear);
      if (handlerRef.current && !handlerRef.current.isDestroyed()) {
        handlerRef.current.destroy();
      }
      handlerRef.current = null;
    };
  }, [viewer]);

  // ── Arcs ──
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;

    // Remove old arc entities
    arcEntitiesRef.current.forEach(e => {
      try { viewer.entities.remove(e); } catch { /* already removed */ }
    });
    arcEntitiesRef.current = [];

    // Compute lateral offsets so overlapping arcs fan out
    const groups = new Map<string, string[]>();
    for (const line of lines) {
      const key = [
        Math.round(line.from[0] * 2) / 2,
        Math.round(line.from[1] * 2) / 2,
        Math.round(line.to[0] * 2) / 2,
        Math.round(line.to[1] * 2) / 2,
      ].join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(line.id);
    }
    const offsets = new Map<string, number>();
    for (const [, ids] of groups) {
      if (ids.length <= 1) {
        offsets.set(ids[0], 0);
      } else {
        const totalSpread = Math.min(0.3 * ids.length, 1.5);
        for (let i = 0; i < ids.length; i++) {
          offsets.set(ids[i], (i / (ids.length - 1) - 0.5) * totalSpread);
        }
      }
    }

    // Create new arc entities: raised and styled by family in the conflict
    // profile, flat and solid elsewhere (map-profile.ts styledLines).
    const lineIndex = buildCategoryIndex(categories);
    for (const line of lines) {
      const offset = offsets.get(line.id) ?? 0;
      const family = lineIndex.resolve(line.cat).family;
      const positions = linePositions(line, features.styledLines, offset);
      // A line from before the window is a faint ghost (time-window.ts).
      const age = winStart && winEnd ? lineTimeFactor(line.date, { start: winStart, end: winEnd }, aging) : 1;
      const base = lineToCesiumColor(line.cat, categories);

      const entity = viewer.entities.add({
        name: line.label,
        properties: { lineId: line.id },
        polyline: {
          positions,
          width: lineWidthFor(family),
          material: lineMaterialFor(family, base, features.styledLines, age),
        },
      });
      arcEntitiesRef.current.push(entity);
    }

    return () => {
      if (!viewer.isDestroyed()) {
        arcEntitiesRef.current.forEach(e => {
          try { viewer.entities.remove(e); } catch { /* already removed */ }
        });
      }
      arcEntitiesRef.current = [];
    };
  }, [viewer, lines, categories, features, winStart, winEnd, aging]);

  // ── Selection: dim the other points (the halo names the selection, and
  // useLabelDeclutter hides the labels while it is up) ──
  // Runs after the points effect (same render), so it restyles the entities
  // that effect just created.
  const selectedPointIds = selection.selectedPointIds;
  const active = !!selection.active;
  // ── and the time window: a point from before it is faint and unnamed ──
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const win = winStart && winEnd ? { start: winStart, end: winEnd } : null;
    const named = new Map<Entity, GlobeLabelSpec>();
    for (const [entity, pt] of pointMapRef.current) {
      const selected = !!selectedPointIds?.has(pt.id);
      const inWindow = !win || pointTimeFactor(pt.date, win, pt.base) === 1;
      const age = win ? pointTimeFactor(pt.date, win, pt.base, aging) : 1;
      const alpha = selected ? 1 : (active ? DIMMED_ALPHA : 1) * age;
      if (entity.billboard) entity.billboard.color = Color.WHITE.withAlpha(alpha) as any;
      if (entity.ellipse) entity.ellipse.show = ((!active || selected) && inWindow) as any;
      const label = pointLabelsRef.current.get(entity);
      if (label && inWindow) named.set(entity, label);
    }
    setGlobeLabels(viewer, 'points', named);
    viewer.scene.requestRender();
  }, [viewer, points, categories, selectedPointIds, active, winStart, winEnd, aging]);

  // ── The newest of the window: a thin static ring while time moves (a live
  // tracker or a replay; plan F4b), none while something is selected. Tagged
  // `halo`, so a click passes through it. ──
  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || active || !aging || !winStart || !winEnd) return;
    const rings = newestInWindow(points, { start: winStart, end: winEnd }).map(pt => viewer.entities.add({
      position: Cartesian3.fromDegrees(pt.lon, pt.lat, 0),
      properties: { halo: true, newest: pt.id },
      point: {
        pixelSize: 26,
        color: Color.TRANSPARENT,
        outlineColor: Color.WHITE.withAlpha(0.8),
        outlineWidth: 1.5,
      },
    }));
    viewer.scene.requestRender();
    return () => {
      if (viewer.isDestroyed()) return;
      for (const e of rings) viewer.entities.remove(e);
      viewer.scene.requestRender();
    };
  }, [viewer, points, active, aging, winStart, winEnd]);

  // ── Points close together on screen: one numbered marker (audit F3, as on
  // the 2D map). The selection and the newest of a live window stay out of
  // groups, and so do fronts, bases and ships, which have shapes of their own. ──
  const freshIds = useMemo(
    () => new Set(aging && winStart && winEnd ? newestInWindow(points, { start: winStart, end: winEnd }).map(p => p.id) : []),
    [points, aging, winStart, winEnd],
  );
  const clusterVersion = useMemo(
    () => ({}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, categories, features, selectedPointIds, active, winStart, winEnd, aging, freshIds],
  );
  const clusterCats = useMemo(() => buildCategoryIndex(categories), [categories]);
  const clusterName = selection.clusterName;
  useGlobeClusters(viewer, pointMapRef, clusterVersion, {
    eligible: pt => pt.cat !== 'front'
      && !(features.baseGlyph && (pt.base || isNavalVessel(pt)))
      && !selectedPointIds?.has(pt.id)
      && !freshIds.has(pt.id),
    priority: pt => priorityRef.current.get(pt.id) ?? 0,
    colorOf: pt => clusterCats.resolve(pt.cat).color,
    alphaOf: members => {
      if (active) return DIMMED_ALPHA;
      const win = winStart && winEnd ? { start: winStart, end: winEnd } : null;
      return win ? Math.max(...members.map(m => pointTimeFactor(m.date, win, m.base, aging))) : 1;
    },
    nameOf: (lead, n) => clusterName?.(lead, n) ?? `${n} points: ${lead.label}`,
  });

}
