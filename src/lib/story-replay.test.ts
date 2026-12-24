import { describe, expect, it } from 'vitest';
import { REPLAY_MAX_STEPS, replaySteps, replayWindow } from './story-replay';
import type { MapLine, MapPoint } from './schemas';

const pt = (id: string, date: string, extra: Partial<MapPoint> = {}): MapPoint =>
  ({ id, date, lat: 10, lon: 20, cat: 'strike', label: `Point ${id}`, tier: 2, ...extra }) as MapPoint;
const ln = (id: string, date: string, time?: string): MapLine =>
  ({ id, date, time, cat: 'strike', label: `Line ${id}`, from: [30, 40], to: [32, 44] }) as MapLine;
const win = { start: '2026-12-01', end: '2026-12-10' };

describe('replaySteps', () => {
  it('replays the window in the order it happened (a day’s lines by their hour, after its untimed points), bases never', () => {
    const steps = replaySteps({
      points: [pt('b', '2026-12-05'), pt('a', '2026-12-02'), pt('base', '2026-12-03', { base: true }), pt('out', '2026-12-12')],
      lines: [ln('l2', '2026-12-05', '18:00'), ln('l1', '2026-12-05', '06:30')],
      events: [],
      window: win,
    });
    expect(steps.map((s) => s.id)).toEqual(['a', 'b', 'l1', 'l2']);
    // A line is shown at its midpoint.
    expect(steps[2]).toMatchObject({ kind: 'line', lat: 42, lon: 31, title: 'Line l1' });
  });

  it('keeps only the items that are events once there are a few, titled by the event', () => {
    const steps = replaySteps({
      points: [pt('e1', '2026-12-02'), pt('x', '2026-12-03'), pt('e2', '2026-12-04'), pt('e3', '2026-12-06')],
      lines: [ln('e2', '2026-12-04')],
      events: [{ id: 'e1', title: 'First' }, { id: 'e2', title: 'Second' }, { id: 'e3', title: 'Third' }],
      window: win,
    });
    expect(steps.map((s) => [s.id, s.title, s.eventId])).toEqual([
      ['e1', 'First', 'e1'], ['e2', 'Second', 'e2'], ['e3', 'Third', 'e3'],
    ]);
  });

  it('falls back to every item when too few are events', () => {
    const steps = replaySteps({
      points: [pt('e1', '2026-12-02'), pt('x', '2026-12-03')],
      lines: [],
      events: [{ id: 'e1', title: 'First' }],
      window: win,
    });
    expect(steps.map((s) => s.title)).toEqual(['First', 'Point x']);
  });

  it('replays a selected pile whatever the window', () => {
    const steps = replaySteps({
      points: [pt('a', '2026-11-20'), pt('b', '2026-12-02'), pt('c', '2026-12-03')],
      lines: [],
      events: [],
      window: win,
      only: ['c', 'a'],
    });
    expect(steps.map((s) => s.id)).toEqual(['a', 'c']);
  });

  it('goes from the first to the last when there are too many, by the days the map says most about', () => {
    const points = Array.from({ length: 60 }, (_, i) => pt(`p${String(i).padStart(2, '0')}`, `2026-${String(i / 5 + 1 | 0).padStart(2, '0')}-${String(i % 5 + 10)}`));
    points.push(pt('x1', '2026-06-13'), pt('x2', '2026-06-13'), pt('x3', '2026-06-13'));
    const steps = replaySteps({ points, lines: [], events: [], window: { start: '2026-01-01', end: '2026-12-31' } });
    expect(steps).toHaveLength(REPLAY_MAX_STEPS);
    expect([steps[0].id, steps[REPLAY_MAX_STEPS - 1].id]).toEqual(['p00', 'p59']);
    expect(steps.some((s) => s.day === '2026-06-13')).toBe(true);
  });

  it('knows the event of an item by its day and a word they share, and tells a day in the topic\'s order', () => {
    const steps = replaySteps({
      points: [pt('la-moneda', '2026-12-05', { label: 'La Moneda Palace' }), pt('naval-base', '2026-12-05', { label: 'Valparaíso Naval Base' }), pt('elsewhere', '2026-12-06', { label: 'La Moneda Palace' })],
      lines: [],
      events: [{ id: 'dawn', title: 'Navy Seizes Valparaiso', resolvedDate: '2026-12-05' }, { id: 'jets', title: 'Jets Bomb La Moneda', resolvedDate: '2026-12-05' }],
      window: win,
    });
    expect(steps.map((s) => [s.id, s.title])).toEqual([['naval-base', 'Navy Seizes Valparaiso'], ['la-moneda', 'Jets Bomb La Moneda'], ['elsewhere', 'La Moneda Palace']]);
  });
});

describe('replayWindow', () => {
  const steps = replaySteps({
    points: [pt('a', '2026-12-03'), pt('b', '2026-12-06'), pt('c', '2026-12-09')],
    lines: [], events: [], window: win,
  });

  it('starts with the reader’s window and ends on the step', () => {
    expect(replayWindow(steps, 0, win)).toEqual({ start: '2026-12-01', end: '2026-12-03' });
    expect(replayWindow(steps, 2, win)).toEqual({ start: '2026-12-01', end: '2026-12-09' });
  });

  it('reaches back to a pile’s first item before the window', () => {
    const pile = replaySteps({ points: [pt('a', '2026-11-20'), pt('b', '2026-12-04')], lines: [], events: [], window: win, only: ['a', 'b'] });
    expect(replayWindow(pile, 0, win)).toEqual({ start: '2026-11-20', end: '2026-11-20' });
    expect(replayWindow(pile, 1, win)).toEqual({ start: '2026-11-20', end: '2026-12-04' });
  });

  it('gives the reader’s window back when there is nothing to replay', () => {
    expect(replayWindow([], 0, win)).toBe(win);
  });
});
