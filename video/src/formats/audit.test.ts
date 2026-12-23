import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardHeight, cardRows, kpiMeta, CARD, SLOT_BOTTOM, BRIEF_CAPTION } from './beats';
import { EARLIER, earlierOf } from './context';
import type { TrackerEvent } from './data';
import { dataDate, dataDay } from './dates';
import { UI } from './l10n';
import { dayEs } from './localize';
import { toKpi } from './judge';
import { coverProblems, readingProblems, type TextBox } from './qa';
import type { BriefCandidate } from './select';
import { milestoneTimes, saidTimes, spreadWords } from './timing';

/** What the audit of the 2026-12-23 videos found, held here. */
describe("a figure's date", () => {
  it('is the one its source states, not the day it was checked', () => {
    expect(dataDate('UN HRMMU via Ukrainska Pravda (Nov 17, 2026; through Oct 2026)', '2026-12-21')).toBe('2026-10');
    expect(dataDate('Gaza medical sources via WAFA (Dec 20, 2026)', '2026-12-21')).toBe('2026-12-20');
    expect(dataDate('Africa CDC figures as of 19 Dec via Breitbart/AP, 21 Dec 2026', '2026-12-23')).toBe('2026-12-19');
    expect(dataDate('Federal Reserve target range (BIS policy-rate series), 2026-12-15', '2026-12-23')).toBe('2026-12-15');
    expect(dataDate('ECDC epidemic update, 17 December 2026 (data as of 16 December)', '2026-12-20')).toBe('2026-12-16');
  });
  it('is none when the source states none, or only a later one', () => {
    expect(dataDate('UNHCR', '2026-12-21')).toBeNull();
    expect(dataDate(undefined)).toBeNull();
    expect(dataDate('Forecast for March 2027', '2026-12-21')).toBeNull();
    expect(dataDate('may be higher; the march on 40 towns', '2026-12-21')).toBeNull();
  });
  it('reads as such on screen, in both languages', () => {
    expect(dataDay('2026-12-20', '2026-12-21')).toBe('DEC 20');
    expect(dataDay('2026-10', '2026-12-21')).toBe('OCT 2026');
    expect(dataDay('2025-08-03', '2026-12-21')).toBe('AUG 2025');
    expect([dayEs('DEC 20'), dayEs('JAN 2026')]).toEqual(['20 DIC', 'ENE 2026']);
    const said = toKpi({ id: 'a', label: 'Deaths', value: '17,994+', source: 'UN (Nov 17, 2026; through Oct 2026)', lastUpdated: '2026-12-21' });
    expect(UI.en.dated(said.asOf!, said.checked)).toBe('as of OCT 2026');
    const checked = toKpi({ id: 'a', label: 'Deaths', value: '20', source: 'Interior ministry', lastUpdated: '2026-12-21' });
    expect(UI.en.dated(checked.asOf!, checked.checked)).toBe('checked DEC 21');
    expect(UI.es.dated('20 DIC')).toBe('al 20 DIC');
    expect(UI.es.dated('OCT 2026')).toBe('a OCT 2026');
  });
});

describe('the timeline follows the voice', () => {
  const items = [
    { date: '2026-11-18', label: 'First ground push' },
    { date: '2026-12-18', label: 'Eisenkot: troops to stay' },
    { date: '2026-12-21', label: 'UN warehouse shelled' },
    { date: '2026-12-21', label: 'Board of Peace disarm offer' },
  ];
  const en = 'On November 18, Israel began a ground push in central Gaza. On December 18, Prime Minister Eisenkot said troops would stay a very long time.';
  it('finds the milestones the voice names, and only those', () => {
    const w = spreadWords(en, 0, 10);
    const [a, b, c, d] = saidTimes(w, items);
    expect(a).toBe(w.find((x) => x.w === 'November')!.s);
    expect(b).toBe(w.find((x) => x.w === 'December')!.s);
    expect([c, d]).toEqual([null, null]);
  });
  it('reads Spanish dates, months alone and labels', () => {
    const es = spreadWords('El 18 de noviembre, Israel inició una incursión. El 18 de diciembre, dijo que las tropas seguirían.', 0, 10);
    expect(saidTimes(es, items.slice(0, 2))).toEqual([es[1].s, es.filter((x) => x.w === '18')[1].s]);
    const month = spreadWords('In November the push began. A UN warehouse was shelled. Then came the disarm offer from the Board.', 0, 10);
    expect(saidTimes(month, items).map((x) => x !== null)).toEqual([true, false, true, true]);
  });
  it('gives two milestones of one day the date only once', () => {
    const w = spreadWords('On December 21 two things happened.', 0, 5);
    expect(saidTimes(w, items.slice(2)).map((x) => x !== null)).toEqual([true, false]);
  });
  it('spreads the rest between their neighbours, always in order', () => {
    expect(milestoneTimes([null, null, null], 0, 8)).toEqual([0, 4, 8]);
    expect(milestoneTimes([2, null, 6], 0, 8)).toEqual([2, 4, 6]);
    expect(milestoneTimes([null, 4], 0, 8)).toEqual([0, 4]);
    const tail = milestoneTimes([1, null, null], 0, 7);
    expect(tail).toEqual([1, 3, 5]);
  });
});

