import { describe, expect, it } from 'vitest';
import { clampSwipe, defaultCompareDays, earlierWindow, itemsInWindow, linesFor, pointsUpTo, windowDays } from './map-compare';

const week = { start: '2026-12-15', end: '2026-12-21' };

describe('map compare', () => {
  it('compares a short window with a month earlier, a long one with an offset as long as itself', () => {
    expect(windowDays(week)).toBe(7);
    expect(defaultCompareDays(week)).toBe(30);
    expect(defaultCompareDays({ start: '2026-11-22', end: '2026-12-21' })).toBe(30);
    expect(defaultCompareDays({ start: '2026-10-01', end: '2026-12-21' })).toBe(90);
    expect(defaultCompareDays({ start: '2022-02-24', end: '2026-12-21' })).toBe(365);
  });

  it('moves the window back, keeping its length', () => {
    expect(earlierWindow(week, 30)).toEqual({ start: '2026-11-15', end: '2026-11-21' });
    expect(earlierWindow({ start: '2026-03-01', end: '2026-03-01' }, 1)).toEqual({ start: '2026-02-28', end: '2026-02-28' });
  });

  it('draws what each window draws, and counts what falls inside it', () => {
    const points = [
      { id: 'base', date: '2026-01-01', base: true },
      { id: 'old', date: '2026-11-16' },
      { id: 'new', date: '2026-12-16' },
    ];
    const lines = [{ id: 'l-old', date: '2026-11-20' }, { id: 'l-new', date: '2026-12-20' }];
    const before = earlierWindow(week, 30);
    expect(pointsUpTo(points, before).map((p) => p.id)).toEqual(['base', 'old']);
    expect(linesFor(lines, before).map((l) => l.id)).toEqual(['l-old']);
    expect(itemsInWindow(points, lines, before)).toBe(2);
    expect(itemsInWindow(points, lines, week)).toBe(2);
    expect(itemsInWindow(points, lines, { start: '2026-12-17', end: '2026-12-21' })).toBe(1);
  });

  it('keeps the divider on the map', () => {
    expect(clampSwipe(-20)).toBe(5);
    expect(clampSwipe(50.4)).toBe(50);
    expect(clampSwipe(130)).toBe(95);
  });
});
