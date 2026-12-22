import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audienceGroup, audienceRank, behindBucket, priorityOf, readBehindDays, sessionsFromTraffic, TIERS, FIGURES_FILE, NAMES_FILE } from './priority';

const NOW = Date.parse('2026-12-19T12:00:00Z');

describe('audienceGroup', () => {
  it('puts Mexico first, then Latin America (country, region or a secondary country), then the rest', () => {
    expect(audienceGroup({ country: 'MX', region: 'north-america' })).toBe(0);
    expect(audienceGroup({ geoPath: ['MX', 'SIN'] })).toBe(0);
    expect(audienceGroup({ country: 'VE', region: 'south-america' })).toBe(1);
    expect(audienceGroup({ country: 'HT', region: 'central-america' })).toBe(1);
    expect(audienceGroup({ country: 'US', region: 'north-america', geoSecondary: ['MX', 'CA'] })).toBe(1);
    expect(audienceGroup({ country: 'US', region: 'south-america' })).toBe(1);
    expect(audienceGroup({ country: 'US', region: 'north-america' })).toBe(2);
    expect(audienceGroup({ country: 'IL', region: 'middle-east' })).toBe(2);
    expect(audienceGroup({})).toBe(2);
  });
});

describe('audienceRank', () => {
  const configs = new Map([
    ['iran', { country: 'IR' }],
    ['ukraine', { country: 'UA' }],
    ['sheinbaum', { country: 'MX' }],
    ['sinaloa', { country: 'MX' }],
    ['venezuela', { country: 'VE' }],
    ['old-mx', { country: 'MX', status: 'archived' }],
  ]);
  const order = (m: Map<string, number>) => [...m].sort((a, b) => a[1] - b[1]).map(([s]) => s);

  it('Mexico, then Latin America, then the rest by sessions, then activity; archived after active', () => {
    const activity = new Map([['iran', 0], ['ukraine', 1], ['venezuela', 2], ['sheinbaum', 3], ['sinaloa', 4], ['old-mx', 5]]);
    const sessions = new Map([['ukraine', 29], ['iran', 12], ['sinaloa', 3]]);
    expect(order(audienceRank([...configs.keys()], configs, sessions, activity))).toEqual(['sinaloa', 'sheinbaum', 'old-mx', 'venezuela', 'ukraine', 'iran']);
  });

  it('inside a group, the furthest behind first: no locale meta, ≥ 30 days, ≥ 7 days, current', () => {
    const activity = new Map([['iran', 0], ['ukraine', 1], ['sheinbaum', 3], ['sinaloa', 4]]);
    const behind = new Map([['sheinbaum', 2], ['sinaloa', 236], ['iran', 8], ['ukraine', Infinity]]);
    expect(order(audienceRank(['iran', 'ukraine', 'sheinbaum', 'sinaloa'], configs, new Map([['iran', 50]]), activity, behind))).toEqual(['sinaloa', 'sheinbaum', 'ukraine', 'iran']);
    expect([Infinity, 236, 30, 29, 7, 6, 0, undefined].map(behindBucket)).toEqual([0, 1, 1, 2, 2, 3, 3, 3]);
  });
});

describe('priorityOf', () => {
  const p = (rel: string, opts: { missing?: boolean; data?: unknown; root?: number } = {}) => priorityOf({ rel, missing: opts.missing, data: opts.data }, opts.root ?? -1, NOW);

  it('puts the events of a storyline after the recent ones, whatever their age', () => {
    const file = { rel: 'events/2026-09-01.json', data: [{ id: 'a' }, { id: 'b' }], storyline: new Set(['b']) };
    expect(priorityOf(file, 0, NOW)).toMatchObject({ tier: TIERS.backlog });
    expect(priorityOf(file, 1, NOW)).toMatchObject({ tier: TIERS.recentEvents, group: 1 });
    expect(priorityOf({ ...file, storyline: undefined }, 1, NOW)).toMatchObject({ tier: TIERS.backlog });
  });

  it('front, recent events, recent digests, backlog', () => {
    expect(p('meta.json', { missing: true })).toMatchObject({ tier: TIERS.front, group: 0 });
    expect(p('meta.json')).toMatchObject({ tier: TIERS.front, group: 1 });
    expect(p('kpis.json', { missing: true })).toMatchObject({ tier: TIERS.front, group: 2 });
    expect(p('kpis.json')).toMatchObject({ tier: TIERS.front, group: 3 });
    expect(p('events/2026-12-13.json').tier).toBe(TIERS.recentEvents);
    // A topic's names, then its events, then its written figures (page-words.ts).
    const second = [NAMES_FILE, 'events/2026-12-13.json', FIGURES_FILE].map((rel) => p(rel));
    expect(second.map((x) => x.tier)).toEqual([TIERS.recentEvents, TIERS.recentEvents, TIERS.recentEvents]);
    expect(second.map((x) => x.group)).toEqual([...second.map((x) => x.group)].sort((a, b) => a - b));
    expect(p('events/2026-12-01.json')).toMatchObject({ tier: TIERS.backlog, group: 0 });
    expect(p('timeline.json')).toMatchObject({ tier: TIERS.backlog, group: 1 });
    expect(p('events/2025-01-01.json')).toMatchObject({ tier: TIERS.backlog, group: 4 });
    const digests = [{ date: '2026-12-18' }, { date: '2026-11-01' }];
    expect(p('digests.json', { data: digests, root: 0 }).tier).toBe(TIERS.recentDigests);
    expect(p('digests.json', { data: digests, root: 1 })).toMatchObject({ tier: TIERS.backlog, group: 5 });
  });
});

describe('traffic and lag', () => {
  it('reads sessions from the 30-day window, else the 7-day one, and tolerates nonsense', () => {
    expect(sessionsFromTraffic({ site: { '30d': { topTrackers: [{ slug: 'a', sessions: 4 }] }, '7d': { topTrackers: [{ slug: 'b', sessions: 9 }] } } })).toEqual(new Map([['a', 4]]));
    expect(sessionsFromTraffic({ site: { '7d': { topTrackers: [{ slug: 'b', sessions: 9 }, { slug: 3 }] } } })).toEqual(new Map([['b', 9]]));
    expect(sessionsFromTraffic(null).size).toBe(0);
  });

  it('days behind the English meta; Infinity without a locale meta', () => {
    const dir = mkdtempSync(join(tmpdir(), 'behind-'));
    try {
      const put = (rel: string, v: unknown) => {
        mkdirSync(join(dir, rel, '..'), { recursive: true });
        writeFileSync(join(dir, rel), JSON.stringify(v));
      };
      put('a/data/meta.json', { lastUpdated: '2026-12-19T00:00:00Z' });
      put('a/data-es/meta.json', { lastUpdated: '2026-05-01T00:00:00Z' });
      put('b/data/meta.json', { lastUpdated: '2026-12-19T00:00:00Z' });
      put('c/data/meta.json', { lastUpdated: '2026-12-19T00:00:00Z' });
      put('c/data-es/meta.json', { lastUpdated: '2026-12-19T00:00:00Z' });
      expect(readBehindDays(dir, ['a', 'b', 'c', 'none'], 'es')).toEqual(new Map([['a', 232], ['b', Infinity], ['c', 0]]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
