import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UpcomingSchema } from '../src/lib/schemas';
import { classifySource } from '../src/lib/source-tiers';
import { CALENDARS, updateCalendars, withCalendar, type Calendar } from './economic-calendar';

const TODAY = '2026-12-24';
const cal = (key: string) => CALENDARS.find((c) => c.key === key)!;
const ics = (day: string, summary: string) => `BEGIN:VEVENT\r\nDTSTAMP:20260721T100000Z\r\nDTSTART;TZID=MX-Central:${day}T060000\r\nSUMMARY:${summary}\r\nEND:VEVENT\r\n`;

// As each publisher wrote it on 2026-12-24, cut down.
const PAGES: Record<string, [string, string[]]> = {
  fomc: ['<h4>2026 FOMC Meetings</h4><b>December</b><p>8-9*</p><h4>2027 FOMC Meetings</h4><strong>January</strong> <div>26-27</div> <strong>March</strong> <div>16-17*</div><p>Note: A two-day meeting is scheduled for January 25-26, 2028.</p>', ['2026-12-09', '2027-01-27', '2027-03-17']],
  ecb: ['<dt>03/02/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1)</dd><dt>04/02/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference</dd><dt>24/02/2027</dt><dd>Governing Council of the ECB: non-monetary policy meeting (virtual)</dd>', ['2027-02-04']],
  boj: ['<h2>Table : 2027</h2><tr><td>Jan. 21 (Thurs.), 22 (Fri.)</td><td>Jan. 22 (Fri.)</td><td>Feb. 1 (Mon.)</td><td>Mar. 24 (Wed.)</td></tr><tr><td>Sept. 21 (Tues.), 22 (Wed.)</td><td>-</td></tr>', ['2027-01-22', '2027-09-22']],
  boe: ['<h2>2027 confirmed dates</h2><td>Thursday 4 February</td><td>February MPC Summary and minutes and February Monetary Policy Report</td><h2>2028 provisional dates</h2><td>Thursday 3 February</td><td>February MPC Summary and minutes</td>', ['2027-02-04', '2028-02-03']],
  banxico: ['{"webFutureResources":{"1":[{"futureResources":[{"referenceDate":"11/02/2027","title":"Anuncio de la Decisión de Política Monetaria"},{"referenceDate":"25/02/2027","title":"Minutas de las decisiones de política monetaria"}]}]}}', ['2027-02-11']],
  'us-cpi': ['<td>Friday, January 08, 2027</td><td>08:30 AM</td><td>Employment Situation for December 2026</td><td>Wednesday, January 13, 2027</td><td>08:30 AM</td><td>Consumer Price Index for December 2026</td>', ['2027-01-13']],
  'us-jobs': ['<td>Friday, January 08, 2027</td><td>08:30 AM</td><td>Employment Situation for December 2026</td><td>Tuesday, January 26, 2027</td><td>10:00 AM</td><td>State Employment and Unemployment (Monthly) for December 2026</td>', ['2027-01-08']],
  'us-gdp': ['{"Gross Domestic Product":{"release_dates":["2027-01-28T13:30:00+00:00"]},"Gross Domestic Product by State":{"release_dates":["2027-03-31T12:30:00+00:00"]}}', ['2027-01-28']],
  'mx-cpi': [ics('20270107', 'Índice Nacional de Precios al Consumidor (INPC). Base 2ª Quincena Julio\r\n  2018. Mensual. Cifras definitivas') + ics('20270122', 'Índice Nacional de Precios al Consumidor (INPC). 1a quincena. Cifras definitivas') + ics('20270125', 'Índice Nacional de Precios al Productor. Mensual'), ['2027-01-07']],
};

it.each(CALENDARS.map((c) => [c.key, c] as const))('%s: reads its publisher’s own page, and only its days', (key, c) => {
  expect(c.days(PAGES[key][0])).toEqual(PAGES[key][1]);
  expect(classifySource({ name: c.source.name, url: c.source.url, tier: 1 }).bestTier).toBe(1);
  expect(UpcomingSchema.safeParse({ id: `${key}-2027-01-01`, date: '2027-01-01', title: c.title, titleEs: c.titleEs, sources: [{ ...c.source, tier: 1 }] }).success).toBe(true);
});

describe('in a topic’s file', () => {
  const other = { id: 'fomc-minutes-row-of-a-person', date: '2027-01-06', title: 'The Fed publishes its minutes', sources: [{ name: 'Federal Reserve', url: 'https://www.federalreserve.gov/x', tier: 1 as const }] };
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  it('moves what its publisher moved and touches nothing else, nor a day that has come', () => {
    const first = withCalendar([other], cal('fomc'), ['2026-12-23', '2027-01-27'], '2026-12-20');
    expect(ids(withCalendar(first, cal('fomc'), ['2027-01-28', '2027-03-17'], TODAY))).toEqual(['fomc-2026-12-23', other.id, 'fomc-2027-01-28', 'fomc-2027-03-17']);
  });

  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'calendar-'));
    mkdirSync(join(root, 'trackers/markets/data'), { recursive: true });
    writeFileSync(join(root, 'trackers/markets/data/upcoming.json'), JSON.stringify([{ ...other, id: 'ecb-2027-02-05', date: '2027-02-05' }]));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('one that cannot be read, or has no day ahead, keeps the days it had', async () => {
    const read = async (url: string) => { if (url.includes('ecb')) throw new Error('HTTP 503'); return url.includes('boj') ? '<p>Moved</p>' : PAGES.fomc[0]; };
    const calendars: Calendar[] = ['fomc', 'ecb', 'boj'].map(cal);
    const r = await updateCalendars(root, { today: TODAY, read, calendars });
    expect(r).toEqual({ files: ['trackers/markets/data/upcoming.json'], failed: ['ecb: HTTP 503', 'boj: no day ahead on it'], read: 1 });
    expect(ids(JSON.parse(readFileSync(join(root, r.files[0]), 'utf8')))).toEqual(['fomc-2027-01-27', 'ecb-2027-02-05', 'fomc-2027-03-17']);
    expect((await updateCalendars(root, { today: TODAY, read, calendars })).files).toEqual([]);
  });
});
