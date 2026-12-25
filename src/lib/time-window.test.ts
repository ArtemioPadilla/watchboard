import { describe, expect, it } from 'vitest';
import {
  addDays, binDaysFor, clampWindow, daysBetween, defaultWindow, eventHistogram, isLiveTracker,
  lineTimeFactor, matchPreset, pointTimeFactor, presetWindow, stepWindow, timeState, timelineRange, timeViewParams, windowEndingOn, windowFromParams,
  BEFORE_WINDOW_LINE, BEFORE_WINDOW_POINT, AGED_LINE, AGED_POINT, ageFactor, newestInWindow, latestBeforeWindow, eventsInWindow, recordRange, shiftWindow,
} from './time-window';

const TODAY = '2026-12-20';

describe('a point older than the time bar', () => {
  it('stays drawn and never starts the bar at "1 Jan 1"', () => {
    const dates = ['0001-01-01', '0969-01-01', '2011-01-25'];
    expect(timelineRange({ dates, today: TODAY, live: true }).min).toBe('2011-01-25');
    expect(pointTimeFactor('0001-01-01', { start: '2011-01-25', end: TODAY })).toBe(1);
    expect(latestBeforeWindow(dates.slice(0, 2), { start: '2026-12-01', end: TODAY })).toBeNull();
  });
});

describe('timelineRange', () => {
  it('reaches today on a live tracker, whatever its newest item', () => {
    expect(timelineRange({ dates: ['2026-03-01', '2026-11-18'], today: TODAY, live: true })).toEqual({ min: '2026-03-01', max: TODAY });
  });

  it('ends at the later of the end date and the newest item otherwise', () => {
    expect(timelineRange({ dates: ['1914-07-28', '1918-06-01'], today: TODAY, live: false, endDate: '1918-11-11' }))
      .toEqual({ min: '1914-07-28', max: '1918-11-11' });
    expect(timelineRange({ dates: ['1914-07-28', '1919-06-28'], today: TODAY, live: false, endDate: '1918-11-11' }))
      .toEqual({ min: '1914-07-28', max: '1919-06-28' });
    expect(timelineRange({ dates: ['2020-01-01', '2024-05-02'], today: TODAY, live: false })).toEqual({ min: '2020-01-01', max: '2024-05-02' });
  });

  it('ignores items after today and junk', () => {
    expect(timelineRange({ dates: ['2026-12-01', '2027-01-05', 'soon', undefined], today: TODAY, live: false }))
      .toEqual({ min: '2026-12-01', max: '2026-12-01' });
  });

  it('is one day when there is nothing dated', () => {
    expect(timelineRange({ dates: [], today: TODAY, live: true })).toEqual({ min: TODAY, max: TODAY });
  });
});

describe('isLiveTracker', () => {
  it('is false for historical trackers and for ended arcs', () => {
    expect(isLiveTracker(false, undefined, TODAY)).toBe(true);
    expect(isLiveTracker(true, undefined, TODAY)).toBe(false);
    expect(isLiveTracker(false, '2026-05-01', TODAY)).toBe(false);
    expect(isLiveTracker(false, '2027-01-01', TODAY)).toBe(true);
  });
});