describe('earlier on this topic', () => {
  const ev = (id: string, title: string, date: string, over: Partial<TrackerEvent> = {}): TrackerEvent => ({ slug: 'x', id, title, detail: '', date, sources: [{ name: 'Reuters', tier: 2 }], ...over });
  const main = ev('main', 'US steps up planning for possible strikes on Cuba', '2026-12-22');
  const pick = { tracker: { slug: 'x' }, event: main } as unknown as BriefCandidate;
  const run = (events: TrackerEvent[]) => earlierOf(pick, [main, ...events], '2026-12-23').map((x) => x.eventId);
  it('puts what is closest to the story first, then the newest', () => {
    expect(run([ev('grid', 'Power grid collapses again in Havana', '2026-12-20'), ev('plan', 'Pentagon denies planning any landing', '2026-12-10'), ev('food', 'Bread ration cut in Santiago', '2026-12-21')])).toEqual(['plan', 'food', 'grid']);
  });
  it('leaves out the unverified, the weakly sourced, the old, the same day and the same story', () => {
    expect(run([
      ev('u', 'Power grid collapses again', '2026-12-20', { status: 'unverified' }),
      ev('t', 'Power grid collapses again', '2026-12-20', { sources: [{ name: 'Blog', tier: 4 }] }),
      ev('o', 'Power grid collapses again', '2026-10-20'),
      ev('d', 'Power grid collapses again', '2026-12-22'),
      ev('s', 'US steps up planning for strikes on Cuba, officials say', '2026-12-21'),
    ])).toEqual([]);
    expect(EARLIER.max).toBeGreaterThanOrEqual(2);
  });
});

describe('what fits and can be read', () => {
  it('says a day once', () => {
    expect(kpiMeta('Interior minister via CNN, Dec 22', 'as of DEC 22', 900)).toBe('Interior minister via CNN, Dec 22');
    expect(kpiMeta('Interior minister via CNN', 'as of DEC 22', 900)).toBe('Interior minister via CNN · as of DEC 22');
  });
  it('keeps the card clear of the captions', () => {
    const two = ['x'.repeat(84), 'x'.repeat(84)];
    expect(cardRows(two)).toBe(2);
    expect(cardHeight(two)).toBeLessThanOrEqual(CARD.max);
    expect(cardRows(['x'.repeat(100), 'x'.repeat(100), 'x'])).toBeLessThan(3);
    expect(SLOT_BOTTOM).toBeLessThan(BRIEF_CAPTION.top);
  });
  it('asks the first frame for its headline', () => {
    const box = (over: Partial<TextBox>): TextBox => ({ text: 'Drone strike kills three', lines: [], layer: 'ui', fontSize: 80, color: [255, 255, 255], opacity: 1, clipped: false, ...over });
    expect(coverProblems([box({})])).toEqual([]);
    expect(coverProblems([box({ opacity: 0 }), box({ fontSize: 28 }), box({ layer: 'map' })])).toMatchObject([{ level: 'error', rule: 'cover' }]);
  });
  it('warns about a text gone before it is read', () => {
    expect(readingProblems([{ text: 'one two three four five six', from: 0, to: 2.5 }])).toEqual([]);
    expect(readingProblems([{ text: 'one two three four five six', from: 0, to: 1.5 }])).toMatchObject([{ level: 'warning', rule: 'reading-time' }]);
  });
});

describe('the compositions bundle', () => {
  // Types and tests pass with "./dates.js"; Remotion's bundler does not find it, and only a render said so.
  it('no file they load imports a value through a .js path', () => {
    const seen = new Set<string>();
    const bad: string[] = [];
    const walk = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      const src = readFileSync(join(__dirname, name), 'utf8');
      for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'(\.\/[^']+)'/gm)) {
        if (m[1].endsWith('.js')) bad.push(`${name} → ${m[1]}`);
        const next = [`${m[1].slice(2)}.ts`, `${m[1].slice(2)}.tsx`].find((f) => existsSync(join(__dirname, f)));
        if (next) walk(next);
      }
    };
    walk('index.ts');
    expect(seen.size).toBeGreaterThan(8);
    expect(bad).toEqual([]);
  });
});
