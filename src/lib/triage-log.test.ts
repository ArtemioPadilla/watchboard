import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  appendTriageEntries, pruneTriageLog, readTriageLog, isoWeekKey, weeklyLogPath,
  expiredArchiveWeeks, ARCHIVE_RETENTION_WEEKS,
  recordHeavyDecisions, heavyTriagePath, HEAVY_TRIAGE_RETENTION_DAYS,
} from './triage-log';
import type { TriageLogEntry, Candidate } from '../../scripts/hourly-types';

let entryId = 0;
const mkEntry = (daysAgo = 0): TriageLogEntry => {
  const id = entryId++;
  return {
    timestamp: new Date(Date.now() - daysAgo * 24 * 3600_000).toISOString(),
    candidate: {
      title: `t-${daysAgo}-${id}`, url: `https://x/${id}`, source: 'r',
      timestamp: new Date().toISOString(), matchedTracker: null, feedOrigin: 'rss',
    } as Candidate,
    decision: 'discard', reason: 'noise', confidence: 0.1,
    model: null, scanType: 'light',
  };
};

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'triage-'));
  entryId = 0;
});
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

describe('triage-log', () => {
  it('appendTriageEntries creates the file on first write', () => {
    const path = join(tmp, 'test1.json');
    appendTriageEntries([mkEntry()], path);
    expect(existsSync(path)).toBe(true);
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    expect(raw.version).toBe(1);
    expect(raw.entries).toHaveLength(1);
  });

  it('appendTriageEntries appends to existing file in order', () => {
    const path = join(tmp, 'test2.json');
    appendTriageEntries([mkEntry(0)], path);
    appendTriageEntries([mkEntry(1), mkEntry(2)], path);
    const log = readTriageLog(path);
    expect(log.entries).toHaveLength(3);
    expect(log.entries[0].candidate.title).toMatch(/^t-0-/);
    expect(log.entries[2].candidate.title).toMatch(/^t-2-/);
  });

  it('append archives entries older than current+previous ISO week into weekly files', () => {
    const path = join(tmp, 'test3.json');
    // 0 and 7 days ago are always within the current or previous ISO week;
    // 15 and 20 days ago are always outside it (max window span is 14 days).
    const old15 = mkEntry(15);
    const old20 = mkEntry(20);
    const archived = appendTriageEntries([mkEntry(0), mkEntry(7), old15, old20], path);
    const log = readTriageLog(path);
    const titles = log.entries.map((e) => e.candidate.title);
    expect(titles.length).toBe(2);
    expect(titles[0]).toMatch(/^t-0-/);
    expect(titles[1]).toMatch(/^t-7-/);
    expect(archived).toBe(2);
    expect(log.lastPruned).toBeTruthy();

    // The aged-out entries land in their weekly archive files
    for (const old of [old15, old20]) {
      const wp = weeklyLogPath(path, isoWeekKey(old.timestamp));
      expect(existsSync(wp)).toBe(true);
      const archive = readTriageLog(wp);
      expect(archive.entries.some((e) => e.candidate.title === old.candidate.title)).toBe(true);
    }
    // ...and the main file indexes the archive weeks
    expect(log.weeks).toContain(isoWeekKey(old20.timestamp));
  });

  it('pruneTriageLog is the same atomic pass and is idempotent (no duplicate archive entries)', () => {
    const path = join(tmp, 'test3b.json');
    const old = mkEntry(20);
    appendTriageEntries([old], path);
    const removedAgain = pruneTriageLog(path, 14);
    expect(removedAgain).toBe(0); // already archived during append
    const archive = readTriageLog(weeklyLogPath(path, isoWeekKey(old.timestamp)));
    expect(archive.entries).toHaveLength(1);
  });

  it('readTriageLog returns an empty log when the file is missing', () => {
    const log = readTriageLog(join(tmp, 'nope.json'));
    expect(log.entries).toEqual([]);
    expect(log.version).toBe(1);
  });

  it('handles a corrupt file by treating it as empty', () => {
    const path = join(tmp, 'bad.json');
    writeFileSync(path, 'not json');
    const log = readTriageLog(path);
    expect(log.entries).toEqual([]);
  });
});

