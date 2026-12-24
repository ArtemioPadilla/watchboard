import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  Cartesian3,
  Color,
  JulianDate,
  CallbackProperty,
  PolylineArrowMaterialProperty,
  type Viewer as CesiumViewer,
  type Entity,
} from 'cesium';
import type { MissionTrajectory } from '../../../lib/schemas';
import { computeVectorSet, type VectorSet } from './mission-vectors';
import { earthRotationAngle, stateAt, toEarthFixed, type Vec3 } from '../../../lib/mission-frame';
import { VECTOR_COLORS } from '../../../lib/layer-colors';
// Arrow scaling uses camera distance directly (not spacecraft-scale)

export interface VectorToggles {
  velocity: boolean;
  gravityEarth: boolean;
  gravityMoon: boolean;
  thrust: boolean;
}

export const DEFAULT_VECTOR_TOGGLES: VectorToggles = {
  velocity: false,
  gravityEarth: false,
  gravityMoon: false,
  thrust: false,
};

interface VectorConfig {
  key: keyof VectorToggles;
  color: string;
  width: number;
  /** Arrow length as multiple of spacecraft model scale */
  lengthMultiplier: number;
  /** Max expected magnitude for normalization */
  maxMagnitude: number;
}

// Arrow length = minLen + normalized * (maxLen - minLen)
// minLen = 3× ship scale (always visible), maxLen = multiplier × ship scale
const VECTOR_CONFIGS: VectorConfig[] = [
  { key: 'velocity', color: VECTOR_COLORS.velocity, width: 14, lengthMultiplier: 10, maxMagnitude: 11000 },    // cyan-green (distinct from trajectory blue)
  { key: 'gravityEarth', color: VECTOR_COLORS.gravityEarth, width: 12, lengthMultiplier: 8, maxMagnitude: 10 },    // bright orange
  { key: 'gravityMoon', color: VECTOR_COLORS.gravityMoon, width: 12, lengthMultiplier: 8, maxMagnitude: 1.6 },    // bright purple
  { key: 'thrust', color: VECTOR_COLORS.thrust, width: 16, lengthMultiplier: 12, maxMagnitude: 10 },          // bright red, thickest
];

const THRUST_DT = 30;

const toMetres = (km: Vec3) => new Cartesian3(km.x * 1000, km.y * 1000, km.z * 1000);

export function useMissionVectors(
  viewer: CesiumViewer | null,
  trajectory: MissionTrajectory | null,
  simTimeRef: MutableRefObject<number>,
  toggles: VectorToggles,
) {
  const entitiesRef = useRef<Map<string, Entity>>(new Map());
  const vectorsRef = useRef<VectorSet | null>(null);
  const waypointMsRef = useRef<number[] | null>(null);

  // Pre-parse waypoint timestamps once
  useEffect(() => {
    if (!trajectory) { waypointMsRef.current = null; return; }
    waypointMsRef.current = trajectory.waypoints.map(wp => new Date(wp.t).getTime());
  }, [trajectory]);

  // Per-frame vector computation
  useEffect(() => {
    if (!viewer || !trajectory || trajectory.waypoints.length < 3) return undefined;
    const wps = trajectory.waypoints;

    // Use CesiumJS preRender event instead of RAF — fires exactly once per
    // CesiumJS frame, synchronized with the render loop (no 1-frame lag).
    // The forces are worked out in the trajectory's own inertial axes and
    // then turned into the globe's; outside the data there are none.
    const onPreRender = () => {
      const simMs = simTimeRef.current;
      const wpMs = waypointMsRef.current;
      const now = wpMs && stateAt(wps, wpMs, simMs);
      if (!wpMs || !now) { vectorsRef.current = null; return; }
      const set = computeVectorSet(
        toMetres(now.position), now.velocity,
        stateAt(wps, wpMs, simMs - THRUST_DT * 1000)?.velocity ?? null,
        stateAt(wps, wpMs, simMs + THRUST_DT * 1000)?.velocity ?? null,
        THRUST_DT, JulianDate.fromDate(new Date(simMs)),
      );
      const angle = earthRotationAngle(simMs);
      const turned = (v: Cartesian3) => { const f = toEarthFixed(v, angle); return new Cartesian3(f.x, f.y, f.z); };
      vectorsRef.current = {
        velocity: turned(set.velocity),
        gravityEarth: turned(set.gravityEarth),
        gravityMoon: turned(set.gravityMoon),
        thrust: turned(set.thrust),
      };
    };
    viewer.scene.preRender.addEventListener(onPreRender);
    return () => { viewer.scene.preRender.removeEventListener(onPreRender); };
  }, [viewer, trajectory]);

  // Create/destroy arrow entities when toggles change
  useEffect(() => {
    if (!viewer || !trajectory) return;
    const existing = entitiesRef.current;
    const wps = trajectory.waypoints;

    for (const config of VECTOR_CONFIGS) {
      const isOn = toggles[config.key];
      const hasEntity = existing.has(config.key);

      if (isOn && !hasEntity) {
        const wpMs = waypointMsRef.current;
        const entity = viewer.entities.add({
          polyline: {
            positions: new CallbackProperty(() => {
              const vecs = vectorsRef.current;
              if (!vecs || !wpMs) return [Cartesian3.ZERO, Cartesian3.ZERO];

              // Compute position directly from waypoints at render time
              // (not from positionRef which may be 1 frame stale)
              const simMs = simTimeRef.current;
              const now = stateAt(wps, wpMs, simMs);
              const scPos = now && toMetres(toEarthFixed(now.position, earthRotationAngle(simMs)));
              if (!scPos) return [Cartesian3.ZERO, Cartesian3.ZERO];

              const vec = vecs[config.key];
              const mag = Cartesian3.magnitude(vec);
              if (mag < 1e-10) return [scPos, scPos];

              // Arrow length as fraction of camera distance — works at all zoom levels.
              // Camera distance is the ground truth for "what's visible on screen".
              const cameraDist = Cartesian3.distance(viewer.camera.positionWC, scPos);
              const normalizedMag = Math.min(1, mag / config.maxMagnitude);
              const minFrac = 0.03;  // 3% of view = always visible
              const maxFrac = 0.03 + 0.12 * config.lengthMultiplier / 12;
              const arrowLength = cameraDist * (minFrac + normalizedMag * (maxFrac - minFrac));

              // Arrow starts at spacecraft center (no offset — cleaner look)
              const dir = Cartesian3.normalize(vec, new Cartesian3());
              const end = Cartesian3.add(
                scPos,
                Cartesian3.multiplyByScalar(dir, arrowLength, new Cartesian3()),
                new Cartesian3(),
              );
              return [scPos, end];
            }, false),
            width: config.width,
            material: new PolylineArrowMaterialProperty(
              Color.fromCssColorString(config.color),
            ),
            depthFailMaterial: new PolylineArrowMaterialProperty(
              Color.fromCssColorString(config.color).withAlpha(0.4),
            ),
          },
        });
        existing.set(config.key, entity);
      } else if (!isOn && hasEntity) {
        const entity = existing.get(config.key)!;
        viewer.entities.remove(entity);
        existing.delete(config.key);
      }
    }

    return () => {
      for (const [, entity] of existing) {
        try { viewer.entities.remove(entity); } catch {}
      }
      existing.clear();
    };
  }, [viewer, trajectory, toggles.velocity, toggles.gravityEarth, toggles.gravityMoon, toggles.thrust]);

  return { vectorsRef };
}
