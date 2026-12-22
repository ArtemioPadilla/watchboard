import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  mergeDays, mergeTraffic, upsertRow, applyDaily, applyClosedDays, dailyVisitorsQuery, starTotals, emptyRow, computeTotals, attributeClicks, trackerFromPath, withOneRetry,
  type TrafficFile,
} from './audience';

const api = (days: [string, number, number][]) => days.map(([d, count, uniques]) => ({ timestamp: `${d}T00:00:00Z`, count, uniques }));

describe('GitHub traffic archive', () => {
  it('keeps days the 14-day API window has forgotten and refreshes the ones it still returns', () => {
    const archive = [{ date: '2026-11-01', count: 5, uniques: 3 }, { date: '2026-12-01', count: 1, uniques: 1 }];
    const merged = mergeDays(archive, api([['2026-12-01', 4, 2], ['2026-12-02', 7, 5]]));
    expect(merged).toEqual([
      { date: '2026-11-01', count: 5, uniques: 3 },
      { date: '2026-12-01', count: 4, uniques: 2 },
      { date: '2026-12-02', count: 7, uniques: 5 },
    ]);
  });

  it('snapshots referrers per day and prunes them after 90 days', () => {
    const prev: TrafficFile = {
      version: 1, updatedAt: '', views: [], clones: [],
      referrers: { '2026-08-01': [{ referrer: 'old', count: 1, uniques: 1 }], '2026-12-01': [] },
      paths: {},
    };
    const t = mergeTraffic(prev, { views: [], clones: [], referrers: [{ referrer: 'github.com', count: 11, uniques: 9 }], paths: [] }, new Date('2026-12-08T06:00:00Z'));
    expect(Object.keys(t.referrers).sort()).toEqual(['2026-12-01', '2026-12-08']);
    expect(t.referrers['2026-12-08'][0].referrer).toBe('github.com');
  });
});

describe('audience series', () => {
  it('a failed fetch later the same day never erases a measured value', () => {
    const first = upsertRow([], { ...emptyRow('2026-12-08'), telegramMembers: 7, blueskyFollowers: 16 });
    const again = upsertRow(first, { ...emptyRow('2026-12-08'), blueskyFollowers: 17 });
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ telegramMembers: 7, blueskyFollowers: 17 });
  });

  it('daily views land on their own date, creating rows for days before the series began', () => {
    const s = applyDaily([emptyRow('2026-12-08')], 'githubViews', new Map([['2026-12-07', 3], ['2026-12-08', 12]]));
    expect(s.map((r) => [r.date, r.githubViews])).toEqual([['2026-12-07', 3], ['2026-12-08', 12]]);
  });

  it('totals: latest counts, summed views, null (not 0) when a source never answered', () => {
    const series = [
      { ...emptyRow('2026-12-01'), githubViews: 3, telegramMembers: 6 },
      { ...emptyRow('2026-12-07'), githubViews: 12, telegramMembers: 7 },
      { ...emptyRow('2026-12-08'), telegramMembers: null },
    ];
    const t = computeTotals(series, new Date('2026-12-08T06:00:00Z'));
    expect(t).toMatchObject({ telegramMembers: 7, githubViews: 15, githubViewsDays: 2, visitors7d: null, blueskyFollowers: null });
  });
});

describe('closed days only (the history lost visitors every night, 2026-12-22)', () => {
  const now = new Date('2026-12-21T05:31:00Z');

  it('asks for whole UTC days, ending before today, with an explicit row limit', () => {
    const q = dailyVisitorsQuery(now, 14);
    expect(q).toContain("timestamp >= toDateTime('2026-12-07 00:00:00')");
    expect(q).toContain("timestamp < toDateTime('2026-12-21 00:00:00')");
    expect(q).not.toContain('now()');
    expect(q).toMatch(/LIMIT \d+$/);
  });

  it('a lower count never replaces a closed day, a higher one repairs it, and today stays unmeasured', () => {
    const series = [
      { ...emptyRow('2026-12-04'), visitors: 13 },
      { ...emptyRow('2026-12-05'), visitors: 52 },
      { ...emptyRow('2026-12-21'), visitors: 25 },
    ];
    const out = applyClosedDays(series, 'visitors', new Map([['2026-12-04', 43], ['2026-12-05', 34], ['2026-12-21', 30]]), '2026-12-21');
    expect(out.map((r) => r.visitors)).toEqual([43, 52, null]);
  });

  it('the 7-day total is the last seven closed days', () => {
    const series = ['13', '14', '15', '16', '17', '18', '19', '20', '21'].map((d) => ({ ...emptyRow(`2026-12-${d}`), visitors: 10 }));
    expect(computeTotals(series, now).visitors7d).toBe(70);
  });
});

describe('GitHub star history', () => {
  it('is a running total by day, whatever order the API returns', () => {
    expect(starTotals(['2026-05-03T10:00:00Z', '2026-03-30T01:00:00Z', '2026-03-30T09:00:00Z']))
      .toEqual([{ date: '2026-03-30', total: 2 }, { date: '2026-05-03', total: 3 }]);
  });
});

describe('utmClicks attribution', () => {
  it('matches campaign date, post type and tracker; splits a shared key across language versions', () => {
    const history = [
      { date: '2026-12-06', tracker: 'israel-palestine', type: 'breaking', lang: 'en' },
      { date: '2026-12-06', tracker: 'israel-palestine', type: 'breaking', lang: 'es' },
      { date: '2026-12-06', tracker: 'ukraine-war', type: 'digest', lang: 'en' },
    ];
    const clicks = attributeClicks(history, [
      { source: 'x', medium: 'breaking', campaign: '2026-12-06', path: '/israel-palestine/events/2026-12-06-strike', count: 3 },
      { source: 'x', medium: 'breaking', campaign: '2026-12-06', path: '/es/israel-palestine/', count: 1 },
      { source: 'bluesky', medium: 'digest', campaign: '2026-12-05', path: '/ukraine-war/', count: 9 }, // other day
    ]);
    expect(clicks).toEqual([2, 2, 0]);
  });

  it('reads the tracker from a localised path', () => {
    expect(trackerFromPath('/es/iran-conflict/')).toBe('iran-conflict');
    expect(trackerFromPath('/')).toBeNull();
  });
});

describe('CLI without credentials', () => {
  it('traffic and utm are visible no-ops: a warning, exit 0, no file touched', () => {
    const before = readFileSync('public/_social/history.json', 'utf8');
    for (const cmd of ['traffic', 'utm']) {
      const r = spawnSync('npx', ['tsx', 'scripts/metrics/audience.ts', cmd], {
        encoding: 'utf8', env: { ...process.env, TRAFFIC_TOKEN: '', POSTHOG_PERSONAL_API_KEY: '', POSTHOG_PROJECT_ID: '' },
      });
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/::warning::audience (traffic|utm)/);
    }
    expect(readFileSync('public/_social/history.json', 'utf8')).toBe(before);
  }, 30_000);
});

describe('withOneRetry (telegramMembers null after "fetch failed", 2026-12-19)', () => {
  it('retries once, then reports the second failure', async () => {
    const sleep = async () => {};
    let n = 0;
    expect(await withOneRetry(async () => { if (n++ === 0) throw new TypeError('fetch failed'); return 6; }, 1, sleep)).toBe(6);
    let m = 0;
    await expect(withOneRetry(async () => { m++; throw new TypeError('fetch failed'); }, 1, sleep)).rejects.toThrow('fetch failed');
    expect(m).toBe(2);
  });
});