describe('windows', () => {
  const range = { min: '2026-01-23', max: TODAY };

  it('builds presets that end on the given day', () => {
    expect(presetWindow('7d', range)).toEqual({ start: '2026-12-14', end: TODAY });
    expect(presetWindow('30d', range, '2026-06-30')).toEqual({ start: '2026-06-01', end: '2026-06-30' });
    expect(presetWindow('all', range, '2026-06-30')).toEqual({ start: range.min, end: '2026-06-30' });
    // Near the start the window is cut at the range.
    expect(presetWindow('30d', range, '2026-01-30')).toEqual({ start: range.min, end: '2026-01-30' });
  });

  it('names the preset a window is', () => {
    expect(matchPreset({ start: '2026-12-14', end: TODAY }, range)).toBe('7d');
    expect(matchPreset({ start: '2026-11-21', end: TODAY }, range)).toBe('30d');
    expect(matchPreset({ start: range.min, end: '2026-05-01' }, range)).toBe('all');
    expect(matchPreset({ start: '2026-12-01', end: TODAY }, range)).toBeNull();
  });

  it('keeps a window inside the range, start before end', () => {
    expect(clampWindow({ start: '2025-01-01', end: '2027-01-01' }, range)).toEqual({ start: range.min, end: range.max });
    expect(clampWindow({ start: '2026-08-01', end: '2026-07-01' }, range)).toEqual({ start: '2026-07-01', end: '2026-07-01' });
  });

  it('opens a busy live tracker on its last week and a quiet one on everything', () => {
    const busy = ['2026-12-15', '2026-12-16', '2026-12-18', '2026-12-19', '2026-12-20', '2026-02-01'];
    expect(defaultWindow(range, true, busy)).toEqual({ start: '2026-12-14', end: TODAY });
    const month = ['2026-11-25', '2026-12-01', '2026-12-05', '2026-12-10', '2026-12-19'];
    expect(defaultWindow(range, true, month)).toEqual({ start: '2026-11-21', end: TODAY });
    expect(defaultWindow(range, true, ['2026-02-01', '2026-03-01'])).toEqual({ start: range.min, end: TODAY });
    expect(defaultWindow(range, false, busy)).toEqual({ start: range.min, end: TODAY });
  });

  it('places an item against the window', () => {
    const win = { start: '2026-12-01', end: '2026-12-10' };
    expect(timeState('2026-11-30', win)).toBe('before');
    expect(timeState('2026-12-01', win)).toBe('in');
    expect(timeState('2026-12-10T22:00:00Z', win)).toBe('in');
    expect(timeState('2026-12-11', win)).toBe('after');
    expect(pointTimeFactor('2026-11-01', win)).toBe(BEFORE_WINDOW_POINT);
    expect(pointTimeFactor('2026-12-11', win)).toBe(0);
    expect(pointTimeFactor('2026-12-11', win, true)).toBe(1);
    expect(lineTimeFactor('2026-11-25', win)).toBe(BEFORE_WINDOW_LINE);
    expect(lineTimeFactor('2026-12-05', win)).toBe(1);
    expect(lineTimeFactor('2026-12-12', win)).toBe(0);
  });

  it('leaves a ghost line only for one window length before the window', () => {
    const win = { start: '2026-12-01', end: '2026-12-10' }; // 10 days
    expect(lineTimeFactor('2026-11-21', win)).toBe(BEFORE_WINDOW_LINE);
    expect(lineTimeFactor('2026-11-20', win)).toBe(0);
    // A short window still keeps a week of ghosts.
    const day = { start: '2026-12-10', end: '2026-12-10' };
    expect(lineTimeFactor('2026-12-03', day)).toBe(BEFORE_WINDOW_LINE);
    expect(lineTimeFactor('2026-12-02', day)).toBe(0);
  });
});

describe('windowFromParams', () => {
  const range = { min: '2026-01-23', max: TODAY };
  const fallback = { start: '2026-12-14', end: TODAY };

  it('reads date and from', () => {
    expect(windowFromParams({ date: '2026-06-30', from: '2026-06-01' }, range, fallback)).toEqual({ start: '2026-06-01', end: '2026-06-30' });
  });

  it('keeps the opening length for a link with a date only', () => {
    expect(windowFromParams({ date: '2026-06-30' }, range, fallback)).toEqual({ start: '2026-06-24', end: '2026-06-30' });
    expect(windowFromParams({ date: '2026-06-30' }, range, { start: range.min, end: TODAY })).toEqual({ start: range.min, end: '2026-06-30' });
  });

  it('ignores a date outside the range or not a date', () => {
    expect(windowFromParams({ date: '2030-01-01' }, range, fallback)).toEqual(fallback);
    expect(windowFromParams({ date: '2026-02-30' }, range, fallback)).toEqual(fallback);
    expect(windowFromParams({}, range, fallback)).toEqual(fallback);
  });
});

