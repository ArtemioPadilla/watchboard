import { describe, expect, it } from 'vitest';
import type { MapLine, MapPoint } from './schemas';
import type { FlatEvent } from './timeline-utils';
import {
  clearOfCard,
  eventHrefFor,
  holderUndated,
  isolate,
  reconcileSelection,
  selectedPointIds,
  selectionAnchor,
  selectionDate,
  selectionForClick,
  selectionFromParam,
  selectionToParam,
  sourcesOf,
  stackAt,
  stackKey,
  withSelection,
} from './map-selection';
import { ViewStateSchema, decodeViewState, encodeViewState } from './view-state';

describe('withSelection', () => {
  const pts = [{ id: 'a', cat: 'on' }, { id: 'b', cat: 'off' }, { id: 'c', cat: 'off' }] as unknown as MapPoint[];
  const lns = [{ id: 'l', cat: 'off' }] as unknown as MapLine[];
  const isOn = (cat: string) => cat === 'on';
  it('draws the categories that are on, and the selection whatever its category', () => {
    expect(withSelection(null, pts, lns, isOn).points.map((p) => p.id)).toEqual(['a']);
    expect(withSelection({ kind: 'point', id: 'b' }, pts, lns, isOn).points.map((p) => p.id)).toEqual(['a', 'b']);
    expect(withSelection({ kind: 'line', id: 'l' }, pts, lns, isOn).lines.map((l) => l.id)).toEqual(['l']);
  });
});

describe('what the card says of its sources', () => {
  it('names two at most that can be opened, the best tier first', () => {
    const src = (name: string, tier: number, url?: string) => ({ name, tier, url });
    const evs = [{ id: 'e', sources: [src('X', 4, 'https://x.com/1'), src('AP', 2, 'https://ap.org/1'), src('AP', 2, 'https://ap.org/2'), src('UN', 1, 'https://un.org/1'), src('no link', 1)] }] as unknown as FlatEvent[];
    expect(sourcesOf('e', evs)).toEqual([{ name: 'UN', url: 'https://un.org/1' }, { name: 'AP', url: 'https://ap.org/1' }]);
    expect(sourcesOf('none', evs)).toEqual([]);
  });
  it('says when a mark of who holds a place has no dated source, where others of its kind have one', () => {
    const p = (id: string, cat: string, dated = false) => ({ id, cat, ...(dated ? { asOf: { date: '2026-12-01', name: 'x', url: 'https://x.org', tier: 1 } } : {}) }) as unknown as MapPoint;
    const pts = [p('a', 'rsf-control', true), p('b', 'rsf-control', true), p('c', 'rsf-control'), p('d', 'strike')];
    expect(pts.map((x) => holderUndated(x, pts))).toEqual([false, false, true, false]);
  });
});

describe('clearOfCard', () => {
  it('leaves a place the card does not cover where it is', () => {
    expect(clearOfCard({ x: 700, y: 200 }, { left: 12, right: 332, top: 150, bottom: 400 }, 1100)).toBeNull();
  });
  it('moves it to the room beside a narrow card', () => {
    const by = clearOfCard({ x: 200, y: 300 }, { left: 12, right: 332, top: 150, bottom: 400 }, 1100)!;
    expect(200 - by[0]).toBe(716);
    expect(by[1]).toBe(0);
  });
  it('moves it above a card as wide as the phone', () => {
    const by = clearOfCard({ x: 200, y: 300 }, { left: 8, right: 382, top: 220, bottom: 550 }, 390)!;
    expect([200 - by[0], 300 - by[1]]).toEqual([200, 110]);
  });
});

const pt = (id: string, lat: number, lon: number, date = '2026-12-01', label = id): MapPoint =>
  ({ id, lat, lon, date, label, cat: 'strike', sub: '', tier: 2 }) as MapPoint;
const line = (id: string, from: [number, number], to: [number, number], date = '2026-12-02'): MapLine =>
  ({ id, from, to, date, label: id, cat: 'strike' }) as MapLine;

// Two points on one spot (≈ 300 m apart), one elsewhere.
const A = pt('a', 31.501, 34.461, '2026-11-30');
const B = pt('b', 31.503, 34.459, '2026-12-03');
const C = pt('c', 32.1, 35.2);
const POINTS = [A, B, C];
const L1 = line('l1', [34.46, 31.5], [35.2, 32.1]);
const LINES = [L1];

describe('stacks', () => {
  it('rounds to two decimals (about 1 km)', () => {
    expect(stackKey(31.501, 34.461)).toBe(stackKey(31.503, 34.459));
    expect(stackKey(31.5, 34.46)).not.toBe(stackKey(31.52, 34.46));
  });

  it('lists a pile newest first, the clicked point included', () => {
    expect(stackAt(POINTS, A).map(p => p.id)).toEqual(['b', 'a']);
  });

  it('a click on a pile selects the pile, on a lone point the point', () => {
    expect(selectionForClick(POINTS, A)).toEqual({ kind: 'stack', ids: ['b', 'a'] });
    expect(selectionForClick(POINTS, C)).toEqual({ kind: 'point', id: 'c' });
  });
});

