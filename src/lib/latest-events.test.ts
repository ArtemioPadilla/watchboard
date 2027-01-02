import { describe, it, expect } from 'vitest';
import { keptOf, selectLatestEvents, LATEST_EVENTS_LIMIT, withoutRepeats } from './latest-events';
import type { FlatEvent } from './timeline-utils';

function ev(id: string, resolvedDate: string): FlatEvent {
  return { id, resolvedDate, year: resolvedDate.slice(0, 4), title: id, type: 'military', active: false, detail: '', sources: [] } as unknown as FlatEvent;
}

describe('selectLatestEvents', () => {
  it('hands LatestEvents at most 20 events, newest first', () => {
    const events = Array.from({ length: 300 }, (_, i) =>
      ev(`e${i}`, new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)));
    const picked = selectLatestEvents(events);
    expect(picked).toHaveLength(LATEST_EVENTS_LIMIT);
    expect(LATEST_EVENTS_LIMIT).toBe(20);
    expect(picked[0].id).toBe('e299');
    expect(picked[19].id).toBe('e280');
  });

  it('keeps the input order within a day (the sort LatestEvents runs is stable)', () => {
    const events = [ev('a', '2026-12-01'), ev('b', '2026-12-07'), ev('c', '2026-12-07'), ev('d', '2026-12-03')];
    expect(selectLatestEvents(events).map(e => e.id)).toEqual(['b', 'c', 'd', 'a']);
  });

  it('does not mutate its input', () => {
    const events = [ev('a', '2026-12-01'), ev('b', '2026-12-07')];
    selectLatestEvents(events);
    expect(events.map(e => e.id)).toEqual(['a', 'b']);
  });
});

describe('withoutRepeats', () => {
  const titled = (id: string, day: string, title: string) => ({ ...ev(id, day), title }) as FlatEvent;
  it('keeps the last telling of a fact, and two figures as two facts', () => {
    const list = [
      titled('taiz-tl', '2026-09-14', 'Government Forces Advance in Western Taiz Amid 86,000 Displaced'),
      titled('toll-1', '2026-09-14', 'Death Toll Reaches 103 Dead in Flores'),
      titled('toll-2', '2026-09-15', 'Death Toll Reaches 111 Dead in Flores'),
      titled('taiz', '2026-09-15', 'Government Forces Advance in Western Taiz After Repelling Houthi Offensive'),
      titled('later', '2026-09-20', 'Government Forces Advance in Western Taiz Again'),
    ];
    expect(withoutRepeats(list).map((e) => e.id)).toEqual(['toll-1', 'toll-2', 'taiz', 'later']);
  });
});

it('lists the same events whatever the language their titles are read in', () => {
  const told = (id: string, title: string) => ({ ...ev(id, '2026-12-22'), title });
  const english = [told('long', 'EU disburses €9.82 billion to Ukraine under its support loan'), told('short', 'EU disburses 9.82 billion to Ukraine under loan'), told('other', 'Barvinkove shelled')];
  const spanish = [told('long', 'La UE entrega 9,820 millones'), told('short', 'Bruselas desembolsa otro tramo'), told('other', 'Bombardean Barvinkove')];
  expect(selectLatestEvents(spanish, undefined, keptOf(english)).map((e) => e.id)).toEqual(selectLatestEvents(english).map((e) => e.id));
});
