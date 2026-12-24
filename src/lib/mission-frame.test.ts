import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { earthRotationAngle, missionStage, pathMs, stateAt, toEarthFixed, type Vec3 } from './mission-frame';
import { MissionTrajectorySchema } from './schemas';

const artemis = MissionTrajectorySchema.parse(JSON.parse(readFileSync('trackers/artemis-2/data/mission-trajectory.json', 'utf8')));
const times = artemis.waypoints.map(w => Date.parse(w.t));
const deg = (r: number) => (r * 180) / Math.PI;
const place = (v: Vec3) => ({ lon: deg(Math.atan2(v.y, v.x)), lat: deg(Math.asin(v.z / Math.hypot(v.x, v.y, v.z))) });

describe('the Earth turns under the trajectory', () => {
  it('is at the published angle at J2000, and turns once in a sidereal day', () => {
    const j2000 = Date.UTC(2000, 0, 1, 12);
    expect(deg(earthRotationAngle(j2000))).toBeCloseTo(280.46, 2);
    expect(deg(earthRotationAngle(j2000 + 86_164_100))).toBeCloseTo(280.46, 1);
  });

  it('brings Orion back over the Pacific, on its way to San Diego', () => {
    const end = times[times.length - 1];
    const { lon, lat } = place(toEarthFixed(stateAt(artemis.waypoints, times, end)!.position, earthRotationAngle(end)));
    // 146° W, 18° N at 134 km; unturned it was over Arabia, 51° E.
    expect(lon).toBeCloseTo(-146.1, 1);
    expect(lat).toBeCloseTo(18.25, 1);
    const site = artemis.landingSite!;
    // Fourteen minutes from the end it flies north-east, towards the site.
    expect(site.lon).toBeGreaterThan(lon);
    expect(site.lat).toBeGreaterThan(lat);
    expect(site.lon).toBeCloseTo(-117.8, 1);
  });
});

describe('what is known of the flight', () => {
  const at = (iso: string) => missionStage(artemis, Date.parse(iso));
  it('is on the pad, in the air with no data, in flight, and down', () => {
    expect(at('2026-03-27T00:00:00Z')).toBe('pad');
    expect(at('2026-04-02T00:00:00Z')).toBe('unknown');
    expect(at('2026-04-06T00:00:00Z')).toBe('flight');
    expect(at(artemis.waypoints[artemis.waypoints.length - 1].t)).toBe('flight');
    expect(at('2026-04-11T00:00:00Z')).toBe('unknown');
    expect(at('2026-12-24T00:00:00Z')).toBe('landed');
  });

  it('has the speed of the last position, and nothing past it', () => {
    const end = times[times.length - 1];
    const v = stateAt(artemis.waypoints, times, end)!.velocity;
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(10.99, 1);
    expect(stateAt(artemis.waypoints, times, end + 1)).toBeNull();
    expect(stateAt(artemis.waypoints, times, times[0] - 1)).toBeNull();
    const mid = stateAt(artemis.waypoints, times, (times[10] + times[11]) / 2)!.position;
    expect(mid.x).toBeCloseTo((artemis.waypoints[10].x + artemis.waypoints[11].x) / 2, 6);
  });

  it('holds the path still outside the flight', () => {
    expect(pathMs(artemis, 0)).toBe(times[0]);
    expect(pathMs(artemis, Date.now())).toBe(times[times.length - 1]);
    expect(pathMs(artemis, times[50] + 5)).toBe(times[50] + 5);
  });

  it('enters its last phase where the file ends', () => {
    const reentry = artemis.phases.find(p => p.id === 'reentry')!;
    expect(reentry.start).toBe(artemis.waypoints[artemis.waypoints.length - 1].t);
    expect(reentry.end).toBe(artemis.splashdownTime);
  });
});
