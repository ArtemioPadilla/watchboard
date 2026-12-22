/**
 * ontology/story-links.ts — for each event, the events its story comes from
 * and the ones it leads to (plan 3.1: "what came before", "what happened
 * next" on the event page).
 *
 * The same links as the arcs (arcs.ts): a typed relation, else a thread (two
 * events of one tracker within a week whose titles share words that tracker
 * rarely uses). Arcs cover the last 30 days; an event page exists for every
 * event, so here the links are walked from any of them. A shared happening is
 * not a step: "Also in" lists it. A thread says the story continued, never
 * that one step caused the next, so the page says "before" and "next".
 *
 * Pure: no I/O.
 */
import { eventKey, earlierOf, laterOf, type EventRelation } from './relations';
import { threadEdges, type ArcEvent } from './arcs';

/** Steps shown on each side of an event. */
export const STEPS_EACH_SIDE = 3;

export interface StoryStep { tracker: string; event: string; date: string; title: string }
export interface StoryLinks {
  /** The steps that lead to the event, oldest first. */
  before(tracker: string, event: string, max?: number): StoryStep[];
  /** The steps that follow it, oldest first. */
  after(tracker: string, event: string, max?: number): StoryStep[];
}

const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

export function buildStoryLinks(input: { events: ArcEvent[]; relations: EventRelation[] }): StoryLinks {
  const byKey = new Map<string, ArcEvent & { date: string }>();
  const byTracker = new Map<string, ArcEvent[]>();
  for (const e of input.events) {
    byTracker.set(e.tracker, [...(byTracker.get(e.tracker) ?? []), e]);
    if (isDay(e.date)) byKey.set(eventKey(e), e as ArcEvent & { date: string });
  }
  // One earlier step per event: a relation when there is one, else the thread.
  const previous = new Map<string, string>();
  for (const all of byTracker.values()) {
    const dated = all.filter((e): e is ArcEvent & { date: string } => isDay(e.date)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    for (const e of threadEdges(dated, all, '')) previous.set(e.b, e.a);
  }
  for (const r of input.relations) {
    const a = eventKey({ tracker: earlierOf(r).tracker, id: earlierOf(r).event });
    const b = eventKey({ tracker: laterOf(r).tracker, id: laterOf(r).event });
    if (byKey.has(a) && byKey.has(b)) previous.set(b, a);
  }
  const following = new Map<string, string[]>();
  for (const [b, a] of previous) following.set(a, [...(following.get(a) ?? []), b]);

  const order = (a: string, b: string): number => byKey.get(a)!.date.localeCompare(byKey.get(b)!.date) || a.localeCompare(b);
  const step = (k: string): StoryStep => { const e = byKey.get(k)!; return { tracker: e.tracker, event: e.id, date: e.date, title: e.title }; };

  return {
    before(tracker, event, max = STEPS_EACH_SIDE) {
      const out: string[] = [];
      const seen = new Set([eventKey({ tracker, id: event })]);
      for (let k = previous.get(eventKey({ tracker, id: event })); k && !seen.has(k) && out.length < max; k = previous.get(k)) { seen.add(k); out.push(k); }
      return out.reverse().map(step);
    },
    after(tracker, event, max = STEPS_EACH_SIDE) {
      const seen = new Set([eventKey({ tracker, id: event })]);
      const out: string[] = [];
      // Every branch, nearest days first.
      const queue = [...(following.get(eventKey({ tracker, id: event })) ?? [])];
      while (queue.length && out.length < max) {
        queue.sort(order);
        const k = queue.shift()!;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(k);
        queue.push(...(following.get(k) ?? []));
      }
      return out.map(step);
    },
  };
}
