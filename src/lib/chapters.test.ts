import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chapterFromHash, chapterHash, chapters, dateSpan, eraBounds, eventWhen, inOrder, openChapter, splitEra, windowWords, yearLabel } from './chapters';
import type { TimelineEra } from './schemas';

const TODAY = '2026-12-22';
const ev = (year: string, id = year) => ({ id, year, title: id, type: 'military', detail: '', sources: [] }) as unknown as TimelineEra['events'][number];

describe('dateSpan', () => {
  it.each([
    ['2004', '2004-01-01', '2004-12-31'],
    ['Oct 2001', '2001-10-01', '2001-10-31'],
    ['Feb 2024', '2024-02-01', '2024-02-29'],
    ['Nov 13, 2001', '2001-11-13', '2001-11-13'],
    ['2026-04-28', '2026-04-28', '2026-04-28'],
    ['2023–2024', '2023-01-01', '2024-12-31'],
    ['1980–88', '1980-01-01', '1988-12-31'],
    ['Apr–Nov 2021', '2021-04-01', '2021-11-30'],
    ['Aug 15–31, 2021', '2021-08-15', '2021-08-31'],
    ['Aug 13-21, 2026', '2026-08-13', '2026-08-21'],
    ['Apr 28–May 6, 1986', '1986-04-28', '1986-05-06'],
    ['Mar 18 – May 28, 1871', '1871-03-18', '1871-05-28'],
    ['Oct 2025–Mar 2026', '2025-10-01', '2026-03-31'],
    ['Jul 12–Aug 2021', '2021-07-12', '2021-08-31'],
    ['Oct 2023 – 2024', '2023-10-01', '2024-12-31'],
    ['2022–Present', '2022-01-01', TODAY],
    ['Oct 17, 2019 — 6:49 PM', '2019-10-17', '2019-10-17'],
    ['Oct 7, 2023 — 6:30–10:00 AM', '2023-10-07', '2023-10-07'],
    ['Apr 26, 1986 — Morning', '1986-04-26', '1986-04-26'],
    ['1990s', '1990-01-01', '1999-12-31'],
    ['Mid-2025', '2025-05-01', '2025-08-31'],
    ['Late Feb 2026', '2026-02-21', '2026-02-28'],
    ['Late Feb–Mar 2026', '2026-02-21', '2026-03-31'],
    ['Winter 1998–99', '1998-12-01', '1999-02-28'],
    ['27–28 Aug 2026', '2026-08-27', '2026-08-28'],
    ['16 Mar–15 Apr 2026', '2026-03-16', '2026-04-15'],
    ['Q1 2022', '2022-01-01', '2022-03-31'],
    ['2025 (reported Mar 2026)', '2025-01-01', '2025-12-31'],
    ['1271 CE', '1271-01-01', '1271-12-31'],
    ['1537–1541 CE', '1537-01-01', '1541-12-31'],
    ['2026', '2026-01-01', TODAY],
  ])('%s', (text, start, end) => {
    expect(dateSpan(text, TODAY)).toEqual({ start, end });
  });

  it.each(['-800', '-2600', '551 BCE', 'c. 2070 BCE', '168–164 BCE', 'c. 400,000–200,000 BCE', '600', '9', '~300 CE', 'someday'])('%s has no window', (text) => {
    expect(dateSpan(text, TODAY)).toBeNull();
  });
});

describe('inOrder', () => {
  const order = (...years: string[]) => inOrder(years.map((y) => ev(y))).map((e) => e.year);
  it('puts what has no day after what has one in that month, unless it was filed after it', () => {
    expect(order('Late Feb 2026', 'Late Feb–Mar 2026', 'Feb 22, 2026', 'Mar 2026', 'Dec 2024')).toEqual(['Dec 2024', 'Feb 22, 2026', 'Late Feb 2026', 'Late Feb–Mar 2026', 'Mar 2026']);
    expect(order('Sep 1973', 'Sep 11, 1973', 'Sep 24, 1973')).toEqual(['Sep 11, 1973', 'Sep 24, 1973', 'Sep 1973']);
    expect(order('Sep 11, 1973', 'Sep 1973', 'Sep 24, 1973')).toEqual(['Sep 11, 1973', 'Sep 1973', 'Sep 24, 1973']);
    expect(order('2013–2015', 'Mid 2016', 'Jan 25, 2016', 'Dec 8, 2016')).toEqual(['2013–2015', 'Jan 25, 2016', 'Mid 2016', 'Dec 8, 2016']);
  });
  it('reads the years before our era, and leaves what is no date where it was', () => {
    expect(order('1271 CE', '551 BCE', '-2600', 'c. 8,500–6,000 BCE', '600')).toEqual(['c. 8,500–6,000 BCE', '-2600', '551 BCE', '600', '1271 CE']);
    expect(order('2001', 'someday', '1999')).toEqual(['1999', '2001', 'someday']);
  });
});

