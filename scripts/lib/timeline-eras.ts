/**
 * timeline-eras.ts — each event in the chapter of its years (plan 1.3, 1.5).
 *
 * `timeline.json` tells a topic's history in eras, most of them named with
 * their years ("Barbarossa & Global War (1941)"). In December 2026 296 events
 * of 71 topics were filed under an era whose years are not theirs: Yalta and
 * Auschwitz's liberation in "1944", Katyn in "1939", an amnesty of 1978 in
 * "1988–1990". A reader got the consequence before the cause.
 *
 * `strayEvents` finds them; `moveStrays` puts each in the era that has its
 * days, when one does. An event no era covers is left where it is: the fix is
 * the era's name or a new era, and both are a person's.
 *
 * Pure: `scripts/validate-tracker-data.ts` reports, `scripts/fix-event-lint.ts`
 * (nightly and act job) moves.
 */
import { dateBounds, eraBounds, inOrder, type DateBounds } from '../../src/lib/chapters';

interface Dated { id: string; year: string }
export interface Era<E extends Dated = Dated> { era: string; events: E[] }

const overlaps = (a: DateBounds, b: DateBounds) => a.from <= b.to && b.from <= a.to;
const width = (b: DateBounds) => b.to - b.from;

export interface Stray {
  /** Index of the era it is filed under, and of the one with its days (absent when none has them). */
  era: number;
  to?: number;
  id: string;
  year: string;
}

export function strayEvents(timeline: readonly Era[]): Stray[] {
  const bounds = timeline.map((e) => eraBounds(e.era));
  return timeline.flatMap((e, era) => {
    const own = bounds[era];
    if (!own) return [];
    return e.events.flatMap((ev) => {
      const at = dateBounds(ev.year);
      if (!at || overlaps(at, own)) return [];
      // One that covers the whole date; on the side of the story it falls on (what followed the
      // coup of 1973 goes to the next era, not to the government before it, "1970–1973"); the narrowest.
      const later = at.from > own.to;
      const others = bounds.flatMap((b, i) => (b && overlaps(at, b) ? [{ i, inside: b.from <= at.from && at.to <= b.to, side: later === i > era, w: width(b) }] : []))
        .sort((a, b) => Number(b.inside) - Number(a.inside) || Number(b.side) - Number(a.side) || a.w - b.w || a.i - b.i);
      return [{ era, to: others[0]?.i, id: ev.id, year: ev.year }];
    });
  });
}

/** The timeline with each stray in the era of its days, read in order there; the same object when nothing moves. */
export function moveStrays<E extends Dated>(timeline: readonly Era<E>[]): { timeline: readonly Era<E>[]; moved: Stray[] } {
  const moved = strayEvents(timeline).filter((s) => s.to !== undefined);
  if (!moved.length) return { timeline, moved };
  const gone = new Set(moved.map((s) => `${s.era}/${s.id}`));
  const next = timeline.map((e, i) => ({ ...e, events: e.events.filter((ev) => !gone.has(`${i}/${ev.id}`)) }));
  const touched = new Set<number>();
  for (const s of moved) {
    next[s.to!].events.push(timeline[s.era].events.find((ev) => ev.id === s.id)!);
    touched.add(s.to!);
  }
  for (const i of touched) next[i].events = inOrder(next[i].events);
  return { timeline: next.filter((e) => e.events.length > 0), moved };
}

/** Eras told before one that begins earlier: `[index, index of the earlier one]`. */
export function erasOutOfOrder(timeline: readonly Era[]): [number, number][] {
  const dated = timeline.flatMap((e, i) => { const b = eraBounds(e.era); return b ? [{ i, b }] : []; });
  return dated.flatMap((x, k) => (k > 0 && x.b.from < dated[k - 1].b.from && x.b.to <= dated[k - 1].b.to ? [[dated[k - 1].i, x.i] as [number, number]] : []));
}