describe('URL form', () => {
  it('round-trips points and lines; a pile is not shared', () => {
    expect(selectionToParam({ kind: 'point', id: 'c' })).toBe('p.c');
    expect(selectionToParam({ kind: 'line', id: 'l1' })).toBe('l.l1');
    expect(selectionToParam({ kind: 'stack', ids: ['a', 'b'] })).toBeUndefined();
    expect(selectionToParam(null)).toBeUndefined();
    expect(selectionFromParam('p.c', POINTS, LINES)).toEqual({ kind: 'point', id: 'c' });
    expect(selectionFromParam('l.l1', POINTS, LINES)).toEqual({ kind: 'line', id: 'l1' });
  });

  it('an id that no longer exists, or a malformed value, selects nothing', () => {
    expect(selectionFromParam('p.gone', POINTS, LINES)).toBeNull();
    expect(selectionFromParam('l.c', POINTS, LINES)).toBeNull();
    expect(selectionFromParam('x.c', POINTS, LINES)).toBeNull();
    expect(selectionFromParam('pc', POINTS, LINES)).toBeNull();
    expect(selectionFromParam(undefined, POINTS, LINES)).toBeNull();
  });

  it('survives the view-state encoder, accented ids included', () => {
    const qs = encodeViewState({ sel: 'p.compiègne-armistice', date: '1918-11-11' });
    expect(decodeViewState(qs).sel).toBe('p.compiègne-armistice');
    expect(ViewStateSchema.shape.sel.safeParse('p.<script>').success).toBe(false);
  });
});

describe('reconcileSelection', () => {
  it('keeps a selection that is still visible (same object, no re-render)', () => {
    const sel = { kind: 'point', id: 'c' } as const;
    expect(reconcileSelection(sel, POINTS, LINES)).toBe(sel);
  });

  it('drops what left the visible set and shrinks a pile', () => {
    expect(reconcileSelection({ kind: 'point', id: 'c' }, [A, B], LINES)).toBeNull();
    expect(reconcileSelection({ kind: 'line', id: 'l1' }, POINTS, [])).toBeNull();
    expect(reconcileSelection({ kind: 'stack', ids: ['b', 'a'] }, [A, C], LINES)).toEqual({ kind: 'point', id: 'a' });
    expect(reconcileSelection({ kind: 'stack', ids: ['b', 'a'] }, [C], LINES)).toBeNull();
  });
});

describe('isolate ("only this")', () => {
  it('a point or a pile alone, without lines', () => {
    expect(isolate({ kind: 'point', id: 'c' }, POINTS, LINES)).toEqual({ points: [C], lines: [] });
    expect(isolate({ kind: 'stack', ids: ['a', 'b'] }, POINTS, LINES).points.map(p => p.id)).toEqual(['a', 'b']);
  });

  it('a line keeps the points at its two ends', () => {
    const out = isolate({ kind: 'line', id: 'l1' }, POINTS, LINES);
    expect(out.lines).toEqual([L1]);
    expect(out.points.map(p => p.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('nothing selected shows everything', () => {
    expect(isolate(null, POINTS, LINES)).toEqual({ points: POINTS, lines: LINES });
  });
});

describe('anchor, date and ids', () => {
  it('anchors a point on itself and a line on its midpoint', () => {
    expect(selectionAnchor({ kind: 'point', id: 'c' }, POINTS, LINES)).toEqual({ lat: 32.1, lon: 35.2 });
    expect(selectionAnchor({ kind: 'line', id: 'l1' }, POINTS, LINES)).toEqual({ lat: (31.5 + 32.1) / 2, lon: (34.46 + 35.2) / 2 });
    expect(selectionAnchor({ kind: 'stack', ids: ['b', 'a'] }, POINTS, LINES)).toEqual({ lat: B.lat, lon: B.lon });
  });

  it('dates a pile by its newest point', () => {
    expect(selectionDate({ kind: 'stack', ids: ['b', 'a'] }, POINTS, LINES)).toBe('2026-12-03');
    expect(selectionDate({ kind: 'line', id: 'l1' }, POINTS, LINES)).toBe('2026-12-02');
    expect(selectionDate(null, POINTS, LINES)).toBeNull();
  });

  it('a line selects no point', () => {
    expect(selectedPointIds({ kind: 'line', id: 'l1' }).size).toBe(0);
    expect([...selectedPointIds({ kind: 'stack', ids: ['a', 'b'] })]).toEqual(['a', 'b']);
  });
});

describe('eventHrefFor', () => {
  const events = [{ id: 'c', resolvedDate: '2026-12-01' }] as FlatEvent[];
  it('links the event page only when an event has the same id', () => {
    expect(eventHrefFor('c', events, 'gaza-war')).toMatch(/^\/gaza-war\/events\/.+\/$/);
    expect(eventHrefFor('a', events, 'gaza-war')).toBeUndefined();
    expect(eventHrefFor('c', events, undefined)).toBeUndefined();
    // Marked in the Spanish payload only (tracker-data-payload.ts).
    expect(eventHrefFor('c', [{ ...events[0], esPage: true }], 'gaza-war', '/wb/')).toBe('/wb/es/gaza-war/events/2026-12-01-c/');
  });
});
