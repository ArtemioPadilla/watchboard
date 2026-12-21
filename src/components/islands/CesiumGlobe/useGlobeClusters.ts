/**
 * useGlobeClusters — points close together on screen share one numbered
 * marker on the 3D globe, as on the 2D map (audit F3, map-declutter.ts
 * clusterOnScreen; radius GLOBE_CLUSTER_RADIUS_PX).
 *
 * The 2D map grouped its points from F3 on; the globe drew every one, so
 * gaza-war's 40-odd points in a strip 40 km long were one blob of icons a
 * click could not tell apart. Now, after the camera moves (at most every
 * PLACE_INTERVAL_MS, plus once when it settles), the drawn points are
 * projected to the screen and grouped: the lead point keeps its label and
 * its place but trades its icon for a disc with the count, the others are
 * hidden, and a click on the disc selects the group as a stack, which the
 * selection card lists (map-selection.ts). Zooming in splits it.
 *
 * The owner says which points may join (`eligible`: regular points of the
 * window, never the selection or the newest of a live window) and how
 * strongly to draw each disc (`alphaOf`); it hands the entities over in
 * `pointsRef`, which it rebuilds whenever its data changes, and bumps
 * `version` when it does.
 */
import { useEffect, useRef } from 'react';
import {
  Cartesian2,
  Cartesian3,
  Color,
  Ellipsoid,
  EllipsoidalOccluder,
  HorizontalOrigin,
  JulianDate,
  Matrix4,
  SceneTransforms,
  VerticalOrigin,
  type Entity,
  type Viewer as CesiumViewer,
} from 'cesium';
import type { MapPoint } from '../../../lib/schemas';
import { clusterMarkerSize, clusterOnScreen, type ScreenItem } from '../../../lib/map-declutter';
import { clusterIcon } from './cesium-icons';
import { setGlobeLabels, type GlobeLabelSpec } from './globe-labels';

const PLACE_INTERVAL_MS = 120;
/**
 * Wider than the 2D map's CLUSTER_RADIUS_PX: a disc is 22 px across and is
 * drawn at that size at every distance (its count must stay readable), so
 * two discs led from closer than this would overlap. On gaza-war's first
 * view the 2D radius left five discs piled on one another.
 */
export const GLOBE_CLUSTER_RADIUS_PX = 24;

export interface GlobeClusterOptions {
  /** May this point join a group now? */
  eligible: (pt: MapPoint) => boolean;
  /** Higher leads its group (map-declutter.ts labelPriority). */
  priority: (pt: MapPoint) => number;
  /** The disc's colour: the lead point's category. */
  colorOf: (pt: MapPoint) => string;
  /** The disc's opacity, from its members (time window, selection dimming). */
  alphaOf: (members: readonly MapPoint[]) => number;
  /** Accessible name of a disc. */
  nameOf: (lead: MapPoint, count: number) => string;
}

/** The ids a disc entity stands for, newest first (`properties.clusterIds`). */
export function clusterIdsOf(entity: Entity, time: JulianDate): string[] | null {
  const ids = entity.properties?.clusterIds?.getValue(time);
  return Array.isArray(ids) ? ids : null;
}

const byNewest = (a: MapPoint, b: MapPoint) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.label.localeCompare(b.label));

export function useGlobeClusters(
  viewer: CesiumViewer | null,
  pointsRef: React.RefObject<Map<Entity, MapPoint>>,
  version: unknown,
  options: GlobeClusterOptions,
): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const placeRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const scene = viewer.scene;
    const lastView = new Matrix4();
    const scratch = new Cartesian2();
    let lastPlaced = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let discs: Entity[] = [];
    let hidden: Entity[] = [];
    let leads: Entity[] = [];

    const restore = () => {
      for (const e of hidden) e.show = true;
      for (const e of leads) if (e.billboard) e.billboard.show = true as never;
      for (const d of discs) viewer.entities.remove(d);
      if (discs.length) setGlobeLabels(viewer, 'clusters', null);
      hidden = [];
      leads = [];
      discs = [];
    };

    const place = () => {
      if (viewer.isDestroyed()) return;
      lastPlaced = performance.now();
      Matrix4.clone(scene.camera.viewMatrix, lastView);
      const opts = optionsRef.current;
      const had = discs.length > 0;
      restore();
      const canvas = scene.canvas;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const eye = scene.camera.positionWC;
      const occluder = new EllipsoidalOccluder(Ellipsoid.WGS84, eye);
      const time = viewer.clock.currentTime ?? JulianDate.now();
      const items: ScreenItem<{ entity: Entity; pt: MapPoint; pos: Cartesian3 }>[] = [];
      for (const [entity, pt] of pointsRef.current ?? []) {
        if (!opts.eligible(pt)) continue;
        const pos: Cartesian3 | undefined = entity.position?.getValue(time);
        if (!pos || !occluder.isPointVisible(pos)) continue;
        const win = SceneTransforms.worldToWindowCoordinates(scene, pos, scratch);
        if (!win || win.x < 0 || win.y < 0 || win.x > w || win.y > h) continue;
        items.push({ item: { entity, pt, pos }, x: win.x, y: win.y, priority: opts.priority(pt) });
      }
      for (const group of clusterOnScreen(items, GLOBE_CLUSTER_RADIUS_PX)) {
        if (group.length < 2) continue;
        const [lead, ...rest] = group;
        const members = group.map(g => g.pt);
        const image = clusterIcon(group.length, opts.colorOf(lead.pt));
        if (!image) continue;
        // The lead keeps its label (useLabelDeclutter still places it); the
        // others are hidden whole, label included.
        if (lead.entity.billboard) lead.entity.billboard.show = false as never;
        leads.push(lead.entity);
        for (const r of rest) {
          r.entity.show = false;
          hidden.push(r.entity);
        }
        const size = clusterMarkerSize(group.length);
        discs.push(viewer.entities.add({
          position: Cartesian3.clone(lead.pos),
          name: opts.nameOf(lead.pt, group.length),
          properties: { clusterIds: [...members].sort(byNewest).map(m => m.id) },
          billboard: {
            image: image as never,
            width: size,
            height: size,
            color: Color.WHITE.withAlpha(opts.alphaOf(members)),
            verticalOrigin: VerticalOrigin.CENTER,
            horizontalOrigin: HorizontalOrigin.CENTER,
          },
        }));
      }
      // No label may cover a disc (useLabelDeclutter reads these as obstacles: no text).
      if (discs.length) {
        const obstacles = new Map<Entity, GlobeLabelSpec>(discs.map((d, i) => [d, {
          id: `cluster-${i}`, priority: 0, text: '', px: 0,
          marker: { r: (d.billboard?.width?.getValue(time) ?? 22) / 2 },
        }]));
        setGlobeLabels(viewer, 'clusters', obstacles);
      }
      if (had || discs.length) scene.requestRender();
    };
    placeRef.current = place;

    const onPostRender = () => {
      if (Matrix4.equalsEpsilon(scene.camera.viewMatrix, lastView, 1e-9)) return;
      clearTimeout(settle);
      settle = setTimeout(place, PLACE_INTERVAL_MS + 30);
      if (performance.now() - lastPlaced >= PLACE_INTERVAL_MS) place();
    };
    const removeRender = scene.postRender.addEventListener(onPostRender);
    place();
    return () => {
      removeRender();
      clearTimeout(settle);
      placeRef.current = () => {};
      if (!viewer.isDestroyed()) {
        restore();
        scene.requestRender();
      }
    };
  }, [viewer]);

  // New points, a new window or a selection made: group again now.
  useEffect(() => {
    placeRef.current();
  }, [version]);
}