describe('eventHistogram', () => {
  it('picks a bin width that keeps the bar under ~150 bars', () => {
    expect(binDaysFor(90)).toBe(1);
    expect(binDaysFor(332)).toBe(7);
    expect(binDaysFor(1_600)).toBe(30);
    expect(binDaysFor(51_000)).toBe(365);
  });

  it('counts events per bin, newest bin ending on the last day', () => {
    const range = { min: '2026-12-01', max: '2026-12-10' };
    const bins = eventHistogram([
      '2026-12-10', '2026-12-10', '2026-12-09', '2026-12-01', '2026-11-30',
    ], range, 3);
    expect(bins.map(b => [b.start, b.end])).toEqual([
      ['2026-12-01', '2026-12-01'], ['2026-12-02', '2026-12-04'], ['2026-12-05', '2026-12-07'], ['2026-12-08', '2026-12-10'],
    ]);
    expect(bins[3]).toMatchObject({ total: 3 });
    expect(bins[0].total).toBe(1);
    expect(bins.reduce((s, b) => s + b.total, 0)).toBe(4);
  });

  it('has one bin per day on a short range', () => {
    const bins = eventHistogram([], { min: '2026-12-14', max: TODAY });
    expect(bins).toHaveLength(7);
    expect(daysBetween(bins[0].start, bins[6].end)).toBe(6);
    expect(addDays(bins[0].start, 1)).toBe(bins[1].start);
  });
});

describe('recordRange', () => {
  const range = { min: '2014-09-21', max: '2026-12-24' };
  const daily = Array.from({ length: 160 }, (_, i) => addDays('2026-07-13', i));

  it('starts where the items follow one another, not at a stray one from years before (yemen-conflict)', () => {
    expect(recordRange(range, ['2014-09-21', '2018-06-13', ...daily])).toEqual({ min: '2026-07-13', max: '2026-12-24' });
    // The stray one is a place on the map, not an event: the range starts there all the same.
    expect(recordRange(range, daily).min).toBe('2026-07-13');
  });
  it('keeps the whole range when the record is most of it, or few of the items', () => {
    expect(recordRange({ min: '2026-06-01', max: '2026-12-24' }, ['2026-06-01', ...daily.slice(60)])).toEqual({ min: '2026-06-01', max: '2026-12-24' });
    const old = Array.from({ length: 40 }, (_, i) => `${1980 + i}-01-01`);
    expect(recordRange({ min: '1980-01-01', max: '2026-12-24' }, [...old, ...daily.slice(0, 5)]).min).toBe('1980-01-01');
    expect(recordRange(range, [])).toEqual(range);
  });
});

describe('shiftWindow', () => {
  const range = { min: '2026-08-13', max: '2026-12-24' };
  const win = { start: '2026-10-07', end: '2026-11-27' };
  it('moves by whole days, keeping its length', () => {
    expect(shiftWindow(win, -10, range)).toEqual({ start: '2026-09-27', end: '2026-11-17' });
    expect(shiftWindow(win, 0, range)).toBe(win);
  });
  it('stops at either end of the range', () => {
    expect(shiftWindow(win, -500, range)).toEqual({ start: '2026-08-13', end: '2026-10-03' });
    expect(shiftWindow(win, 500, range)).toEqual({ start: '2026-11-03', end: '2026-12-24' });
  });
});

describe('stepWindow', () => {
  const range = { min: '2026-01-01', max: '2026-01-31' };

  it('slides a window and loops back to the start once its end is reached', () => {
    expect(stepWindow({ start: '2026-01-10', end: '2026-01-16' }, range, 7)).toEqual({ start: '2026-01-17', end: '2026-01-23' });
    // The last step stops on the last day, keeping the length.
    expect(stepWindow({ start: '2026-01-24', end: '2026-01-30' }, range, 7)).toEqual({ start: '2026-01-25', end: '2026-01-31' });
    expect(stepWindow({ start: '2026-01-25', end: '2026-01-31' }, range, 7)).toEqual({ start: '2026-01-01', end: '2026-01-07' });
  });

  it('grows a window that starts on the first day, then starts over', () => {
    expect(stepWindow({ start: '2026-01-01', end: '2026-01-10' }, range, 7)).toEqual({ start: '2026-01-01', end: '2026-01-17' });
    expect(stepWindow({ start: '2026-01-01', end: '2026-01-31' }, range, 7)).toEqual({ start: '2026-01-01', end: '2026-01-07' });
  });

  it('goes on sliding a week that has looped to the first day', () => {
    const looped = stepWindow({ start: '2026-01-25', end: '2026-01-31' }, range, 7, false);
    expect(looped).toEqual({ start: '2026-01-01', end: '2026-01-07' });
    expect(stepWindow(looped, range, 7, false)).toEqual({ start: '2026-01-08', end: '2026-01-14' });
  });

  it('moves at least one day', () => {
    expect(stepWindow({ start: '2026-01-10', end: '2026-01-10' }, range, 0)).toEqual({ start: '2026-01-11', end: '2026-01-11' });
  });
});