describe('chapters', () => {
  it('takes the dates out of the name, or tells them from the events', () => {
    expect(splitEra('Civil War (1975–1990)')).toEqual({ name: 'Civil War', when: '1975–1990' });
    expect(splitEra('War Begins — Opening Battles (April–August 1846)')).toEqual({ name: 'War Begins — Opening Battles', when: 'April–August 1846' });
    expect(splitEra('Liquidation Campaign — 1986–1990')).toEqual({ name: 'Liquidation Campaign', when: '1986–1990' });
    expect(splitEra('Investigations & Accountability')).toEqual({ name: 'Investigations & Accountability' });
    expect(splitEra('COVID Crisis (second wave)')).toEqual({ name: 'COVID Crisis (second wave)' });
    const [a, b] = chapters([{ era: 'The Scandal', events: [ev('Mar 3, 2026'), ev('May 2026')] }, { era: 'SAF War 2023–', daily: true, events: [ev('Dec 1, 2026')] }], { today: TODAY, locale: 'es', englishEras: ['The Scandal'] });
    expect(a).toEqual({ name: 'The Scandal', when: 'mar – may 2026', window: { start: '2026-03-03', end: '2026-05-31' }, events: 2, lang: 'en' });
    expect(b).toEqual({ when: '1 dic 2026', window: { start: '2026-12-01', end: '2026-12-01' }, events: 1, daily: true });
    expect(windowWords({ start: '2011-01-01', end: '2024-12-08' }, 'en')).toBe('2011 – 2024');
  });

  it.each([
    ['Nov 13, 2001', '13 nov 2001'], ['Oct 2001', 'oct 2001'], ['2004', '2004'], ['2026-04-28', '28 abr 2026'], ['Aug 15–31, 2021', '15–31 ago 2021'],
    ['Apr 28–May 6, 1986', '28 abr–6 may 1986'], ['Oct 2025–Mar 2026', 'oct 2025–mar 2026'], ['551 BCE', '551 a. C.'], ['1271 CE', '1271'], ['2022–Present', '2022–hoy'],
    ['Oct 17, 2019 — 6:49 PM', '17 oct 2019 — 6:49 PM'], ['Late Feb 2026', 'fines de feb 2026'], ['Mid 2016', 'mediados de 2016'], ['Mid-2025', 'mediados de 2025'],
    ['Winter 1998–99', 'invierno de 1998–99'], ['1990s', 'años 1990'], ['Apr 26, 1986 — Morning', '26 abr 1986 — mañana'], ['~300 CE', 'c. 300'],
  ])('%s, in Spanish', (text, es) => {
    expect(eventWhen(text, 'es')).toBe(es);
    expect(eventWhen(text, 'en')).toBe(text === '2026-04-28' ? 'Apr 28, 2026' : text);
  });

  it('a year before our era says so', () => {
    expect(eventWhen('-2600', 'en')).toBe('2600 BCE');
    expect(yearLabel('-3100-01-01', 'es')).toBe('3100 a. C.');
    expect(yearLabel('0862-01-01', 'es')).toBe('862');
  });

  it('a chapter\'s name gives its days', () => {
    expect(eraBounds('Capetian Dynasty (987–1337)')).toMatchObject({ from: 9870101, to: 13371231 });
    expect(eraBounds('Second Term (Apr 2025–)')).toMatchObject({ from: 20250401, to: 99991231 });
    expect(eraBounds('Civilizations (before 1499)')?.from).toBe(-Infinity);
    expect(eraBounds('First Response (27–28 Aug)')).toBeNull();
    expect(eraBounds('Prehistoric (2.5M BCE – 1000 CE)')).toMatchObject({ from: -25000000000 + 101 });
    expect(eraBounds('Cold War')).toBeNull();
  });

  it('an address names a chapter', () => {
    expect(chapterFromHash(chapterHash(2), 5)).toBe(2);
    for (const h of ['#chapter-0', '#chapter-6', '#sec-map', '']) expect(chapterFromHash(h, 5)).toBeNull();
  });

  // The corpus: most chapters must reach the map, and no date read may be backwards.
  it('gives a window to nearly every chapter of the topics', () => {
    let all = 0; let dated = 0;
    for (const slug of fs.readdirSync('trackers')) {
      const file = path.join('trackers', slug, 'data/timeline.json');
      if (!fs.existsSync(file)) continue;
      for (const c of chapters(JSON.parse(fs.readFileSync(file, 'utf8')), { today: TODAY, locale: 'en' })) {
        all++;
        if (!c.window) continue;
        dated++;
        expect(c.window.start <= c.window.end, `${slug}: ${c.name}`).toBe(true);
      }
    }
    expect(dated / all).toBeGreaterThan(0.9);
  });
});

describe('a chapter with an English name on another language\'s page', () => {
  const era = (label: string) => [{ era: label, events: [{ id: 'a', year: 'Mar 3, 1936', title: 'x', type: 'y', detail: 'z', sources: [] }] }] as never;
  it('keeps years as the topic gives them, and says months in the page\'s language', () => {
    const when = (label: string) => chapters(era(label), { today: '2026-12-22', locale: 'es', englishEras: [label] })[0].when;
    expect(when('Rise of Fascism (1933–1938)')).toBe('1933–1938');
    expect(when('The March (Mar 1936)')).toBe('3 mar 1936');
  });
});

it('opens a story still going on where it is now, and one that ended at its start', () => {
  const list = [{}, {}, {}, { daily: true as const }];
  expect(openChapter(list, { live: true })).toBe(2);
  expect(openChapter(list.slice(0, 3), { live: true })).toBe(2);
  expect(openChapter(list, { live: true, country: true })).toBe(3);
  expect(openChapter(list, { live: false })).toBe(0);
  expect([openChapter([], { live: true }), openChapter([{ daily: true }], { live: true })]).toEqual([0, 0]);
});
