import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  altitudeBucket,
  isNear,
  clusterByDistance,
  clusterRadiusKm,
  kmPerPixel,
  viewHeightBucket,
  CLUSTER_MIN_PX,
  centralAngleDeg,
  placeCounters,
  haversineKm,
  mergePendingPins,
  mostRecentPoints,
  worstSeverity,
} from './home-globe';

const key = (x: { s: string }) => x.s;

describe('haversineKm', () => {
  it('measures great-circle distance', () => {
    expect(haversineKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(111.2, 0);
    expect(haversineKm({ lat: 19.43, lon: -99.13 }, { lat: 19.43, lon: -99.13 })).toBe(0);
  });
});

describe('clusterByDistance', () => {
  const pts = [
    { s: 'gaza', lat: 31.4, lon: 34.4 },
    { s: 'israel', lat: 31.5, lon: 34.8 },
    { s: 'mexico', lat: 19.43, lon: -99.13 },
    { s: 'amlo', lat: 19.43, lon: -99.13 },
    { s: 'lebanon', lat: 33.9, lon: 35.9 },
  ];

  it('keeps every item, each in exactly one cluster', () => {
    const cl = clusterByDistance(pts, 150, key);
    expect(cl.flatMap(c => c.members).map(key).sort()).toEqual(pts.map(key).sort());
  });

  it('places a cluster at the true position of its highest-priority member', () => {
    const prio = (x: { s: string }) => (x.s === 'israel' ? 10 : 0);
    const cl = clusterByDistance(pts, 150, key, prio);
    const ig = cl.find(c => c.members.some(m => m.s === 'gaza'))!;
    expect(ig.id).toBe('israel');
    expect([ig.lat, ig.lon]).toEqual([31.5, 34.8]);
    expect(ig.members.map(key)).toEqual(['israel', 'gaza']);
  });

  it('splits as the radius shrinks, but never trackers that share one centre', () => {
    expect(clusterByDistance(pts, 400, key).length).toBe(2);
    const close = clusterByDistance(pts, clusterRadiusKm(0.1), key);
    expect(close.find(c => c.id === 'mexico')!.members.map(key)).toEqual(['mexico', 'amlo']);
    expect(close.find(c => c.id === 'gaza')!.members).toHaveLength(1);
  });

  it('groups the corpus into fewer markers than trackers, with no nudged positions', () => {
    const root = path.resolve(import.meta.dirname, '../..');
    const hubs: { s: string; lat: number; lon: number }[] = [];
    for (const d of fs.readdirSync(path.join(root, 'trackers'))) {
      const f = path.join(root, 'trackers', d, 'tracker.json');
      if (!fs.existsSync(f)) continue;
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (c.status === 'draft' || !c.map?.center) continue;
      hubs.push({ s: d, lat: c.map.center.lat ?? c.map.center[1], lon: c.map.center.lon ?? c.map.center[0] });
    }
    const cl = clusterByDistance(hubs, clusterRadiusKm(2.5), key);
    expect(cl.length).toBeLessThan(hubs.length);
    for (const c of cl) {
      const seed = hubs.find(h => h.s === c.id)!;
      expect([c.lat, c.lon]).toEqual([seed.lat, seed.lon]);
    }
  });
});

describe('clusterRadiusKm / altitudeBucket', () => {
  it('covers CLUSTER_MIN_PX of screen at the view centre, with a 30 km floor', () => {
    // 800 px tall at altitude 2.5: 2 · 2.5 · 6371 · tan 25° / 800 ≈ 18.6 km/px.
    expect(kmPerPixel(2.5, 800)).toBeCloseTo(18.57, 1);
    expect(clusterRadiusKm(2.5, 800)).toBeCloseTo(18.57 * CLUSTER_MIN_PX, -1);
    expect(clusterRadiusKm(0.01, 800)).toBe(30);
    expect(altitudeBucket(2.49)).toBe(2.5);
    expect(altitudeBucket(0)).toBe(0.125);
  });

  it('groups more on a small globe: a phone keeps the same pixels apart', () => {
    expect(clusterRadiusKm(2.2, 300)).toBeCloseTo(clusterRadiusKm(2.2, 800) * (800 / 300), 0);
    expect(viewHeightBucket(301)).toBe(288);
    expect(viewHeightBucket(0)).toBe(32);
  });
});

describe('mergePendingPins', () => {
  it('merges pins of one place and colours them by the worst severity', () => {
    const merged = mergePendingPins([
      { id: 'a', lat: 35.7, lon: 51.4, severity: 'low' as const },
      { id: 'b', lat: 35.71, lon: 51.42, severity: 'critical' as const },
      { id: 'c', lat: 48.4, lon: 35.0, severity: 'elevated' as const },
    ]);
    expect(merged).toHaveLength(2);
    const tehran = merged.find(m => m.items.length === 2)!;
    expect(tehran.severity).toBe('critical');
    expect(tehran.id).toBe('b');
  });

  it('treats a missing severity as low', () => {
    expect(worstSeverity([undefined])).toBe('low');
    expect(worstSeverity([])).toBe('low');
    expect(worstSeverity(['elevated', 'high'])).toBe('high');
  });
});

describe('mostRecentPoints', () => {
  it('keeps the newest n, newest first, file order within a day', () => {
    const pts = [
      { id: 1, lat: 0, lon: 0, date: '2026-01-02' },
      { id: 2, lat: 0, lon: 0, date: '2026-03-01' },
      { id: 3, lat: 0, lon: 0, date: '2026-03-01' },
      { id: 4, lat: 0, lon: 0, date: '2025-12-31' },
    ];
    expect(mostRecentPoints(pts, 3).map(p => p.id)).toEqual([2, 3, 1]);
  });
});

describe('placeCounters', () => {
  const c = (id: string, x: number, y: number, weight: number, extra: Partial<{ facing: boolean }> = {}) =>
    ({ id, x, y, weight, facing: true, ...extra });

  it('places the biggest group first and drops the counters that would touch it', () => {
    const shown = placeCounters([c('small', 105, 100, 2), c('big', 100, 100, 25), c('far', 200, 100, 3)]);
    expect([...shown].sort()).toEqual(['big', 'far']);
  });

  it('never shows a counter on the limb', () => {
    const shown = placeCounters([c('big', 100, 100, 25), c('limb', 300, 300, 9, { facing: false })]);
    expect([...shown].sort()).toEqual(['big']);
  });

  it('keeps every shown counter CLUSTER_MIN_PX from the others', () => {
    const cands = Array.from({ length: 60 }, (_, i) => c(`k${i}`, (i * 37) % 200, (i * 53) % 120, i % 7));
    const shown = cands.filter(k => placeCounters(cands).has(k.id));
    for (const a of shown) for (const b of shown) {
      if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(CLUSTER_MIN_PX);
    }
  });

  it('two counters on a diagonal do not overlap: their squares are 24 px', () => {
    // 23 px each way are 32.5 in a straight line, and one pixel of overlap.
    expect([...placeCounters([c('big', 100, 100, 25), c('diagonal', 123, 123, 3)])]).toEqual(['big']);
    expect(placeCounters([c('big', 100, 100, 25), c('clear', 126, 126, 3)]).size).toBe(2);
  });

  it('no counter goes under a button drawn over the globe', () => {
    const lights = { left: 290, top: 137, right: 370, bottom: 181 };
    // The counter is drawn 16 px to the right of its marker: 260 reaches the button, 240 does not.
    expect(placeCounters([c('under', 260, 150, 8)], undefined, [lights]).size).toBe(0);
    expect(placeCounters([c('beside', 240, 150, 8), c('below', 300, 200, 3)], undefined, [lights]).size).toBe(2);
  });

  it('measures the angle from the view centre', () => {
    expect(centralAngleDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 90 })).toBeCloseTo(90, 5);
  });
});

describe('isNear', () => {
  it('is a group round its leader, not one that reaches Gaza from Ukraine', () => {
    const at = (lat: number, lon: number) => ({ slug: `${lat}`, lat, lon }) as unknown as Parameters<typeof isNear>[0];
    const [kyiv, moldova, gaza, israel] = [at(50.4, 30.5), at(47, 28.8), at(31.4, 34.3), at(31.8, 35.2)];
    expect(isNear(kyiv, [kyiv, moldova])).toBe(true);
    expect(isNear(kyiv, [kyiv, moldova, gaza])).toBe(false);
    expect(isNear(israel, [israel, gaza])).toBe(true);
  });
});
