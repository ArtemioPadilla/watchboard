import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lastNightlyRun, nightlyClock, nightlyRunsBySlug } from './nightly-clock';

describe('lastNightlyRun', () => {
  it('prefers the field the nightly stamps', () => {
    expect(lastNightlyRun({ lastRun: '2026-12-19T12:28:29Z', lastNightlyRun: '2026-12-17T14:38:54Z' }, '2026-12-18T14:32:53Z')).toBe('2026-12-17T14:38:54Z');
  });

  it('before the field existed: the newest nightly metrics run, never later than lastRun (iran-conflict, 2026-12-19)', () => {
    // A heavy-scan update 2 h ago; the last nightly that resolved it was 24 Nov.
    expect(lastNightlyRun({ lastRun: '2026-12-19T12:28:29Z' }, '2026-11-24T23:54:54Z')).toBe('2026-11-24T23:54:54Z');
    // Resolved by a nightly after its last stamp (a job that failed): lastRun stands.
    expect(lastNightlyRun({ lastRun: '2026-12-01T00:00:00Z' }, '2026-12-05T00:00:00Z')).toBe('2026-12-01T00:00:00Z');
  });

  it('falls back to lastRun, and is undefined for a tracker that never ran', () => {
    expect(lastNightlyRun({ lastRun: '2026-12-01T00:00:00Z' })).toBe('2026-12-01T00:00:00Z');
    expect(lastNightlyRun({}, '2026-12-05T00:00:00Z')).toBe('2026-12-05T00:00:00Z');
    expect(lastNightlyRun({ lastRun: '' })).toBeUndefined();
    expect(lastNightlyRun(null)).toBeUndefined();
    expect(lastNightlyRun({ lastNightlyRun: 'garbage', lastRun: '2026-12-01T00:00:00Z' })).toBe('2026-12-01T00:00:00Z');
  });
});

describe('nightlyRunsBySlug / nightlyClock', () => {
  let root: string;
  const put = (rel: string, v: unknown) => {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), typeof v === 'string' ? v : JSON.stringify(v));
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nightly-clock-'));
    put('public/_metrics/runs/2026-11-24T23-54-54Z.json', { pipeline: 'nightly', trackersResolved: ['iran-conflict', 'mexico'] });
    put('public/_metrics/runs/2026-12-18T14-32-53Z.json', { pipeline: 'nightly', trackersResolved: ['mexico'] });
    put('public/_metrics/runs/2026-12-19T12-28-30Z.json', { pipeline: 'hourly-scan', trackersResolved: ['iran-conflict'] });
    put('public/_metrics/runs/2026-12-19T12-28-30Z-iran-conflict.json', { pipeline: 'nightly', trackersResolved: ['iran-conflict'] });
    put('public/_metrics/runs/broken.json', '{');
    for (const s of ['iran-conflict', 'mexico', 'brand-new']) put(`trackers/${s}/tracker.json`, { slug: s });
    put('trackers/iran-conflict/data/update-log.json', { lastRun: '2026-12-19T12:28:29Z' });
    put('trackers/mexico/data/update-log.json', { lastRun: '2026-12-18T14:00:00Z', lastNightlyRun: '2026-12-18T14:00:00Z' });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('reads only the nightly run files, newest wins', () => {
    expect(Object.fromEntries(nightlyRunsBySlug(join(root, 'public/_metrics/runs')))).toEqual({
      'iran-conflict': '2026-11-24T23:54:54Z',
      mexico: '2026-12-18T14:32:53Z',
    });
    expect(nightlyRunsBySlug(join(root, 'missing')).size).toBe(0);
  });

  it('gives every tracker its clock; one that never ran has none', () => {
    expect(nightlyClock(root)).toEqual({ 'iran-conflict': '2026-11-24T23:54:54Z', mexico: '2026-12-18T14:00:00Z' });
  });
});
