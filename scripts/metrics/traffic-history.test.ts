import { describe, it, expect } from 'vitest';
import { chunks, mergeDays, parseVisits, sessionsQuery, toDays, automatedCheck, likelyAutomated, weeklyVisitsLine, type HistoryDay, type TrafficHistoryFile, type Visit } from './traffic-history-core';
import { evaluateVisits, lostDays } from './traffic-history-health';
import { buildHistory, serialize } from './traffic-history';

const row = (day: string, over: Partial<Record<'ref' | 'src' | 'pv' | 'ua' | 'who', string | number>> & { paths?: string[] } = {}) =>
  [day, over.ref ?? '', over.src ?? '', '', over.pv ?? 1, 0, 0, 'Desktop', 'Chrome', over.ua ?? 'Mozilla/5.0', '147.0.1', 'Linux', '1920', '1080', 'America/New_York', over.who ?? '', 'mx', over.paths ?? ['/iran-conflict/']];
const day = (date: string, visits: number): HistoryDay => ({ date, visits, pageviews: visits, channels: visits ? { direct: visits } : {} });
const file = (days: HistoryDay[], firstDay = days[0].date): TrafficHistoryFile => ({ version: 1, updatedAt: '', firstDay, days, notes: [] });
const now = new Date('2026-12-22T05:41:00Z');

describe('what is read', () => {
  it('covers the range with no gap and no overlap', () => {
    const c = chunks('2026-10-01', '2026-12-22');
    expect(c[0].from).toBe('2026-10-01');
    expect(c.at(-1)!.to).toBe('2026-12-22');
    for (let i = 1; i < c.length; i++) expect(c[i].from).toBe(c[i - 1].to);
  });

  it('starts a day early, ends before today, and names a row limit', () => {
    const q = sessionsQuery({ from: '2026-12-08', to: '2026-12-22' });
    expect(q).toContain("timestamp >= toDateTime('2026-12-07 00:00:00')");
    expect(q).toContain("timestamp < toDateTime('2026-12-22 00:00:00')");
    expect(q).toMatch(/LIMIT 50000$/);
  });

  it('rejects anything that is not a day', () => {
    expect(() => sessionsQuery({ from: "2026-12-08' OR 1=1", to: '2026-12-22' })).toThrow();
  });
});

describe('days', () => {
  const r = { from: '2026-12-08', to: '2026-12-11' };
  it('drops the lead-in day and declared bots; channels add up to the visits; a quiet day is 0', () => {
    const visits = parseVisits([
      row('2026-12-07'),
      row('2026-12-08', { ref: 'www.google.com' }),
      row('2026-12-08', { src: 'telegram', pv: 3 }),
      row('2026-12-08', { ua: 'Mozilla/5.0 HeadlessChrome/140' }),
      row('2026-12-10'),
    ], r);
    const days = toDays(visits, r);
    expect(days).toEqual([
      { date: '2026-12-08', visits: 2, pageviews: 4, channels: { search: 1, own: 1 } },
      { date: '2026-12-09', visits: 0, pageviews: 0, channels: {} },
      { date: '2026-12-10', visits: 1, pageviews: 1, channels: { direct: 1 } },
    ]);
    for (const d of days) expect(Object.values(d.channels).reduce((a, b) => a + b, 0)).toBe(d.visits);
  });

  it('a closed day never goes down, and the refusal is reported', () => {
    const { days, kept } = mergeDays([day('2026-12-04', 43), day('2026-12-05', 10)], [day('2026-12-04', 13), day('2026-12-05', 12)]);
    expect(days.map((d) => d.visits)).toEqual([43, 12]);
    expect(kept).toEqual(['2026-12-04']);
  });
});

describe('visits that look automated', () => {
  const v = (over: Partial<Visit> = {}): Visit => ({ day: '2026-12-10', channel: 'direct', pageviews: 1, clicks: 0, scroll: 0, device: 'Desktop', setup: 'fleet', person: '', country: '', paths: [], ...over });
  const many = (n: number, over: Partial<Visit> = {}) => Array.from({ length: n }, () => v(over));

  it('marks the idle visits of a crowd of identical setups, not the ones that did something', () => {
    const all = [...many(9), v({ clicks: 2 })];
    expect(likelyAutomated(all).size).toBe(9);
  });
  it('leaves alone a small group, and a popular setup most people use normally', () => {
    expect(likelyAutomated(many(9)).size).toBe(0);
    expect(likelyAutomated([...many(20, { setup: 'phone' }), ...many(30, { setup: 'phone', scroll: 0.4 })]).size).toBe(0);
  });
  it('the self-check fails when the rule reaches the channels people come from', () => {
    const people = many(40, { channel: 'social', setup: 'p', clicks: 1 });
    const crawl = many(20);
    const good = [...people, ...crawl];
    expect(automatedCheck(good, likelyAutomated(good))).toMatchObject({ ok: true, line: expect.stringContaining('control group 0.0% of 40') });
    const bad = many(20, { channel: 'social' });
    expect(automatedCheck(bad, likelyAutomated(bad)).ok).toBe(false);
  });
  it('a day keeps its total and says how many of each channel were automated', () => {
    const all = [...many(10), v({ clicks: 1, setup: 'x' })];
    expect(toDays(all, { from: '2026-12-10', to: '2026-12-11' }, likelyAutomated(all))).toEqual([
      { date: '2026-12-10', visits: 11, pageviews: 11, channels: { direct: 11 }, automated: { direct: 10 } },
    ]);
  });
});