describe('timeViewParams', () => {
  const win = { start: '2026-12-01', end: '2026-12-10' };
  it('writes nothing until the reader moves the time', () => {
    expect(timeViewParams(win, false, true, '2026-12-20')).toEqual({});
  });
  it('leaves the date out while a live window ends today', () => {
    expect(timeViewParams({ start: '2026-12-14', end: '2026-12-20' }, true, true, '2026-12-20')).toEqual({ from: '2026-12-14' });
    expect(timeViewParams(win, true, true, '2026-12-20')).toEqual({ from: '2026-12-01', date: '2026-12-10' });
    expect(timeViewParams({ start: '1914-07-28', end: '1918-11-11' }, true, false, '1918-11-11')).toEqual({ from: '1914-07-28', date: '1918-11-11' });
  });
});

describe('windowEndingOn', () => {
  const range = { min: '2026-01-01', max: '2026-12-31' };
  it('keeps the length, or the first day of an "all" window', () => {
    expect(windowEndingOn({ start: '2026-06-01', end: '2026-06-07' }, '2026-03-10', range)).toEqual({ start: '2026-03-04', end: '2026-03-10' });
    expect(windowEndingOn({ start: '2026-01-01', end: '2026-06-07' }, '2026-03-10', range)).toEqual({ start: '2026-01-01', end: '2026-03-10' });
  });
});

describe('age inside the window (F4b)', () => {
  const win = { start: '2026-11-01', end: '2026-12-20' };
  it('fades from the last day to a floor, and only with aging on', () => {
    expect(ageFactor('2026-12-20', win, AGED_POINT)).toBe(1);
    expect(ageFactor('2026-12-13', win, AGED_POINT)).toBeCloseTo(AGED_POINT + (1 - AGED_POINT) * 0.5);
    expect(ageFactor('2026-11-02', win, AGED_LINE)).toBe(AGED_LINE);
    expect(pointTimeFactor('2026-11-02', win, false, true)).toBe(AGED_POINT);
    expect(pointTimeFactor('2026-11-02', win)).toBe(1);
    expect(pointTimeFactor('2026-11-02', win, true, true)).toBe(1); // a base never fades
    expect(lineTimeFactor('2026-12-20', win, true)).toBe(1);
    expect(lineTimeFactor('2026-12-06', win, true)).toBe(AGED_LINE); // AGE_SPAN_DAYS before the end
    // Before the window, the ghost factors are unchanged.
    expect(pointTimeFactor('2026-10-30', win, false, true)).toBe(BEFORE_WINDOW_POINT);
  });

  it('rings the newest day, best tier first, at most three, never a base', () => {
    const items = [
      { id: 'a', date: '2026-12-18', tier: 2 },
      { id: 'b', date: '2026-12-19', tier: 3 },
      { id: 'c', date: '2026-12-19', tier: 1 },
      { id: 'd', date: '2026-12-19', tier: 2 },
      { id: 'e', date: '2026-12-19', tier: 4 },
      { id: 'f', date: '2026-12-20', base: true },
      { id: 'g', date: '2026-12-21', tier: 1 }, // after the window
    ];
    expect(newestInWindow(items, win).map(i => i.id)).toEqual(['c', 'd', 'b']);
    expect(newestInWindow(items, { start: '2026-01-01', end: '2026-01-02' })).toEqual([]);
  });

  it('names the map\'s latest day only when the window holds nothing it draws', () => {
    const week = { start: '2026-12-15', end: '2026-12-21' };
    // iran-conflict on 2026-12-21: events every day, newest map point Nov 26.
    expect(latestBeforeWindow(['2026-09-19', '2026-11-26', undefined, '2026-10-11'], week)).toBe('2026-11-26');
    expect(latestBeforeWindow(['2026-11-26', '2026-12-16T08:00:00Z'], week)).toBeNull();
    // Only later items (a window moved back in time): nothing to offer.
    expect(latestBeforeWindow(['2026-12-25'], { start: '2026-12-01', end: '2026-12-07' })).toBeNull();
    expect(latestBeforeWindow([], week)).toBeNull();
  });
});

