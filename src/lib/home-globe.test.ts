import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  altitudeBucket,
  clusterByDistance,
  clusterRadiusKm,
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
  it('follows the camera with a 30 km floor', () => {
    expect(clusterRadiusKm(2.5)).toBe(300);
    expect(clusterRadiusKm(0.01)).toBe(30);
    expect(altitudeBucket(2.49)).toBe(2.5);
    expect(altitudeBucket(0)).toBe(0.125);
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
