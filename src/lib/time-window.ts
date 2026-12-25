/**
 * time-window.ts — one model of time for the 2D map and the 3D globe
 * (audit F4).
 *
 * Both used to keep a single "current date" and meant different things by
 * it: the 2D map's range stopped at the newest map item while the globe's
 * reached today; "ALL" was a zoom level in one bar and a "keep old lines"
 * toggle in the other; "LIVE" jumped to the newest point in 2D and started
 * a wall clock in 3D, historical trackers included.
 *
 * Now a view shows a window [start, end] of whole UTC days inside the
 * tracker's range:
 *  - an item dated after `end` has not happened yet and is not drawn;
 *  - an item inside the window is drawn in full (fading with age, F4b);
 *  - an item before `start` is dimmed, not removed (Palantir's time filter),
 *    so the shape of what came before stays on the map.
 *
 * Pure: dates are ISO days, "today" is passed in.
 */

export interface DateRange {
  min: string;
  max: string;
}

export interface TimeWindow {
  start: string;
  end: string;
}

export type WindowPreset = '7d' | '30d' | 'all';

/** Presets offered under the bar, shortest first. */
export const WINDOW_PRESETS: readonly { id: WindowPreset; days: number }[] = [
  { id: '7d', days: 7 },
  { id: '30d', days: 30 },
  { id: 'all', days: Infinity },
];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function isIsoDay(s: unknown): s is string {
  if (typeof s !== 'string' || !ISO_DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** `day` moved by `n` whole UTC days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (negative when b is earlier). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/**
 * A point dated before the year 1000 is a place, not a moment: the format has
 * no years before our era, so the pyramids say 0001-01-01 and Persepolis (518
 * BCE) 0518-01-01. It stays drawn whatever the window, never makes the time
 * bar start at "1 Jan 1", and its card gives no date.
 */
export const isAncient = (day: string): boolean => day < '1000-01-01';

const minDay = (a: string, b: string) => (a < b ? a : b);
const maxDay = (a: string, b: string) => (a > b ? a : b);

export interface RangeInput {
  /** Every dated item the view can show: points, lines, events. */
  dates: Iterable<string | undefined>;
  /** Today, UTC. Nothing after it counts (a mis-dated item must not push the range into the future). */
  today: string;
  /** The tracker is followed day by day (`temporal: live` and not ended). */
  live: boolean;
  /** `tracker.json` endDate, if any. */
  endDate?: string;
}

/**
 * The range the timeline covers, the same in 2D and 3D: from the oldest
 * item to today on a live tracker, to the later of its end date and its
 * newest item on any other.
 */
export function timelineRange({ dates, today, live, endDate }: RangeInput): DateRange {
  let min: string | undefined;
  let newest: string | undefined;
  for (const raw of dates) {
    const d = raw?.slice(0, 10);
    if (!d || !isIsoDay(d) || d > today || isAncient(d)) continue;
    if (!min || d < min) min = d;
    if (!newest || d > newest) newest = d;
  }
  let max: string;
  if (live) max = today;
  else {
    const end = endDate && isIsoDay(endDate) && endDate <= today ? endDate : undefined;
    max = end && newest ? maxDay(end, newest) : end ?? newest ?? today;
  }
  return { min: min ? minDay(min, max) : max, max };
}

/**
 * A finished story's time bar in two parts. Historical trackers keep filing
 * what came after (anniversaries, trials, DNA identifications): on
 * 2026-12-21 world-war-1 had 20 of its 156 dated items after 1918 and
 * september-11 26 of 43 after 2001, so one range from the first item to the
 * newest drew the war as a sliver at the left of 112 years of bars. When
 * that epilogue lasts more than AFTER_SPAN_MIN_DAYS and more than
 * AFTER_SPAN_MIN_SHARE of the period, the bar shows the period (start to
 * `endDate`) and offers "Afterwards" as a span of its own; otherwise one
 * range, as before.
 */
export type SpanId = 'period' | 'after';
export interface TimelineSpans { period: DateRange; after?: DateRange }
export const AFTER_SPAN_MIN_DAYS = 365;
export const AFTER_SPAN_MIN_SHARE = 0.5;

export function timelineSpans(input: RangeInput): TimelineSpans {
  const dates = [...input.dates];
  const whole = timelineRange({ ...input, dates });
  const { endDate, live, today } = input;
  if (live || !endDate || !isIsoDay(endDate) || endDate > today) return { period: whole };
  let anyBefore = false;
  let firstAfter: string | undefined;
  let newestAfter: string | undefined;
  for (const raw of dates) {
    const d = raw?.slice(0, 10);
    if (!d || !isIsoDay(d) || d > today) continue;
    if (d <= endDate) anyBefore = true;
    else {
      if (!firstAfter || d < firstAfter) firstAfter = d;
      if (!newestAfter || d > newestAfter) newestAfter = d;
    }
  }
  if (!anyBefore || !firstAfter || !newestAfter) return { period: whole };
  const tail = daysBetween(endDate, newestAfter);
  if (tail <= AFTER_SPAN_MIN_DAYS || tail <= daysBetween(whole.min, endDate) * AFTER_SPAN_MIN_SHARE) return { period: whole };
  return { period: { min: whole.min, max: endDate }, after: { min: firstAfter, max: newestAfter } };
}

/** The span a day belongs to. */
export function spanOf(spans: TimelineSpans, day: string): SpanId {
  return spans.after && day.slice(0, 10) > spans.period.max ? 'after' : 'period';
}

/** A span's range (the period when there is no "after"). */
export function spanRange(spans: TimelineSpans, id: SpanId): DateRange {
  return id === 'after' && spans.after ? spans.after : spans.period;
}

/** The range holding `day`. */
export function rangeForDay(spans: TimelineSpans, day: string): DateRange {
  return spanRange(spans, spanOf(spans, day));
}

/** Is `day` anywhere on the bar (either span)? */
export function inSpans(spans: TimelineSpans, day: string): boolean {
  const d = day.slice(0, 10);
  return d >= spans.period.min && d <= (spans.after ?? spans.period).max;
}

/** Two dated items further apart than this break a story's continuous record. */
export const RECORD_GAP_DAYS = 60;
/** The bar starts at the continuous record only when it holds this share of the items… */
export const RECORD_MIN_SHARE = 0.4;
/** …and is at most this share of the whole range. */
export const RECORD_MAX_SPAN = 0.5;

/**
 * Where the bar starts while the reader looks at recent days. A topic filed
 * day by day since July with an item from 2015 drew eleven years of nothing
 * and its last week in two pixels (yemen-conflict: 4,477 days, five a pixel).
 * The bar then runs from where the items follow one another; the whole range
 * is one press away, on "All".
 */
export function recordRange(range: DateRange, dates: Iterable<string | undefined>): DateRange {
  const days = [...dates].filter((d): d is string => !!d && d >= range.min && d <= range.max).sort();
  if (days.length === 0) return range;
  let i = days.length - 1;
  while (i > 0 && daysBetween(days[i - 1], days[i]) <= RECORD_GAP_DAYS) i--;
  if ((days.length - i) / days.length < RECORD_MIN_SHARE) return range;
  if (daysBetween(days[i], range.max) > daysBetween(range.min, range.max) * RECORD_MAX_SPAN) return range;
  return { min: days[i], max: range.max };
}

/** The window moved by `days`, keeping its length inside the range. */
export function shiftWindow(win: TimeWindow, days: number, range: DateRange): TimeWindow {
  const by = Math.max(daysBetween(win.start, range.min), Math.min(daysBetween(win.end, range.max), days));
  return by === 0 ? win : { start: addDays(win.start, by), end: addDays(win.end, by) };
}

/** Is the tracker followed day by day (LIVE button, wall clock)? */
export function isLiveTracker(historical: boolean, endDate: string | undefined, today: string): boolean {
  return !historical && !(endDate && isIsoDay(endDate) && endDate < today);
}

/** A window kept inside the range, start ≤ end. */
export function clampWindow(win: TimeWindow, range: DateRange): TimeWindow {
  const end = maxDay(range.min, minDay(range.max, win.end));
  const start = maxDay(range.min, minDay(end, win.start));
  return { start, end };
}

/** The preset's window ending on `end` (the range's last day by default). */
export function presetWindow(preset: WindowPreset, range: DateRange, end: string = range.max): TimeWindow {
  const days = WINDOW_PRESETS.find(p => p.id === preset)?.days ?? Infinity;
  if (!Number.isFinite(days)) return clampWindow({ start: range.min, end }, range);
  return clampWindow({ start: addDays(end, -(days - 1)), end }, range);
}

/** The preset a window is, if any (its length; "all" when it starts at the range's first day). */
export function matchPreset(win: TimeWindow, range: DateRange): WindowPreset | null {
  if (win.start <= range.min) return 'all';
  const len = daysBetween(win.start, win.end) + 1;
  return WINDOW_PRESETS.find(p => p.days === len)?.id ?? null;
}

/** Items a preset must hold for a live tracker to open on it. */
export const MIN_ACTIVE_ITEMS = 5;

/**
 * The window a view opens on. A historical tracker shows everything. A live
 * one opens at today on the shortest preset that holds MIN_ACTIVE_ITEMS
 * items, so a busy war opens on its last week and a quiet tracker
 * (mrna-revolution) is not a map of dimmed points. Events count: they are
 * what the timeline shows. When the window holds nothing the map draws, the
 * view says so and offers its latest day (`latestDrawn`).
 */
export function defaultWindow(range: DateRange, live: boolean, dates: Iterable<string | undefined>): TimeWindow {
  if (!live) return presetWindow('all', range);
  const all = [...dates].filter((d): d is string => !!d).map(d => d.slice(0, 10));
  for (const p of WINDOW_PRESETS) {
    if (!Number.isFinite(p.days)) break;
    const win = presetWindow(p.id, range);
    if (all.filter(d => d >= win.start && d <= win.end).length >= MIN_ACTIVE_ITEMS) return win;
  }
  return presetWindow('all', range);
}

export type TimeState = 'before' | 'in' | 'after';

/** Where a dated item falls against the window. */
export function timeState(date: string, win: TimeWindow): TimeState {
  const d = date.slice(0, 10);
  if (d > win.end) return 'after';
  if (d < win.start) return 'before';
  return 'in';
}

/**
 * The newest drawn day when the window holds none of the view's points or
 * lines, else null. Map data can lag the events: on 2026-12-21 the newest
 * map point of 40 live trackers was weeks older than their last week of
 * events, so the week opened on faint points only. The view says so and
 * offers to move the window there.
 */
export function latestBeforeWindow(dates: Iterable<string | undefined>, win: TimeWindow): string | null {
  let newest = '';
  for (const raw of dates) {
    if (!raw || isAncient(raw)) continue;
    const d = raw.slice(0, 10);
    const s = timeState(d, win);
    if (s === 'in') return null;
    if (s === 'before' && d > newest) newest = d;
  }
  return newest || null;
}

/** Most events an events list draws at once: "All" on a busy war is 1,000+. */
export const EVENTS_LIST_MAX = 100;

/**
 * The window's events for a list (plan F5): newest day first, a day keeping
 * its own order, at most `max`. The panels listed only the window's last
 * day, so a 7-day window showed one day of events beside a week of map.
 */
export function eventsInWindow<T extends { resolvedDate: string }>(
  events: readonly T[],
  win: TimeWindow,
  max = EVENTS_LIST_MAX,
): { days: { day: string; events: T[] }[]; total: number; shown: number } {
  const byDay = new Map<string, T[]>();
  for (const ev of events) {
    if (!ev.resolvedDate || timeState(ev.resolvedDate, win) !== 'in') continue;
    const day = ev.resolvedDate.slice(0, 10);
    const list = byDay.get(day);
    if (list) list.push(ev); else byDay.set(day, [ev]);
  }
  const days: { day: string; events: T[] }[] = [];
  let total = 0;
  let shown = 0;
  for (const day of [...byDay.keys()].sort().reverse()) {
    const list = byDay.get(day)!;
    total += list.length;
    const room = max - shown;
    if (room <= 0) continue;
    const take = list.slice(0, room);
    shown += take.length;
    days.push({ day, events: take });
  }
  return { days, total, shown };
}

/** Opacity factor of a point before the window: still there, stepped back. */
export const BEFORE_WINDOW_POINT = 0.3;
/** Opacity factor of a line before the window: a ghost of its path. */
export const BEFORE_WINDOW_LINE = 0.15;

// ── Age inside the window (plan F4b) ──

/** Days over which an item inside the window fades from full to its floor. */
export const AGE_SPAN_DAYS = 14;
/** Floor of a point's age fade: older points recede, they never vanish. */
export const AGED_POINT = 0.55;
/** Floor of a line's age fade. */
export const AGED_LINE = 0.25;

/**
 * Opacity factor of an item inside the window by its age, counted from the
 * window's last day: 1 on that day, down to `floor` after AGE_SPAN_DAYS.
 * Outside the window it is 1 (the window factors handle those).
 */
export function ageFactor(date: string, win: TimeWindow, floor: number): number {
  if (timeState(date, win) !== 'in') return 1;
  const age = daysBetween(date.slice(0, 10), win.end);
  return floor + (1 - floor) * Math.max(0, 1 - age / AGE_SPAN_DAYS);
}

/**
 * The newest items inside the window, the ones that get a ring: those of its
 * newest day, best tier first, at most `max`. Bases are places, not news.
 */
export function newestInWindow<T extends { date: string; base?: boolean; tier?: number }>(
  items: readonly T[],
  win: TimeWindow,
  max = 3,
): T[] {
  let newest = '';
  for (const it of items) {
    if (it.base || timeState(it.date, win) !== 'in') continue;
    const d = it.date.slice(0, 10);
    if (d > newest) newest = d;
  }
  if (!newest) return [];
  return items
    .filter(it => !it.base && it.date.slice(0, 10) === newest)
    .sort((a, b) => (a.tier ?? 4) - (b.tier ?? 4))
    .slice(0, max);
}

/**
 * Opacity factor of a point (0 = not drawn). A base (`base: true`) is a
 * standing place, not an event: always drawn in full. With `aging` (a live
 * tracker, or a replay), a point inside the window recedes with its age.
 */
export function pointTimeFactor(date: string, win: TimeWindow, base = false, aging = false): number {
  if (base || isAncient(date)) return 1;
  const s = timeState(date, win);
  if (s === 'in') return aging ? ageFactor(date, win, AGED_POINT) : 1;
  return s === 'after' ? 0 : BEFORE_WINDOW_POINT;
}

/** A line's ghost lasts one window length before the window, and at least this. */
export const GHOST_MIN_DAYS = 7;

/**
 * Opacity factor of a line (0 = not drawn). Only the period just before the
 * window leaves a ghost: a year of faint arcs drew 359 lines over the globe
 * and hid the week being looked at.
 */
export function lineTimeFactor(date: string, win: TimeWindow, aging = false): number {
  const s = timeState(date, win);
  if (s === 'in') return aging ? ageFactor(date, win, AGED_LINE) : 1;
  if (s === 'after') return 0;
  const span = Math.max(GHOST_MIN_DAYS, daysBetween(win.start, win.end) + 1);
  return daysBetween(date.slice(0, 10), win.start) <= span ? BEFORE_WINDOW_LINE : 0;
}

// ── URL ──

/**
 * The window a shared link names: `date` is its last day, `from` its first.
 * A link with only `date` (older links) keeps the opening preset's length.
 */
export function windowFromParams(
  params: { date?: string; from?: string },
  range: DateRange,
  fallback: TimeWindow,
): TimeWindow {
  const end = params.date && isIsoDay(params.date) && params.date >= range.min && params.date <= range.max ? params.date : undefined;
  const from = params.from && isIsoDay(params.from) ? params.from : undefined;
  if (!end && !from) return fallback;
  const e = end ?? fallback.end;
  if (from) return clampWindow({ start: from, end: e }, range);
  const len = daysBetween(fallback.start, fallback.end);
  const preset = matchPreset(fallback, range);
  return preset === 'all' ? clampWindow({ start: range.min, end: e }, range) : clampWindow({ start: addDays(e, -len), end: e }, range);
}

// ── Histogram ──

/** Bin width in days for a range of `totalDays`: at most ~150 bars. */
export function binDaysFor(totalDays: number): number {
  for (const d of [1, 7, 30, 91, 365]) if (totalDays / d <= 150) return d;
  return 365 * Math.ceil(totalDays / (365 * 150));
}

export interface HistogramBin {
  /** First day of the bin. */
  start: string;
  /** Last day of the bin (inclusive, ≤ the range's last day). */
  end: string;
  total: number;
}

/**
 * Events per bin across the range. Bins are counted from the range's last
 * day backwards, so the newest bin is always whole-width and ends today.
 */
export function eventHistogram(
  dates: Iterable<string>,
  range: DateRange,
  binDays = binDaysFor(daysBetween(range.min, range.max) + 1),
): HistogramBin[] {
  const total = daysBetween(range.min, range.max) + 1;
  const n = Math.max(1, Math.ceil(total / binDays));
  const bins: HistogramBin[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const end = addDays(range.max, -i * binDays);
    const start = maxDay(range.min, addDays(end, -(binDays - 1)));
    bins.push({ start, end, total: 0 });
  }
  for (const raw of dates) {
    const d = raw.slice(0, 10);
    if (d < range.min || d > range.max) continue;
    const bin = bins[n - 1 - Math.floor(daysBetween(d, range.max) / binDays)];
    if (bin) bin.total++;
  }
  return bins;
}

// ── Playback ──

/** Playback speeds: bars of the histogram per second. */
export const WINDOW_SPEEDS: readonly { label: string; value: number }[] = [
  { label: '1×', value: 1 },
  { label: '2×', value: 2 },
  { label: '4×', value: 4 },
];

/**
 * The window one playback step later: it moves `stepDays` forward and, once
 * its end has reached the range's last day, starts over (a loop, as in
 * kepler.gl). A window that starts on the range's first day ("all") grows
 * from that day instead of sliding, so a replay of everything builds up;
 * `grows` says so once playback runs, because a week that loops starts on
 * that day too and must go on sliding.
 */
export function stepWindow(win: TimeWindow, range: DateRange, stepDays: number, grows = win.start <= range.min): TimeWindow {
  const step = Math.max(1, Math.round(stepDays));
  if (win.end >= range.max) {
    // Start over: the first frame of the loop.
    if (grows) return { start: range.min, end: minDay(range.max, addDays(range.min, step - 1)) };
    const len = daysBetween(win.start, win.end);
    return clampWindow({ start: range.min, end: addDays(range.min, len) }, range);
  }
  const end = minDay(range.max, addDays(win.end, step));
  if (grows) return { start: range.min, end };
  const moved = daysBetween(win.end, end);
  return clampWindow({ start: addDays(win.start, moved), end }, range);
}

/**
 * The URL's time parameters (view-state.ts `from`, `date`). Nothing until
 * the reader has moved the time, so a link opens on the day it is read; and
 * no `date` while a live tracker's window ends today, for the same reason.
 */
export function timeViewParams(win: TimeWindow, touched: boolean, live: boolean, max: string): { from?: string; date?: string } {
  if (!touched) return {};
  if (live && win.end >= max) return { from: win.start };
  return { from: win.start, date: win.end };
}

/** The window moved so it ends on `day`, keeping its length (or its first day, for "all"). */
export function windowEndingOn(win: TimeWindow, day: string, range: DateRange): TimeWindow {
  if (win.start <= range.min) return clampWindow({ start: range.min, end: day }, range);
  return clampWindow({ start: addDays(day, -daysBetween(win.start, win.end)), end: day }, range);
}
