import { describe, it, expect } from 'vitest';
import { ORIGINS, axisTicks, measuredFrom, mondayOfDay, parseTrafficHistory, placeAnnotations, socialBars, visitBars, type HistoryDayLite, type SocialWeekLite } from './metrics-history';

const DAY = 86_400_000;
const days = (from: string, n: number, over: Partial<HistoryDayLite> = {}): HistoryDayLite[] =>
  Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(from) + i * DAY).toISOString().slice(0, 10), visits: 10, pageviews: 12, channels: { direct: 5, internal: 1, search: 3, referral: 1 }, ...over }));

describe('visitBars', () => {
  const d = days('2026-10-05', 78); // Monday 5 Oct to Monday 21 Dec
  it('30 days are daily, longer ranges weekly from Monday', () => {
    expect(visitBars(d, '30d')).toHaveLength(30);
    const all = visitBars(d, 'all');
    expect(all[0]).toMatchObject({ start: '2026-10-05', end: '2026-10-11', total: 70, partial: false });
    expect(all.every((b) => mondayOfDay(b.start) === b.start)).toBe(true);
  });
  it('the running week is marked partial with the days it holds', () => {
    expect(visitBars(d, 'all').at(-1)).toMatchObject({ start: '2026-12-21', measuredDays: 1, partial: true, total: 10 });
  });
  it('origins add up to the total, automated visits leaving the origin they came from', () => {
    const [b] = visitBars(days('2026-10-05', 7, { automated: { direct: 2 } }), 'all');
    expect(b.values).toMatchObject({ search: 21, direct: 28, sites: 7, automated: 14 });
    expect(Object.values(b.values).reduce((a, v) => a + v, 0)).toBe(b.total);
  });
  it('a channel nobody mapped still counts', () => {
    const [b] = visitBars(days('2026-10-05', 7, { channels: { novel: 10 } }), 'all');
    expect(b.values.sites).toBe(70);
  });
  it('a 90-day range never starts before the data', () => {
    expect(visitBars(days('2026-12-10', 12), '90d')[0]).toMatchObject({ start: '2026-12-07', measuredDays: 4, partial: true });
  });
  it('every PostHog channel group has a home', () => {
    const groups = ORIGINS.flatMap((o) => o.groups as readonly string[]);
    expect([...groups].sort()).toEqual(['ai', 'campaign', 'direct', 'internal', 'own', 'referral', 'search', 'social']);
  });
});

describe('socialBars', () => {
  const h: SocialWeekLite[] = [
    { week: '2026-W50', start: '2026-12-07', bluesky: { posts: 5, interactions: 0, clicks: null }, telegram: null },
    { week: '2026-W51', start: '2026-12-14', bluesky: { posts: 7, interactions: 2, clicks: 3 }, telegram: { posts: 9, clicks: 1 } },
    { week: '2026-W52', start: '2026-12-21', bluesky: { posts: 1, interactions: 0, clicks: 0 }, telegram: { posts: 2, clicks: 0 } },
  ];
  it('Telegram interactions are never a number, and unmeasured clicks are not 0', () => {
    expect(socialBars(h, 'interactions', 'all', '2026-12-21').every((b) => b.telegram === null)).toBe(true);
    expect(socialBars(h, 'clicks', 'all', '2026-12-21')[0].bluesky).toBeNull();
  });
  it('marks the running week, and a week that ended on the last closed day is whole', () => {
    expect(socialBars(h, 'posts', 'all', '2026-12-21').map((b) => b.partial)).toEqual([false, false, true]);
    expect(socialBars(h, 'posts', 'all', '2026-12-20')[1].partial).toBe(false);
  });
  it('says from when a channel is measured', () => {
    const bars = socialBars(h, 'posts', 'all', '2026-12-21');
    expect(measuredFrom(bars, 'telegram')).toBe('2026-12-14');
    expect(measuredFrom(bars, 'bluesky')).toBeNull();
    expect(measuredFrom(socialBars(h, 'interactions', 'all', '2026-12-21'), 'telegram')).toBeNull();
  });
});

describe('axis and notes', () => {
  it('ticks are round, start at 0 and cover the highest value', () => {
    for (const max of [0, 1, 3, 7, 14, 231, 590, 1234]) {
      const t = axisTicks(max);
      expect(t[0]).toBe(0);
      expect(t.at(-1)!).toBeGreaterThanOrEqual(max);
      expect(t.length).toBeLessThanOrEqual(6);
      expect(t.every(Number.isInteger)).toBe(true);
    }
    expect(axisTicks(590)).toEqual([0, 200, 400, 600]);
  });
  it('puts a note on the bar that holds its day, and nowhere when the range does not', () => {
    const bars = visitBars(days('2026-10-05', 78), 'all');
    const [m] = placeAnnotations(bars, 'visits');
    expect(bars[m.index].start).toBe('2026-12-14');
    expect(placeAnnotations(visitBars(days('2026-10-05', 14), 'all'), 'visits')).toEqual([]);
  });
  it('refuses a file of another shape', () => {
    expect(parseTrafficHistory({ days: [] })).toBeNull();
    expect(parseTrafficHistory({ firstDay: '2026-10-05', days: days('2026-10-05', 1) })).not.toBeNull();
  });
});
