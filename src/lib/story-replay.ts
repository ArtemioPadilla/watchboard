/**
 * "How it unfolded" (audit F6, after Dataminr's and TimeMap's replays): the
 * map retells the window, or what is selected, one item at a time in the
 * order it happened, moving to each one. The 2D map and the tracker globe
 * share the steps and the window rule; each draws and moves its own way.
 *
 * A step is a map item (a point or a line) and its day. Items that are an
 * event of the tracker are the story, each titled by its event: their id is
 * the event's id (the map points the pipelines file for new events, and the
 * placed events of event-places.ts), or they are of the event's day and share
 * a word with its title ("Hiroshima" and "Atomic Bombing of Hiroshima": of the
 * Second World War's 143 items three carried an event's id, and the replay told
 * the war in four steps). When the story is most of the replay only it is
 * replayed; else the other items fill it, under their labels.
 */
import type { MapLine, MapPoint } from './schemas';
import type { TimeWindow } from './time-window';

/** Steps in one replay: spread over the whole window when it holds more. */
export const REPLAY_MAX_STEPS = 20;
/** Event-linked items needed, and at least half of the steps there could be, before the replay keeps only those. */
export const REPLAY_MIN_EVENTS = 3;
/** The globe's guided tour is offered from this many steps. */
export const MIN_TOUR_STEPS = 3;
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
  events: readonly { id: string; title: string; resolvedDate?: string }[];
  /** The window replayed. Ignored when `only` is given. */
  window: TimeWindow;
  /** Replay just these items (a selected pile), whatever the window. */
  only?: readonly string[];
  max?: number;
}

const wordsOf = (text: string): Set<string> =>
  new Set(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z]{4,}/g) ?? []);

/** Which event each item without an event's id draws: one of its day, by the rarest words they share. */
function eventsByDay(items: readonly { id: string; date: string; label: string }[], events: ReplayInput['events']): Map<string, string> {
  const labels = items.map((it) => ({ ...it, words: wordsOf(it.label) }));
  const uses = new Map<string, number>();
  for (const l of labels) for (const w of l.words) uses.set(w, (uses.get(w) ?? 0) + 1);
  const pairs: { item: string; event: string; score: number }[] = [];
  for (const ev of events) {
    if (!ev.resolvedDate) continue;
    const words = wordsOf(ev.title);
    for (const l of labels) {
      if (l.date !== ev.resolvedDate) continue;
      let score = 0;
      for (const w of words) if (l.words.has(w)) score += 1 / uses.get(w)!;
      if (score > 0) pairs.push({ item: l.id, event: ev.id, score });
    }
  }
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const p of pairs.sort((a, b) => b.score - a.score)) {
    if (out.has(p.item) || taken.has(p.event)) continue;
    out.set(p.item, p.event);
    taken.add(p.event);
  }
  return out;
}

/**
 * `max` steps spread over all of them: the first, the last, and one of each
 * stretch between: an event before a mere place, and the day the map says most
 * about (Normandy has six items on D-Day).
 */
function spread(steps: readonly ReplayStep[], max: number, weight: ReadonlyMap<string, number>): ReplayStep[] {
  if (steps.length <= max) return [...steps];
  if (max < 3) return steps.slice(-max);
  const middle = steps.slice(1, -1);
  const picked = Array.from({ length: max - 2 }, (_, i) => {
    const stretch = middle.slice(Math.floor((i * middle.length) / (max - 2)), Math.floor(((i + 1) * middle.length) / (max - 2)));
    const worth = (s: ReplayStep) => (s.eventId ? 1000 : 0) + (weight.get(s.day) ?? 0);
    return stretch.reduce((best, s) => (worth(s) > worth(best) ? s : best));
  });
  return [steps[0], ...picked, steps[steps.length - 1]];
}

export function replaySteps(input: ReplayInput): ReplayStep[] {
  const { points, lines, events, window: win, only, max = REPLAY_MAX_STEPS } = input;
  const titles = new Map(events.map((e) => [e.id, e.title]));
  const wanted = only ? new Set(only) : null;
  const inScope = (id: string, day: string) => (wanted ? wanted.has(id) : day >= win.start && day <= win.end);

  const linked = eventsByDay([...points.filter((p) => !p.base), ...lines].filter((x) => !titles.has(x.id)), events);
  const eventOf = (id: string) => (titles.has(id) ? id : linked.get(id));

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
    const eventId = eventOf(p.id);
    add({ kind: 'point', id: p.id, day: p.date, title: (eventId && titles.get(eventId)) ?? p.label, lat: p.lat, lon: p.lon, eventId });
  }
  for (const l of lines) {
    if (!inScope(l.id, l.date)) continue;
    const eventId = eventOf(l.id);
    add({
      kind: 'line', id: l.id, day: l.date, time: l.time, title: (eventId && titles.get(eventId)) ?? l.label,
      lat: (l.from[1] + l.to[1]) / 2, lon: (l.from[0] + l.to[0]) / 2,
      eventId,
    });
  }

  const story = all.filter((s) => s.eventId);
  const steps = story.length >= REPLAY_MIN_EVENTS && story.length * 2 >= Math.min(all.length, max) ? story : all;
  // A day's events in the order the topic tells them, then what is only on the map.
  const told = new Map(events.map((e, i) => [e.id, i]));
  const rank = (s: ReplayStep) => (s.eventId ? told.get(s.eventId)! : events.length);
  steps.sort((a, b) => a.day.localeCompare(b.day) || rank(a) - rank(b) || (a.time ?? '').localeCompare(b.time ?? '') || a.id.localeCompare(b.id));
  const weight = new Map<string, number>();
  for (const s of all) weight.set(s.day, (weight.get(s.day) ?? 0) + 1);
  return spread(steps, max, weight);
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
