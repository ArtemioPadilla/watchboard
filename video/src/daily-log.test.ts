import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { appendDailyLogEntry, buildDailyLogEntry, type DailyLogEntry } from './daily-log.js';

const BREAKING = {
  trackers: [{ slug: 'sudan-conflict', name: 'Sudan', icon: 'x', headline: 'H', kpiLabel: 'K', kpiValue: 3, sourceTier: 2, sourceLabel: 'Reuters', thumbnailUrls: ['https://img/1.jpg', 'https://img/2.jpg'] }],
};
const base = {
  date: '2026-12-09', breaking: BREAKING, file: 'video/output/a.mp4', fileSize: 5 * 1024 * 1024,
  narratedFile: 'video/output/a-narrated-en.mp4', narratedSize: null, runId: '42', now: new Date('2026-12-09T06:00:00Z'),
};

// Owner decision V1: the log records which cut went out, so the two can be compared.
describe('buildDailyLogEntry', () => {
  it('records the cut and its composition', () => {
    expect(buildDailyLogEntry({ ...base, cut: 'hook' })).toMatchObject({ cut: 'hook', compositionId: 'WatchboardDaily-Hook' });
    expect(buildDailyLogEntry({ ...base, cut: 'daily' })).toMatchObject({ cut: 'daily', compositionId: 'WatchboardDaily' });
  });

  it('records what selectCut renders when the cut is missing or unknown: the daily brief', () => {
    expect(buildDailyLogEntry({ ...base, cut: undefined }).cut).toBe('daily');
    expect(buildDailyLogEntry({ ...base, cut: 'bogus' }).cut).toBe('daily');
  });

  it('keeps the fields /videos/ reads', () => {
    const e = buildDailyLogEntry({ ...base, cut: 'hook' });
    expect(e).toMatchObject({
      date: '2026-12-09', mode: 'breaking', file: 'video/output/a.mp4', fileSizeMb: 5,
      narratedFile: null, narratedSizeMb: null, runId: '42', renderedAt: '2026-12-09T06:00:00.000Z',
    });
    expect(e.items[0]).toMatchObject({ slug: 'sudan-conflict', sourceLabel: 'Reuters', thumbnailUrl: 'https://img/1.jpg' });
  });
});

describe('appendDailyLogEntry', () => {
  const entry = (date: string): DailyLogEntry => buildDailyLogEntry({ ...base, date, cut: 'hook' });

  it('appends newest first and leaves a re-run alone', () => {
    const log = appendDailyLogEntry([entry('2026-12-07')], entry('2026-12-09'))!;
    expect(log.map((e) => e.date)).toEqual(['2026-12-09', '2026-12-07']);
    expect(appendDailyLogEntry(log, entry('2026-12-09'))).toBeNull();
  });

  it('starts over from a file that is not an array', () => {
    expect(appendDailyLogEntry({ nope: true }, entry('2026-12-09'))).toHaveLength(1);
  });
});

describe('daily-log.ts CLI', () => {
  it('writes the entry with its cut to the log file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daily-log-'));
    const log = join(dir, 'daily-log.json');
    const breaking = join(dir, 'breaking.json');
    writeFileSync(log, '[]');
    writeFileSync(breaking, JSON.stringify(BREAKING));
    const r = spawnSync('npx', ['tsx', resolve(import.meta.dirname, 'daily-log.ts'),
      '--date', '2026-12-09', '--cut', 'hook', '--run-id', '7', '--log', log, '--breaking', breaking,
      '--video', join(dir, 'missing.mp4'), '--narrated', join(dir, 'missing-n.mp4')], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const written = JSON.parse(readFileSync(log, 'utf8'));
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ date: '2026-12-09', cut: 'hook', compositionId: 'WatchboardDaily-Hook', runId: '7', file: null });
  }, 30_000);
});