describe('weekly archive retention', () => {
  const DAY = 86_400_000;
  // Tuesday 2026-12-08 is in ISO week 2026-W50.
  const NOW = Date.parse('2026-12-08T12:00:00Z');

  it('keeps eight weeks by default', () => {
    expect(ARCHIVE_RETENTION_WEEKS).toBe(8);
  });

  it('expiredArchiveWeeks names the weeks before the 8-week window (the repo as of 2026-12-08)', () => {
    const weeks = Array.from({ length: 15 }, (_, i) => `2026-W${34 + i}`); // W34..W48
    // now - 56 d = 2026-10-13, ISO week 2026-W42: W42 and later are kept.
    expect(expiredArchiveWeeks(weeks, NOW)).toEqual(
      ['2026-W34', '2026-W35', '2026-W36', '2026-W37', '2026-W38', '2026-W39', '2026-W40', '2026-W41'],
    );
  });

  it('never expires a week holding an entry from the last retention window', () => {
    for (let daysAgo = 0; daysAgo <= ARCHIVE_RETENTION_WEEKS * 7; daysAgo++) {
      const wk = isoWeekKey(NOW - daysAgo * DAY);
      expect(expiredArchiveWeeks([wk], NOW)).toEqual([]);
    }
  });

  it('orders across a year boundary and ignores malformed keys', () => {
    const jan = Date.parse('2027-01-20T00:00:00Z'); // 2027-W03; cutoff week 2026-W47
    expect(expiredArchiveWeeks(['2026-W53', '2026-W46', '2027-W01', 'unknown', '2026-W4'], jan))
      .toEqual(['2026-W46']);
  });

  it('appendTriageEntries deletes expired archive files, keeps recent ones, and drops them from the index', () => {
    const path = join(tmp, 'triage-log.json');
    const expiredWeek = isoWeekKey(Date.now() - 70 * DAY); // 10 weeks ago
    const keptWeek = isoWeekKey(Date.now() - 30 * DAY);
    const stale = { version: 1, lastPruned: '', entries: [mkEntry(70)] };
    const recent = { version: 1, lastPruned: '', entries: [mkEntry(30)] };
    writeFileSync(weeklyLogPath(path, expiredWeek), JSON.stringify(stale));
    writeFileSync(weeklyLogPath(path, keptWeek), JSON.stringify(recent));
    writeFileSync(join(tmp, 'unrelated.json'), '{}');

    appendTriageEntries([mkEntry(0)], path);

    expect(existsSync(weeklyLogPath(path, expiredWeek))).toBe(false);
    expect(existsSync(weeklyLogPath(path, keptWeek))).toBe(true);
    expect(existsSync(join(tmp, 'unrelated.json'))).toBe(true);
    const log = readTriageLog(path);
    expect(log.weeks).toEqual([keptWeek]);
    expect(log.entries).toHaveLength(1);
  });

  it('an aged-out entry older than retention is dropped, not archived into a file that would be deleted', () => {
    const path = join(tmp, 'triage-log.json');
    const ancient = mkEntry(100);
    const moved = appendTriageEntries([mkEntry(0), ancient], path);
    expect(moved).toBe(1);
    expect(existsSync(weeklyLogPath(path, isoWeekKey(ancient.timestamp)))).toBe(false);
    expect(readdirSync(tmp).sort()).toEqual(['triage-log.json']);
    expect(readTriageLog(path).weeks).toEqual([]);
  });
});

// P-09: the heavy scan's decisions reach the main log through
// heavy-triage.json, so triage-log.json keeps one writer (the light scan).
describe('heavy-scan decisions', () => {
  const heavy = (daysAgo = 0): TriageLogEntry => ({ ...mkEntry(daysAgo), scanType: 'heavy', decision: 'update', model: 'm' });

  it('recordHeavyDecisions dedups re-runs and prunes past HEAVY_TRIAGE_RETENTION_DAYS', () => {
    const hp = join(tmp, 'heavy-triage.json');
    const a = heavy(0);
    const old = heavy(HEAVY_TRIAGE_RETENTION_DAYS + 1);
    // Only what is actually written counts: the stale one is not.
    expect(recordHeavyDecisions([a, old], hp)).toBe(1);
    expect(recordHeavyDecisions([a], hp)).toBe(0);
    expect(readTriageLog(hp).entries.map((e) => e.candidate.url)).toEqual([a.candidate.url]);
  });

  it('keeps two entries that differ only by title (plan events that cite no source)', () => {
    const hp = join(tmp, 'heavy-triage.json');
    const a = heavy(0);
    const one = { ...a, candidate: { ...a.candidate, url: '', title: 'one' } };
    const two = { ...a, candidate: { ...a.candidate, url: '', title: 'two' } };
    expect(recordHeavyDecisions([one, two], hp)).toBe(2);
  });

  it('appendTriageEntries folds heavy-triage.json into the main log once, however often it runs', () => {
    const path = join(tmp, 'triage-log.json');
    const h = heavy(0);
    recordHeavyDecisions([h], heavyTriagePath(path));
    appendTriageEntries([mkEntry(0)], path);
    appendTriageEntries([mkEntry(0)], path);
    appendTriageEntries([], path);
    const log = readTriageLog(path);
    expect(log.entries.filter((e) => e.scanType === 'heavy')).toHaveLength(1);
    expect(log.entries.filter((e) => e.scanType === 'light')).toHaveLength(2);
    expect(log.entries.find((e) => e.scanType === 'heavy')).toEqual(h);
  });

  it('ignores entries outside the main window and non-heavy entries; heavyPath: null opts out', () => {
    const path = join(tmp, 'triage-log.json');
    const stale = heavy(20);
    const light = mkEntry(0);
    writeFileSync(heavyTriagePath(path), JSON.stringify({ version: 1, lastPruned: '', entries: [stale, light] }));
    const moved = appendTriageEntries([], path);
    expect(moved).toBe(0);
    expect(readTriageLog(path).entries).toHaveLength(0);
    expect(existsSync(weeklyLogPath(path, isoWeekKey(stale.timestamp)))).toBe(false);

    recordHeavyDecisions([heavy(0)], heavyTriagePath(path));
    appendTriageEntries([], path, { heavyPath: null });
    expect(readTriageLog(path).entries).toHaveLength(0);
  });
});

describe('feed summaries stay out of the audit log (2026-12-20)', () => {
  it('drops candidate.summary on write, keeps every other field', () => {
    const dir = mkdtempSync(join(tmpdir(), 'triage-summary-'));
    try {
      const path = join(dir, 'triage-log.json');
      const candidate: Candidate = {
        title: 'Landslide in Peru', url: 'https://x.test/a', source: 'bbc', timestamp: new Date().toISOString(),
        matchedTracker: 'peru', feedOrigin: 'rss', summary: 'Rescuers searched for survivors after the landslide.',
      };
      appendTriageEntries([{ timestamp: new Date().toISOString(), candidate, decision: 'defer', reason: 'queued', confidence: 0.4, model: null, scanType: 'light' }], path, { heavyPath: null });
      const raw = readFileSync(path, 'utf8');
      expect(raw).not.toContain('Rescuers searched');
      expect(readTriageLog(path).entries[0].candidate).toMatchObject({ title: 'Landslide in Peru', url: 'https://x.test/a', feedOrigin: 'rss' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
