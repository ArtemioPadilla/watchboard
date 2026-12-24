import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  Cartesian3,
  Color,
  JulianDate,
  SampledPositionProperty,
  LagrangePolynomialApproximation,
  ArcType,
  GeometryInstance,
  HeadingPitchRoll,
  Material,
  Matrix3,
  Matrix4,
  PolylineDashMaterialProperty,
  PolylineGeometry,
  PolylineMaterialAppearance,
  Primitive,
  Transforms,
  NearFarScalar,
  CallbackProperty,
  ColorBlendMode,
  Quaternion,
  Simon1994PlanetaryPositions,
  DirectionalLight,
  type Viewer as CesiumViewer,
  type Entity,
} from 'cesium';
import {
  computeTelemetry,
  EMPTY_TELEMETRY,
  type TelemetryState,
} from './mission-helpers';
import type { MissionTrajectory } from '../../../lib/schemas';
import { createSpacecraftIcon } from './cesium-icons';
import { computeSpacecraftOrientation } from './spacecraft-orientation';
import { computeAdaptiveScale, MIN_PIXEL_SIZE } from './spacecraft-scale';
import { isMotionStill } from '../../../lib/motion';
import { MISSION_COLORS } from '../../../lib/layer-colors';
import { earthRotationAngle, missionStage, pathMs, stateAt, toEarthFixed } from '../../../lib/mission-frame';

/** Above this height the camera keeps still among the stars, like the path, and the globe turns under it. */
const SPACE_VIEW_M = 50_000_000;

/** Height from which "Follow it" shows the pad or the landing. */
const SITE_VIEW_M = 1_500_000;

/** An inertial position (metres) in the globe's axes, the Earth having turned `angle`. */
function fixed(v: Cartesian3, angle: number): Cartesian3 {
  const f = toEarthFixed(v, angle);
  return new Cartesian3(f.x, f.y, f.z);
}

/** The way down from the last known position to where it landed: a guess, drawn as one. */
function descentLine(from: Cartesian3, to: Cartesian3): Cartesian3[] {
  const [a, b] = [Cartesian3.magnitude(from), Cartesian3.magnitude(to)];
  return Array.from({ length: 33 }, (_, i) => {
    const p = Cartesian3.lerp(from, to, i / 32, new Cartesian3());
    Cartesian3.normalize(p, p);
    return Cartesian3.multiplyByScalar(p, a + (b - a) * (i / 32), p);
  });
}

interface UseLunarMissionResult {
  telemetryRef: MutableRefObject<TelemetryState>;
  /** Current spacecraft position in meters in the globe's axes, updated per frame; null where there is no data */
  positionRef: MutableRefObject<Cartesian3 | null>;
  trackSpacecraft: () => void;
}

