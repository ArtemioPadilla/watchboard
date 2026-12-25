import { describe, expect, it } from 'vitest';
import { ago, calendarDays, overdueHours } from './ago';

/** A moment on the reader's own clock. */
const at = (day: number, h: number, m = 0): number => new Date(2026, 11, day, h, m).getTime();

describe('ago', () => {
  it('counts days of the calendar, not hours', () => {
    // Updated on Wednesday 23 at 16:40, read on Friday 25 at 9:56: 41 hours, the day before yesterday.
    expect(ago(at(23, 16, 40), at(25, 9, 56))).toEqual({ unit: 'days', n: 2 });
    expect(ago(at(23, 9), at(24, 23))).toEqual({ unit: 'yesterday' });
    expect(ago(at(23, 9), at(24, 9, 1))).toEqual({ unit: 'yesterday' });
  });
  it('speaks of hours within the day and across one night', () => {
    expect(ago(at(24, 1), at(24, 23))).toEqual({ unit: 'hours', n: 22 });
    expect(ago(at(23, 23), at(24, 7))).toEqual({ unit: 'hours', n: 8 });
  });
  it('never says "now"', () => {
    expect(ago(at(24, 9), at(24, 9))).toEqual({ unit: 'minutes', n: 1 });
    expect(ago(at(24, 9, 5), at(24, 9))).toEqual({ unit: 'minutes', n: 1 });
  });
  it('counts midnights whatever the hour', () => {
    expect(calendarDays(at(23, 23, 59), at(24, 0, 1))).toBe(1);
    expect(calendarDays(at(24, 0, 1), at(24, 23, 59))).toBe(0);
  });
});

describe('overdueHours', () => {
  it('waits twice as long as the topic usually takes, at least three days', () => {
    expect(overdueHours()).toBe(72);
    expect(overdueHours(1)).toBe(72);
    expect(overdueHours(7)).toBe(14 * 24);
  });
});
