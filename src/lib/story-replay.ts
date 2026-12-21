/**
 * "How it unfolded" (audit F6, after Dataminr's and TimeMap's replays): the
 * map retells the window, or what is selected, one item at a time in the
 * order it happened, moving to each one. The 2D map and the tracker globe
 * share the steps and the window rule; each draws and moves its own way.
 *
 * A step is a map item (a point or a line) and its day. Items that are an
 * event of the tracker (their id is the event's id: the map points the
 * pipelines file for new events, and the placed events of event-places.ts)
 * are the story: once there are a few of them, only they are replayed, and
 * each is titled by its event. Without them the map's own items are replayed
 * under their labels, so a tracker whose points carry no event ids still
 * has a replay.
 */
import type { MapLine, MapPoint } from './schemas';
import type { TimeWindow } from './time-window';

/** Steps in one replay: the most recent ones when the window holds more. */
export const REPLAY_MAX_STEPS = 20;
/** Event-linked items needed before the replay keeps only those. */
export const REPLAY_MIN_EVENTS = 3;
/** Time on each step while playing. */
export const REPLAY_STEP_MS = 4500;

export interface ReplayStep {
  kind: 'point' | 'line';
  id: string;
  day: string;
  /** Lines' "HH:MM", to order a day's steps. */
  time?: string;
  title: string;
  /** Where the map goes: the point, or the line's midpoint. */
  lat: number;
  lon: number;
  /** Set when the item is an event of the tracker. */
  eventId?: string;
}

export interface ReplayInput {
  points: readonly MapPoint[];
  lines: readonly MapLine[];
  /** The tracker's events (id → title), to title and prefer event items. */
  events: readonly { id: string; title: string }[];
  /** The window replayed. Ignored when `only` is given. */
  window: TimeWindow;
  /** Replay just these items (a selected pile), whatever the window. */
  only?: readonly string[];
  max?: number;
}

export function replaySteps(input: ReplayInput): ReplayStep[] {
  const { points, lines, events, window: win, only, max = REPLAY_MAX_STEPS } = input;
  const titles = new Map(events.map((e) => [e.id, e.title]));
  const wanted = only ? new Set(only) : null;
  const inScope = (id: string, day: string) => (wanted ? wanted.has(id) : day >= win.start && day <= win.end);

  const all: ReplayStep[] = [];
  const seen = new Set<string>();
  const add = (step: ReplayStep) => {
    // One step per event, whatever draws it (a point and a line may share an id).
    const key = step.eventId ?? `${step.kind}:${step.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    all.push(step);
  };
  for (const p of points) {
    if (p.base || !inScope(p.id, p.date)) continue;
    const title = titles.get(p.id);
    add({ kind: 'point', id: p.id, day: p.date, title: title ?? p.label, lat: p.lat, lon: p.lon, eventId: title ? p.id : undefined });
  }
  for (const l of lines) {
    if (!inScope(l.id, l.date)) continue;
    const title = titles.get(l.id);
    add({
      kind: 'line', id: l.id, day: l.date, time: l.time, title: title ?? l.label,
      lat: (l.from[1] + l.to[1]) / 2, lon: (l.from[0] + l.to[0]) / 2,
      eventId: title ? l.id : undefined,
    });
  }

  const story = all.filter((s) => s.eventId);
  const steps = story.length >= REPLAY_MIN_EVENTS ? story : all;
  steps.sort((a, b) => a.day.localeCompare(b.day) || (a.time ?? '').localeCompare(b.time ?? '') || a.id.localeCompare(b.id));
  return steps.length > max ? steps.slice(steps.length - max) : steps;
}

/**
 * The window while step `i` is shown: it starts where the reader's window
 * (`base`, restored at the end) or the first step does, whichever is earlier,
 * and ends on this step's day, so the map fills up as the story goes and
 * what comes after the step is not drawn yet.
 */
export function replayWindow(steps: readonly ReplayStep[], i: number, base: TimeWindow): TimeWindow {
  const step = steps[Math.max(0, Math.min(i, steps.length - 1))];
  if (!step) return base;
  const start = steps[0].day < base.start ? steps[0].day : base.start;
  return { start: start <= step.day ? start : step.day, end: step.day };
}