describe('eventsInWindow (plan F5)', () => {
  const ev = (id: string, resolvedDate: string) => ({ id, resolvedDate });
  const events = [
    ev('a', '2026-12-14'), ev('b', '2026-12-15'), ev('c', '2026-12-20'),
    ev('d', '2026-12-15'), ev('e', '2026-12-21'), ev('f', ''),
  ];
  const week = { start: '2026-12-15', end: '2026-12-20' };

  it('lists the whole window, newest day first, each day in its own order', () => {
    const r = eventsInWindow(events, week);
    expect(r.days.map(d => [d.day, d.events.map(e => e.id)])).toEqual([
      ['2026-12-20', ['c']],
      ['2026-12-15', ['b', 'd']],
    ]);
    expect(r.total).toBe(3);
    expect(r.shown).toBe(3);
  });

  it('stops at max and still counts the rest', () => {
    const r = eventsInWindow(events, week, 2);
    expect(r.days.flatMap(d => d.events.map(e => e.id))).toEqual(['c', 'b']);
    expect(r.total).toBe(3);
    expect(r.shown).toBe(2);
  });
});

describe('timelineSpans', () => {
  const today = '2026-12-21';
  it('splits a finished story whose epilogue is long: the period ends on its end date', async () => {
    const { timelineSpans } = await import('./time-window');
    const dates = ['1914-06-28', '1916-07-01', '1918-11-11', '1927-07-24', '2026-04-25', '2026-09-09'];
    const spans = timelineSpans({ dates, today, live: false, endDate: '1918-11-11' });
    expect(spans.period).toEqual({ min: '1914-06-28', max: '1918-11-11' });
    expect(spans.after).toEqual({ min: '1927-07-24', max: '2026-09-09' });
  });

  it('keeps one range when the epilogue is short, or short beside the period', async () => {
    const { timelineSpans, timelineRange } = await import('./time-window');
    // Four months after a 14-year war (mexico-us-conflict).
    const short = { dates: ['1834-01-01', '1848-02-02', '1848-05-30'], today, live: false, endDate: '1848-02-02' };
    expect(timelineSpans(short)).toEqual({ period: timelineRange(short) });
    // A long epilogue, but shorter than half the period (european-conquest-americas).
    const long = { dates: ['1450-01-01', '1898-01-01', '2026-08-10'], today, live: false, endDate: '1898-01-01' };
    expect(timelineSpans(long).after).toBeUndefined();
  });

  it('never splits a live tracker, nor one with nothing in its period', async () => {
    const { timelineSpans } = await import('./time-window');
    expect(timelineSpans({ dates: ['2020-01-01', '2026-12-01'], today, live: true, endDate: '2020-06-01' }).after).toBeUndefined();
    expect(timelineSpans({ dates: ['2024-01-01', '2026-12-01'], today, live: false, endDate: '2020-06-01' }).after).toBeUndefined();
  });

  it('maps a day to its span', async () => {
    const { timelineSpans, rangeForDay, spanOf, inSpans } = await import('./time-window');
    const spans = timelineSpans({ dates: ['2001-09-11', '2001-12-31', '2011-05-02', '2026-09-11'], today, live: false, endDate: '2001-12-31' });
    expect(spanOf(spans, '2001-10-07')).toBe('period');
    expect(spanOf(spans, '2011-05-02')).toBe('after');
    expect(rangeForDay(spans, '2011-05-02')).toBe(spans.after);
    expect(rangeForDay(spans, '2001-12-31')).toBe(spans.period);
    expect(inSpans(spans, '2001-09-10')).toBe(false);
    expect(inSpans(spans, '2026-09-11')).toBe(true);
  });
});
