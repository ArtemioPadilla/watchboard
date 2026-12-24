/**
 * mission-frame.ts — where a spacecraft is over the turning Earth.
 *
 * NASA publishes a trajectory (an OEM file) in inertial axes (EME2000),
 * which do not turn with the Earth, and the globe's axes do. Drawn as if
 * they were the same, Orion came down in the Arabian desert instead of the
 * Pacific. Everything here turns inertial positions into the globe's axes
 * with the Earth Rotation Angle; precession since 2000 is left out (0.15°,
 * less than the width of the line).
 *
 * Pure numbers; useLunarMission.ts turns them into Cesium objects.
 */
import type { MissionTrajectory, MissionWaypoint } from './schemas';

export interface Vec3 { x: number; y: number; z: number }

/** How far the Earth has turned at that moment, radians in [0, 2π) (IAU 2000, UT1 ≈ UTC). */
export function earthRotationAngle(ms: number): number {
  const days = ms / 86_400_000 + 2_440_587.5 - 2_451_545;
  const turns = 0.779057273264 + 1.00273781191135448 * days;
  return 2 * Math.PI * (turns - Math.floor(turns));
}

/** An inertial vector in the globe's axes, the Earth having turned `angle`. */
export function toEarthFixed(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c + v.y * s, y: v.y * c - v.x * s, z: v.z };
}

/**
 * pad: not launched. landed: down in the water. flight: the file has it.
 * unknown: in the air before the file's first position or after its last;
 * nothing is shown there instead of repeating the nearest one.
 */
export type MissionStage = 'pad' | 'unknown' | 'flight' | 'landed';

type Times = Pick<MissionTrajectory, 'launchTime' | 'splashdownTime' | 'waypoints'>;

const firstMs = (t: Times) => Date.parse(t.waypoints[0].t);
const lastMs = (t: Times) => Date.parse(t.waypoints[t.waypoints.length - 1].t);

export function missionStage(t: Times, ms: number): MissionStage {
  if (ms < Date.parse(t.launchTime)) return 'pad';
  if (ms >= Date.parse(t.splashdownTime)) return 'landed';
  return ms >= firstMs(t) && ms <= lastMs(t) ? 'flight' : 'unknown';
}

/**
 * The moment the path is drawn for. The path stands still among the stars
 * and turns over the globe, so before and after the flight it stays as it
 * was at its first and last position: it ends where Orion came down.
 */
export function pathMs(t: Times, ms: number): number {
  return Math.min(lastMs(t), Math.max(firstMs(t), ms));
}

/** Position (km) and velocity (km/s) in inertial axes at `ms`, or null outside the file. `times` are the waypoints' ms. */
export function stateAt(waypoints: readonly MissionWaypoint[], times: readonly number[], ms: number): { position: Vec3; velocity: Vec3 } | null {
  const last = waypoints.length - 1;
  if (!(ms >= times[0] && ms <= times[last])) return null;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= ms) lo = mid; else hi = mid;
  }
  const a = waypoints[lo];
  const b = waypoints[hi];
  const f = hi === lo ? 0 : (ms - times[lo]) / (times[hi] - times[lo]);
  const mix = (p: number, q: number) => p + f * (q - p);
  return {
    position: { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z) },
    velocity: { x: mix(a.vx, b.vx), y: mix(a.vy, b.vy), z: mix(a.vz, b.vz) },
  };
}