describe('buildHistory', () => {
  const query = (first: string, rows: unknown[][]) => async (sql: string) => (sql.includes('min(timestamp))') && sql.startsWith('SELECT toString(toDate(min') ? [[first, 9]] : rows);

  it('two runs over the same data give the same days', async () => {
    const q = query('2026-12-01', [row('2026-12-02'), row('2026-12-20')]);
    const a = await buildHistory({ query: q, prev: null, now });
    const b = await buildHistory({ query: q, prev: a.file, now });
    expect(a.file.readers).toMatchObject({ from: '2026-11-22', to: '2026-12-22', visits: 2 });
    expect(a.file.days).toHaveLength(21);
    expect(a.file.days.reduce((n, d) => n + d.visits, 0)).toBe(2);
    expect(b.file.days).toEqual(a.file.days);
  });

  it('keeps the first day it ever measured when PostHog forgets it', async () => {
    const prev = file([day('2026-04-01', 5), day('2026-12-21', 5)]);
    const r = await buildHistory({ query: query('2026-06-01', []), prev, now });
    expect(r.file.firstDay).toBe('2026-04-01');
    expect(r.file.days[0]).toEqual(day('2026-04-01', 5));
    expect(r.kept).toContain('2026-12-21');
  });

  it('an empty project is an error, never a file of zeros', async () => {
    await expect(buildHistory({ query: async () => [['1970-01-01', 0]], prev: null, now })).rejects.toThrow(/no pageviews/);
  });

  it('serializes to valid JSON, one day per line', () => {
    const f = file([day('2026-12-20', 1), day('2026-12-21', 2)]);
    const s = serialize(f);
    expect(JSON.parse(s)).toEqual(f);
    expect(s.split('\n').filter((l) => l.includes('"date"'))).toHaveLength(2);
    const topics = ['a', 'b'].map((slug) => ({ slug, visits: 2, read: 1 }));
    const r = { ...f, readers: { from: '', to: '', rule: '', visits: 4, automated: 0, read: 2, returning: [], countries: [{ country: 'MX', visits: 4, automated: 0, read: 2 }], topics } };
    expect(JSON.parse(serialize(r))).toEqual(r);
    expect(serialize(r).split('\n').filter((l) => l.includes('"slug"'))).toHaveLength(2);
  });
});

describe('watching the history', () => {
  const at = '2026-12-22T12:00:00Z';
  it('a day lost by PostHog is reported, a session or two is not', () => {
    expect(lostDays([day('2026-12-10', 60), day('2026-12-11', 60)], [day('2026-12-10', 59), day('2026-12-11', 30)])).toEqual([{ date: '2026-12-11', had: 60, now: 30 }]);
  });
  it('fails when the history stops or a closed day changed, ok otherwise', () => {
    expect(evaluateVisits(file([day('2026-12-21', 5)]), at).status).toBe('ok');
    expect(evaluateVisits(file([day('2026-12-18', 5)]), at)).toMatchObject({ status: 'fail', detail: expect.stringContaining('2026-12-18') });
    expect(evaluateVisits({ ...file([day('2026-12-21', 5)]), lost: [{ date: '2026-12-11', had: 60, now: 30 }] }, at).status).toBe('fail');
    expect(evaluateVisits(null, at).status).toBe('unknown');
  });
  it('the Monday line has four whole weeks, without automated visits, and a dash for one not fully measured', () => {
    const days = Array.from({ length: 24 }, (_, i) => ({ ...day(new Date(Date.UTC(2026, 10, 28 + i)).toISOString().slice(0, 10), 10), automated: { direct: 1 } }));
    expect(weeklyVisitsLine(file(days), new Date('2026-12-21T06:00:00Z'))).toBe('Visits by week, last four whole weeks: — → 63 → 63 → 63 (+0% on the week before). Left out as likely automated: 21.');
  });
});
