/**
 * useLabelDeclutter — labels on the 3D globe never overlap (audit F3).
 *
 * Point labels used to be on for every base, front and tier-1 point and off
 * for the rest, whatever the camera showed: on iran-conflict about seventy
 * names piled up over the Gulf at the theatre view, and a tier-2 strike
 * alone on screen had none. The overlay layers' labels shrank to 4 px
 * instead. Now every label is registered in globe-labels.ts and the same
 * rule as the 2D map (map-declutter.ts placeLabels, Mapbox's
 * symbol-sort-key) decides which show: projected to the screen, highest
 * priority first, one that would overlap a placed label or cover another
 * point's marker is left out (audit F5), and so is one behind the globe,
 * off the canvas or past its layer's distance.
 *
 * Runs after a render in which the camera moved, at most every
 * PLACE_INTERVAL_MS, plus once when the camera settles, so a drag costs a
 * few hundred projections a tenth of a second, not one per frame.
 */
import { useEffect, useRef } from 'react';
import {
  Cartesian2,
  Cartesian3,
  Ellipsoid,
  EllipsoidalOccluder,
  JulianDate,
  Matrix4,
  SceneTransforms,
  type Viewer as CesiumViewer,
} from 'cesium';
import { estimateLabelWidth, markerBox, placeLabels, type LabelCandidate, type Obstacle } from '../../../lib/map-declutter';
import { nearFarScale, renderedLabelPx } from '../../../lib/globe-label-size';
import { globeLabels, onGlobeLabelsChange } from './globe-labels';

const PLACE_INTERVAL_MS = 120;
/** Empty space kept around each label. */
const LABEL_PAD_PX = 4;
/** Line height over font size. */
const LINE_HEIGHT = 1.2;

export function useLabelDeclutter(
  viewer: CesiumViewer | null,
  /** False while something is selected: the selection halo names it. */
  enabled: boolean,
): void {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const placeRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const scene = viewer.scene;
    const lastView = new Matrix4();
    let lastPlaced = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const scratch = new Cartesian2();

    const place = () => {
      if (viewer.isDestroyed()) return;
      lastPlaced = performance.now();
      Matrix4.clone(scene.camera.viewMatrix, lastView);
      const all = Array.from(globeLabels(viewer));
      let shown = new Set<string>();
      if (enabledRef.current && all.length) {
        const canvas = scene.canvas;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const eye = scene.camera.positionWC;
        const occluder = new EllipsoidalOccluder(Ellipsoid.WGS84, eye);
        const time = viewer.clock.currentTime ?? JulianDate.now();
        const cands: LabelCandidate[] = [];
        const obstacles: Obstacle[] = [];
        for (const [entity, spec, layer] of all) {
          if (!entity.isShowing) continue;
          const pos: Cartesian3 | undefined = entity.position?.getValue(time);
          if (!pos || !occluder.isPointVisible(pos)) continue;
          const dist = Cartesian3.distance(eye, pos);
          const win = SceneTransforms.worldToWindowCoordinates(scene, pos, scratch);
          if (!win || win.x < 0 || win.y < 0 || win.x > w || win.y > h) continue;
          const id = `${layer}:${spec.id}`;
          // Its marker: no other label may cover it, named or not.
          if (spec.marker) {
            const k = spec.marker.scale ? nearFarScale(...spec.marker.scale, dist) : 1;
            obstacles.push(markerBox(win.x, win.y, spec.marker.r * k, id));
          }
          const px = spec.scaling ? renderedLabelPx(spec.scaling, dist) : spec.px;
          if (!px) continue;
          const lines = spec.text.split('\n');
          const boxW = Math.max(...lines.map(l => estimateLabelWidth(l, px, 0.6)));
          const boxH = Math.ceil(lines.length * px * LINE_HEIGHT) + 4;
          cands.push({
            id,
            x: win.x,
            y: win.y,
            w: boxW,
            h: boxH,
            priority: spec.priority,
            offset: spec.centred ? -boxH / 2 : (spec.offset ?? 8),
          });
        }
        shown = placeLabels(cands, { pad: LABEL_PAD_PX, obstacles });
      }
      let changed = false;
      const now = JulianDate.now();
      for (const [entity, spec, layer] of all) {
        if (!entity.label) continue;
        const want = shown.has(`${layer}:${spec.id}`);
        if ((entity.label.show?.getValue(now) ?? true) !== want) {
          entity.label.show = want as never;
          changed = true;
        }
      }
      if (changed) scene.requestRender();
    };
    placeRef.current = place;

    const onPostRender = () => {
      if (Matrix4.equalsEpsilon(scene.camera.viewMatrix, lastView, 1e-9)) return;
      clearTimeout(settle);
      // One more placement once the camera stops, whatever the throttle did.
      settle = setTimeout(place, PLACE_INTERVAL_MS + 30);
      if (performance.now() - lastPlaced >= PLACE_INTERVAL_MS) place();
    };
    const removeRender = scene.postRender.addEventListener(onPostRender);
    // A layer that adds or drops labels is placed on the next frame, once,
    // however many layers changed in the same render.
    let frame = 0;
    const removeChange = onGlobeLabelsChange(viewer, () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); });
    });
    place();
    return () => {
      removeRender();
      removeChange();
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      placeRef.current = () => {};
    };
  }, [viewer]);

  // A selection made or cleared: place again now.
  useEffect(() => {
    placeRef.current();
  }, [enabled]);
}
