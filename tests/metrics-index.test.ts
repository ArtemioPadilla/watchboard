/**
 * H-05: public/_metrics/index.json is rebuilt from the run files by one
 * script, instead of every hourly act job rewriting it.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { entryFromRun, rebuildIndex, RETENTION_DAYS, type IndexEntry } from '../scripts/metrics/metrics-index';
import { MetricsIndexEntrySchema } from '../src/lib/schemas';

const ROOT = join(__dirname, '..');
const NOW = new Date('2026-12-08T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const hourlyRun = (ts: string, tracker: string) => ({
  timestamp: ts,
  status: 'success',
  trigger: 'schedule',
  pipeline: 'hourly',
  trackersResolved: [tracker],
  validation: { jsonValid: true, schemaValid: true, errors: [] },
  inventory: {},
});

describe('entryFromRun', () => {
  it('derives the numbers the inline writers recorded', () => {
    // Nightly: trackerCount = resolved slugs, errorCount = validation errors.
    const nightly = {
      timestamp: '2026-12-07T21:04:11Z',
      status: 'failure',
      trigger: 'schedule',
      pipeline: 'nightly',
      trackersResolved: ['a', 'b', 'c'],
      validation: { jsonValid: true, schemaValid: false, errors: [{ tracker: 'a' }, { tracker: 'b' }] },
      inventory: {},
    };
    expect(entryFromRun('2026-12-07T21-04-11Z.json', nightly)).toEqual({
      file: '2026-12-07T21-04-11Z.json',
      timestamp: '2026-12-07T21:04:11Z',
      status: 'failure',
      trackerCount: 3,
      errorCount: 2,
      pipeline: 'nightly',
    });
    // Hourly: one tracker, no errors — what hourly-scan.yml pushed by hand.
    const e = entryFromRun('x.json', hourlyRun('2026-12-08T06:01:08Z', 'gaza-war'))!;
    expect(e).toMatchObject({ trackerCount: 1, errorCount: 0, pipeline: 'hourly' });
    expect(MetricsIndexEntrySchema.parse(e)).toEqual(e);
  });

  it('defaults a missing pipeline to nightly, as the schema does', () => {
    const { pipeline: _p, ...old } = hourlyRun('2026-12-08T06:01:08Z', 'x');
    expect(entryFromRun('x.json', old)!.pipeline).toBe('nightly');
  });

  it('rejects files that are not runs', () => {
    expect(entryFromRun('a.json', undefined)).toBeNull();
    expect(entryFromRun('a.json', [])).toBeNull();
    expect(entryFromRun('a.json', { status: 'success' })).toBeNull();
    expect(entryFromRun('a.json', { timestamp: 'not a date', status: 'success' })).toBeNull();
  });
});

describe('rebuildIndex', () => {
  const indexed: IndexEntry = {
    file: 'old.json', timestamp: daysAgo(2), status: 'success', trackerCount: 9, errorCount: 0, pipeline: 'nightly',
  };

  it('adds run files the index lacks and keeps existing entries untouched', () => {
    const runs = new Map<string, unknown>([
      ['old.json', { ...hourlyRun(daysAgo(2), 'x'), status: 'failure' }],
      ['a-gaza-war.json', hourlyRun(daysAgo(1), 'gaza-war')],
      ['b-sudan.json', hourlyRun(daysAgo(0.5), 'sudan')],
    ]);
    const r = rebuildIndex([indexed], runs, NOW);
    expect(r.added).toEqual(['a-gaza-war.json', 'b-sudan.json']);
    expect(r.index.map((e) => e.file)).toEqual(['old.json', 'a-gaza-war.json', 'b-sudan.json']);
    // The stored entry wins over what its run file would derive.
    expect(r.index[0]).toBe(indexed);
    expect(r.expiredFiles).toEqual([]);
  });

  it('is idempotent', () => {
    const runs = new Map<string, unknown>([['a.json', hourlyRun(daysAgo(1), 'x')]]);
    const first = rebuildIndex([], runs, NOW);
    const second = rebuildIndex(first.index, runs, NOW);
    expect(second.index).toEqual(first.index);
    expect(second.added).toEqual([]);
  });

  it(`drops entries and run files older than ${RETENTION_DAYS} days`, () => {
    const expiredEntry: IndexEntry = { ...indexed, file: 'gone.json', timestamp: daysAgo(RETENTION_DAYS + 1) };
    const runs = new Map<string, unknown>([
      ['gone.json', hourlyRun(daysAgo(RETENTION_DAYS + 1), 'x')],
      ['never-indexed-old.json', hourlyRun(daysAgo(RETENTION_DAYS + 5), 'y')],
      ['fresh.json', hourlyRun(daysAgo(RETENTION_DAYS - 1), 'z')],
    ]);
    const r = rebuildIndex([expiredEntry], runs, NOW);
    expect(r.index.map((e) => e.file)).toEqual(['fresh.json']);
    expect(r.expiredFiles).toEqual(['gone.json', 'never-indexed-old.json']);
    expect(r.added).toEqual(['fresh.json']);
  });

  it('leaves an unreadable run file alone: not indexed, not deleted', () => {
    const r = rebuildIndex([], new Map<string, unknown>([['broken.json', undefined]]), NOW);
    expect(r.index).toEqual([]);
    expect(r.unreadable).toEqual(['broken.json']);
    expect(r.expiredFiles).toEqual([]);
  });

  it('two act jobs finishing in the same second both reach the index', () => {
    const ts = daysAgo(0.1);
    const runs = new Map<string, unknown>([
      [`${ts.replace(/:/g, '-')}-gaza-war.json`, hourlyRun(ts, 'gaza-war')],
      [`${ts.replace(/:/g, '-')}-sudan-conflict.json`, hourlyRun(ts, 'sudan-conflict')],
    ]);
    expect(rebuildIndex([], runs, NOW).index).toHaveLength(2);
  });
});

describe('metrics-index.ts CLI', () => {
  it('writes the index and deletes expired run files on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-index-'));
    mkdirSync(join(dir, 'runs'));
    writeFileSync(join(dir, 'index.json'), JSON.stringify([
      { file: 'kept.json', timestamp: daysAgo(3), status: 'success', trackerCount: 4, errorCount: 0, pipeline: 'nightly' },
    ]));
    writeFileSync(join(dir, 'runs', 'kept.json'), JSON.stringify(hourlyRun(daysAgo(3), 'x')));
    writeFileSync(join(dir, 'runs', 'new-gaza-war.json'), JSON.stringify(hourlyRun(daysAgo(1), 'gaza-war')));
    writeFileSync(join(dir, 'runs', 'ancient.json'), JSON.stringify(hourlyRun(daysAgo(200), 'y')));
    writeFileSync(join(dir, 'runs', 'broken.json'), '{ not json');

    const out = execFileSync('npx', ['tsx', join(ROOT, 'scripts/metrics/metrics-index.ts'), '--dir', dir, '--now', NOW.toISOString()], {
      cwd: ROOT, encoding: 'utf8',
    });
    expect(out).toContain('1 run file(s) added');
    expect(out).toContain('broken.json is not a readable run file');

    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as IndexEntry[];
    expect(index.map((e) => e.file)).toEqual(['kept.json', 'new-gaza-war.json']);
    expect(index[0].trackerCount).toBe(4);
    expect(readdirSync(join(dir, 'runs')).sort()).toEqual(['broken.json', 'kept.json', 'new-gaza-war.json']);
    expect(existsSync(join(dir, 'runs', 'ancient.json'))).toBe(false);
  });

  it('refuses a corrupt index instead of rebuilding it from the run files alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-index-'));
    mkdirSync(join(dir, 'runs'));
    writeFileSync(join(dir, 'index.json'), '{"not": "an array"}');
    expect(() =>
      execFileSync('npx', ['tsx', join(ROOT, 'scripts/metrics/metrics-index.ts'), '--dir', dir], { cwd: ROOT, stdio: 'pipe' }),
    ).toThrow();
    expect(readFileSync(join(dir, 'index.json'), 'utf8')).toBe('{"not": "an array"}');
  });
});
