import { describe, it, expect } from 'vitest';
import { selectLatestEvents, LATEST_EVENTS_LIMIT } from './latest-events';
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
