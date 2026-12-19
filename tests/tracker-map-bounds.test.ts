import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 2026-12-19 data audit, step 6 item 7: deep-strike map points (Nizhnekamsk,
 * Salavat, Orenburg, Perm refineries) sat 11–16° east of ukraine-war's and
 * ukraine's map.bounds, so the map's initial view (Leaflet fits the bounds)
 * never showed them. Every point of these trackers must lie inside the
 * bounds, and the AI's coordValidation box must admit them too.
 */
const TRACKERS = ['ukraine-war', 'ukraine'];

type Box = { lonMin: number; lonMax: number; latMin: number; latMax: number };
const inside = (b: Box, lat: number, lon: number) => lat >= b.latMin && lat <= b.latMax && lon >= b.lonMin && lon <= b.lonMax;

describe('map bounds cover the deep-strike points', () => {
  for (const slug of TRACKERS) {
    it(`${slug}: no map point is more than 2° outside map.bounds, and coordValidation contains map.bounds`, () => {
      const root = join(__dirname, '..', 'trackers', slug);
      const cfg = JSON.parse(readFileSync(join(root, 'tracker.json'), 'utf8'));
      const points: Array<{ label?: string; lat: number; lon: number }> = JSON.parse(readFileSync(join(root, 'data', 'map-points.json'), 'utf8'));
      const b: Box = cfg.map.bounds;
      const padded: Box = { lonMin: b.lonMin - 2, lonMax: b.lonMax + 2, latMin: b.latMin - 2, latMax: b.latMax + 2 };
      const far = points.filter((p) => !inside(padded, p.lat, p.lon)).map((p) => `${p.label} (${p.lat}, ${p.lon})`);
      expect(far).toEqual([]);
      const cv: Box = cfg.ai.coordValidation;
      expect(cv.lonMax).toBeGreaterThanOrEqual(b.lonMax);
      expect(cv.latMax).toBeGreaterThanOrEqual(b.latMax);
    });
  }
});