export function useLunarMission(
  viewer: CesiumViewer | null,
  trajectory: MissionTrajectory | null,
  simTimeRef: MutableRefObject<number>,
): UseLunarMissionResult {
  const telemetryRef = useRef<TelemetryState>(EMPTY_TELEMETRY);
  const positionRef = useRef<Cartesian3 | null>(null);
  const entitiesRef = useRef<Entity[]>([]);
  const primitivesRef = useRef<Primitive[]>([]);
  const rafRef = useRef<number>(0);
  const spacecraftEntityRef = useRef<Entity | null>(null);

  useEffect(() => {
    if (!viewer || !trajectory || trajectory.waypoints.length < 2) return;

    try {
      const launchJd = JulianDate.fromIso8601(trajectory.launchTime);
      const splashdownJd = JulianDate.fromIso8601(trajectory.splashdownTime);

      // Our own Moon below, with its texture, stands where the path has it.
      if (viewer.scene.moon) {
        viewer.scene.moon.show = false;
      }

      // The file's positions are inertial. The property only interpolates
      // them; craftAt() turns them into the globe's axes for the moment.
      const positionProperty = new SampledPositionProperty();
      positionProperty.setInterpolationOptions({
        interpolationDegree: 3,
        interpolationAlgorithm: LagrangePolynomialApproximation,
      });

      const times = trajectory.waypoints.map(wp => Date.parse(wp.t));
      const lastMs = times[times.length - 1];
      for (const wp of trajectory.waypoints) {
        const jd = JulianDate.fromIso8601(wp.t);
        const pos = new Cartesian3(wp.x * 1000, wp.y * 1000, wp.z * 1000);
        positionProperty.addSample(jd, pos);
      }

      const siteAt = (site?: { lat: number; lon: number }) => (site ? Cartesian3.fromDegrees(site.lon, site.lat) : null);
      const pad = siteAt(trajectory.launchSite);
      const landing = siteAt(trajectory.landingSite);
      /** Where the craft is over the turning Earth, or null where nobody recorded it. */
      const craftAt = (ms: number): Cartesian3 | null => {
        const stage = missionStage(trajectory, ms);
        if (stage === 'pad') return pad;
        if (stage === 'landed') return landing;
        const pos = stage === 'flight' ? positionProperty.getValue(JulianDate.fromDate(new Date(ms))) : undefined;
        return pos ? fixed(pos, earthRotationAngle(ms)) : null;
      };

      // The path and the Moon's stand still among the stars: one line each,
      // turned as a whole every frame (`tick`) instead of point by point.
      const addPath = (positions: Cartesian3[], width: number, color: string, glow: number, alpha: number) => {
        const look = (g: number, a: number) => new PolylineMaterialAppearance({
          material: Material.fromType('PolylineGlow', { color: Color.fromCssColorString(color).withAlpha(a), glowPower: g, taperPower: 1 }),
        });
        primitivesRef.current.push(viewer.scene.primitives.add(new Primitive({
          geometryInstances: new GeometryInstance({
            geometry: new PolylineGeometry({ positions, width, arcType: ArcType.NONE, vertexFormat: PolylineMaterialAppearance.VERTEX_FORMAT }),
          }),
          appearance: look(glow, alpha),
          depthFailAppearance: look(glow / 2, alpha / 2),
          asynchronous: false,
        })) as Primitive);
      };
      addPath(trajectory.waypoints.map(wp => new Cartesian3(wp.x * 1000, wp.y * 1000, wp.z * 1000)), 3, MISSION_COLORS.path, 0.4, 0.8);
      const lastKnown = craftAt(lastMs);
      let descent: Entity | null = null;
      if (landing && lastKnown) {
        descent = viewer.entities.add({
          polyline: {
            positions: descentLine(lastKnown, landing),
            width: 2,
            arcType: ArcType.NONE,
            material: new PolylineDashMaterialProperty({ color: Color.fromCssColorString(MISSION_COLORS.path) }),
          },
        });
        entitiesRef.current.push(descent);
      }

      const MOON_RADIUS_M = 1_737_400;
      const moonAt = (ms: number) => Simon1994PlanetaryPositions.computeMoonPositionInEarthInertialFrame(JulianDate.fromDate(new Date(ms)));

      // The Moon's own path while the mission lasted.
      const MOON_TRAIL_STEPS = 200;
      const missionStartMs = Date.parse(trajectory.launchTime);
      const missionEndMs = Date.parse(trajectory.splashdownTime);
      addPath(
        Array.from({ length: MOON_TRAIL_STEPS + 1 }, (_, i) => Cartesian3.clone(moonAt(missionStartMs + (i / MOON_TRAIL_STEPS) * (missionEndMs - missionStartMs)))),
        1.5, MISSION_COLORS.moon, 0.3, 0.4,
      );
      /** Where the Moon stands beside the path. */
      const shownMoon = new CallbackProperty(() => {
        const ms = pathMs(trajectory, simTimeRef.current);
        return fixed(moonAt(ms), earthRotationAngle(ms));
      }, false);
      const sunAt = (ms: number) => fixed(
        Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(JulianDate.fromDate(new Date(ms))),
        earthRotationAngle(ms),
      );

      // The Sun lights the craft and the Moon from where it is; `tick` moves it.
      const sunJ2000 = sunAt(simTimeRef.current || missionStartMs);
      const sunDir = Cartesian3.normalize(
        Cartesian3.negate(sunJ2000, new Cartesian3()), new Cartesian3(),
      );
      viewer.scene.light = new DirectionalLight({ direction: sunDir });
      viewer.scene.globe.enableLighting = true;

      // Moon — glTF model with texture + normals (supports PBR lighting)
      // Model is ~2 units across, Moon radius = 1,737,400 m → scale = 1,737,400
      const moonModelUri = '/models/moon.glb';
      const moonEntity = viewer.entities.add({
        position: shownMoon as any,
        model: {
          uri: moonModelUri,
          scale: MOON_RADIUS_M,
          minimumPixelSize: 8,
        },
      });
      entitiesRef.current.push(moonEntity);

      // Moon label entity (labels need Entity API)
      const moonLabelEntity = viewer.entities.add({
        position: shownMoon as any,
        label: {
          text: 'MOON',
          font: "12px 'DM Sans', sans-serif",
          fillColor: Color.fromCssColorString(MISSION_COLORS.moon),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          pixelOffset: { x: 0, y: -24 } as any,
          scaleByDistance: new NearFarScalar(1e6, 1.0, 1e9, 0.1),
        },
      });
      entitiesRef.current.push(moonLabelEntity);

      // Sun entity — bright yellow point with label
      // Sun is ~150M km away, so it's always a point. We use a large point
      // with glow that stays visible at any zoom.
      const sunEntity = viewer.entities.add({
        position: new CallbackProperty(() => sunAt(simTimeRef.current || missionStartMs), false) as any,
        point: {
          pixelSize: 20,
          color: Color.fromCssColorString(MISSION_COLORS.sun),
          outlineColor: Color.fromCssColorString(MISSION_COLORS.sunEdge),
          outlineWidth: 4,
          scaleByDistance: new NearFarScalar(1e9, 20, 1e12, 6),
        },
        label: {
          text: 'SUN',
          font: "12px 'DM Sans', sans-serif",
          fillColor: Color.fromCssColorString(MISSION_COLORS.sunEdge),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          pixelOffset: { x: 0, y: -20 } as any,
          scaleByDistance: new NearFarScalar(1e9, 1.0, 1e12, 0.2),
        },
      });
      entitiesRef.current.push(sunEntity);

      // Spacecraft entity — 3D model with velocity-aligned orientation
      const modelUri = '/models/orion-spacecraft.glb';

      // Hidden where nothing is known (`tick`), so the last place it was seen
      // only matters to a camera that was following it.
      const positionCallback = new CallbackProperty(() => craftAt(simTimeRef.current) ?? positionRef.current ?? lastKnown ?? undefined, false);

      // In flight: velocity alignment + phase overrides, turned with the
      // Earth like the position. On the ground it stands upright.
      const orientationCallback = new CallbackProperty(() => {
        const ms = simTimeRef.current;
        if (missionStage(trajectory, ms) !== 'flight') {
          const at = craftAt(ms);
          return at ? Transforms.headingPitchRollQuaternion(at, new HeadingPitchRoll()) : Quaternion.IDENTITY;
        }
        const inertial = computeSpacecraftOrientation(positionProperty, JulianDate.fromDate(new Date(ms)), trajectory.phases);
        if (!inertial) return Quaternion.IDENTITY;
        const turn = Quaternion.fromAxisAngle(Cartesian3.UNIT_Z, -earthRotationAngle(ms));
        return Quaternion.multiply(turn, inertial, new Quaternion());
      }, false);

      // Common label config shared by model and billboard entities
      const labelConfig = {
        text: 'ORION',
        font: "600 14px 'DM Sans', sans-serif",
        fillColor: Color.fromCssColorString(MISSION_COLORS.craft),
        outlineColor: Color.BLACK,
        outlineWidth: 3,
        style: 2,
        pixelOffset: { x: 0, y: -28 } as any,
        scaleByDistance: new NearFarScalar(1e5, 1.2, 5e8, 0.15),
      };

      // Start with billboard — upgrade to 3D model once we confirm the .glb is reachable
      const spacecraftEntity = viewer.entities.add({
        position: positionCallback as any,
        billboard: {
          image: createSpacecraftIcon(),
          scale: 1.0,
          scaleByDistance: new NearFarScalar(1e5, 1.2, 5e8, 0.15),
          color: Color.WHITE,
        },
        label: labelConfig,
      });
      entitiesRef.current.push(spacecraftEntity);
      spacecraftEntityRef.current = spacecraftEntity;

      // Async upgrade: verify model is reachable, then swap billboard → 3D model
      fetch(modelUri, { method: 'HEAD' }).then(resp => {
        if (!resp.ok) throw new Error(`Model HEAD ${resp.status}`);
        // Model exists — swap to 3D
        (spacecraftEntity as any).billboard = undefined;
        (spacecraftEntity as any).orientation = orientationCallback;
        (spacecraftEntity as any).model = {
          uri: modelUri,
          minimumPixelSize: MIN_PIXEL_SIZE,
          scale: new CallbackProperty(() => {
            const pos = craftAt(simTimeRef.current);
            return pos ? computeAdaptiveScale(viewer, pos) : 1_000;
          }, false) as any,
          silhouetteColor: Color.fromCssColorString(MISSION_COLORS.craft),
          silhouetteSize: 1.0,
          colorBlendMode: ColorBlendMode.HIGHLIGHT,
        };
        console.log('[lunar-mission] Upgraded spacecraft to 3D model');
      }).catch(e => {
        console.warn('[lunar-mission] 3D model unavailable, keeping billboard:', e);
      });

      console.log(`[lunar-mission] Loaded ${trajectory.waypoints.length} waypoints, static polyline + tracked entity`);

      const turn = new Matrix3();
      let lastAngle: number | null = null;

      // Per-frame: turn the paths, move the Sun, read the instruments.
      const tick = () => {
        try {
          const simMs = simTimeRef.current;
          if (!simMs) { rafRef.current = requestAnimationFrame(tick); return; }
          const currentJd = JulianDate.fromDate(new Date(simMs));

          const angle = earthRotationAngle(pathMs(trajectory, simMs));
          if (angle !== lastAngle) {
            Matrix3.fromRotationZ(-angle, turn);
            for (const p of primitivesRef.current) p.modelMatrix = Matrix4.fromRotationTranslation(turn, Cartesian3.ZERO, p.modelMatrix);
            // From far away the path is the picture: the camera turns with
            // it, or a day of flight would spin it once around the reader.
            if (lastAngle !== null && !viewer.trackedEntity && viewer.camera.positionCartographic.height > SPACE_VIEW_M) {
              viewer.camera.rotate(Cartesian3.UNIT_Z, angle - lastAngle);
            }
            lastAngle = angle;
          }

          const pos = craftAt(simMs);
          positionRef.current = pos;
          spacecraftEntity.show = !!pos;
          // It meets the path only once the Earth has turned to where it was.
          if (descent) descent.show = simMs >= lastMs;

          const v = stateAt(trajectory.waypoints, times, simMs)?.velocity;
          const speed = v ? Math.hypot(v.x, v.y, v.z) : pos ? 0 : null;
          telemetryRef.current = computeTelemetry(
            pos, speed, fixed(moonAt(simMs), earthRotationAngle(simMs)), launchJd, currentJd, splashdownJd, trajectory.phases,
          );

          const light = viewer.scene.light as DirectionalLight;
          if (light?.direction) {
            Cartesian3.negate(sunAt(simMs), light.direction);
            Cartesian3.normalize(light.direction, light.direction);
          }

        } catch (e) {
          console.warn('[lunar-mission] tick error:', e);
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);

    } catch (e) {
      console.error('[lunar-mission] init error:', e);
    }

    return () => {
      cancelAnimationFrame(rafRef.current);
      for (const entity of entitiesRef.current) {
        try { viewer.entities.remove(entity); } catch {}
      }
      entitiesRef.current = [];
      for (const p of primitivesRef.current) {
        try { viewer.scene.primitives.remove(p); } catch {}
      }
      primitivesRef.current = [];
      spacecraftEntityRef.current = null;
    };
  }, [viewer, trajectory]);

  const trackSpacecraft = () => {
    if (!viewer || !trajectory) return;
    const stage = missionStage(trajectory, simTimeRef.current);
    if (stage === 'flight' && spacecraftEntityRef.current) {
      viewer.trackedEntity = spacecraftEntityRef.current;
      return;
    }
    // On the ground there is nothing to follow: show the coast it is by.
    const site = simTimeRef.current < Date.parse(trajectory.waypoints[0].t) ? trajectory.launchSite : trajectory.landingSite;
    if (!site) return;
    viewer.trackedEntity = undefined;
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(site.lon, site.lat, SITE_VIEW_M),
      duration: isMotionStill() ? 0 : 2,
    });
  };

  return { telemetryRef, positionRef, trackSpacecraft };
}
