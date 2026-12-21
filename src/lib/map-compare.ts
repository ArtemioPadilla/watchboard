/**
 * Compare two dates on the 2D map (audit F6, after NASA Worldview's swipe):
 * the map as it is in the reader's window on the right, and on the left the
 * same window some days earlier, split by a divider the reader drags.
 *
 * The earlier window is the reader's moved back by `days`, so both halves
 * span the same number of days and moving the time moves both. The offsets
 * offered start at a month (the plan's "the same map 30 days ago and
 * today"); a longer window compares with an offset at least as long, so the
 * two halves are not mostly the same days.
 */
import { addDays, daysBetween, lineTimeFactor, type TimeWindow } from './time-window';

export const COMPARE_OFFSETS = [7, 30, 90, 365] as const;
export type CompareOffset = (typeof COMPARE_OFFSETS)[number];

/** Where the divider starts, in percent of the map's width. */
export const COMPARE_START_PCT = 50;
/** One arrow-key step of the divider. */
export const COMPARE_KEY_STEP_PCT = 5;

/** Days a window spans, both ends counted. */
export function windowDays(win: TimeWindow): number {
  return daysBetween(win.start, win.end) + 1;
}

/** The default offset: a month, or the first one at least as long as the window. */
export function defaultCompareDays(win: TimeWindow): CompareOffset {
  const need = Math.max(30, windowDays(win));
  return COMPARE_OFFSETS.find((o) => o >= need) ?? 365;
}

/** The window moved back by `days`. */
export function earlierWindow(win: TimeWindow, days: number): TimeWindow {
  return { start: addDays(win.start, -days), end: addDays(win.end, -days) };
}

/** Points that are drawn by a window: bases always, the rest up to its end. */
export function pointsUpTo<T extends { date: string; base?: boolean }>(points: readonly T[], win: TimeWindow): T[] {
  return points.filter((p) => p.base || p.date <= win.end);
}

/** Lines a window draws: its own and the faint ones just before it. */
export function linesFor<T extends { date: string }>(lines: readonly T[], win: TimeWindow): T[] {
  return lines.filter((l) => lineTimeFactor(l.date, win) > 0);
}

/** How many dated items fall inside a window: what each half adds. */
export function itemsInWindow(points: readonly { date: string; base?: boolean }[], lines: readonly { date: string }[], win: TimeWindow): number {
  const inside = (d: string) => d >= win.start && d <= win.end;
  return points.filter((p) => !p.base && inside(p.date)).length + lines.filter((l) => inside(l.date)).length;
}

/** The divider kept on the map, a little in from either edge. */
export function clampSwipe(pct: number): number {
  return Math.min(95, Math.max(5, Math.round(pct)));
}
