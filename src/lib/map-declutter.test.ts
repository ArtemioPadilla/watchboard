import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  boundsOf, clusterByPixels, contains, countSpot, IN_WINDOW_PRIORITY, estimateLabelWidth, frameForPoints, FRAME_MAX_OUTSIDE,
  labelBox, labelPriority, markerBox, placeLabels, worldPx, type LabelCandidate, spotsOnScreen } from './map-declutter';

describe('what a marker counts', () => {
  const win = { start: '2026-12-18', end: '2026-12-24' };
  const inWindow = (p: { date: string }) => p.date >= win.start && p.date <= win.end;
  const at = (id: string, date: string, tier = 3) => ({ id, date, tier, lat: 26.57, lon: 56.25 });
  // Hormuz with "7 days" chosen: one spot, five places of the week over thirty from before.
  const spot = [
    ...Array.from({ length: 30 }, (_, i) => at(`old-${i}`, '2026-10-01', 1)),
    ...['2026-12-23', '2026-12-23', '2026-12-22', '2026-12-20', '2026-12-19'].map((d, i) => at(`now-${i}`, d)),
  ];

  it('is what falls in the window, and the rest is listed apart', () => {
    const { counted, earlier } = countSpot(spot, inWindow);
    expect(counted.map(p => p.id)).toEqual(['now-0', 'now-1', 'now-2', 'now-3', 'now-4']);
    expect(earlier).toHaveLength(30);
  });
  it('is everything when nothing falls in the window', () => {
    expect(countSpot(spot.slice(0, 30), inWindow)).toEqual({ counted: spot.slice(0, 30), earlier: [] });
  });
  it('one marker holds the newest too, led by one of the window whatever its tier', () => {
    const [only, ...others] = clusterByPixels(spot, 5, 10, p => labelPriority(p, '2026-12-23') + (inWindow(p) ? IN_WINDOW_PRIORITY : 0));
    expect(others).toEqual([]);
    expect(only.members).toHaveLength(35);
    expect(only.id).toBe('now-0');
    expect(labelPriority({ tier: 1, date: '2026-12-23', base: true }, '2026-12-23')).toBeLessThan(IN_WINDOW_PRIORITY);
  });
});

describe('worldPx', () => {
  it('matches Leaflet’s projection at zoom 0', () => {
    expect(worldPx(0, 0, 0)).toEqual({ x: 128, y: 128 });
    const ne = worldPx(85.05112878, 180, 0);
    expect(ne.x).toBeCloseTo(256);
    expect(ne.y).toBeCloseTo(0, 3);
  });
  it('doubles with each zoom level', () => {
    const a = worldPx(31.5, 34.45, 5);
    const b = worldPx(31.5, 34.45, 6);
    expect(b.x).toBeCloseTo(a.x * 2);
    expect(b.y).toBeCloseTo(a.y * 2);
  });
});

describe('labels', () => {
  const cand = (id: string, x: number, y: number, priority: number, w = 60): LabelCandidate => ({ id, x, y, w, h: 16, priority });

  it('ranks a flagged label over any tier, tier over recency', () => {
    const newest = '2026-12-20';
    const base = labelPriority({ tier: 4, date: '2020-01-01', base: true }, newest);
    const t1old = labelPriority({ tier: 1, date: '2020-01-01' }, newest);
    const t2new = labelPriority({ tier: 2, date: '2026-12-20' }, newest);
    const t2old = labelPriority({ tier: 2, date: '2026-06-01' }, newest);
    expect(base).toBeGreaterThan(t1old);
    expect(t1old).toBeGreaterThan(t2new);
    expect(t2new).toBeGreaterThan(t2old);
  });

  it('places the higher priority and drops the one it would cover', () => {
    const out = placeLabels([cand('low', 100, 100, 1), cand('high', 110, 102, 5), cand('far', 400, 100, 0)]);
    expect([...out].sort()).toEqual(['far', 'high']);
  });

  it('keeps labels that only touch beyond the padding', () => {
    // Boxes 60 wide centred 70 apart: a 10 px gap.
    expect(placeLabels([cand('a', 0, 0, 1), cand('b', 70, 0, 1)]).size).toBe(2);
    expect(placeLabels([cand('a', 0, 0, 1), cand('b', 62, 0, 1)]).size).toBe(1);
  });

  it('always places a pinned label, even over a higher one', () => {
    const out = placeLabels([cand('top', 0, 0, 9), cand('sel', 5, 0, 1)], { always: new Set(['sel']) });
    expect([...out]).toEqual(['sel']);
  });

  it('never covers another marker, only its own', () => {
    // Label of 'a' spans x -30..30, y -24..-8 above its anchor at (0, 0).
    const own = markerBox(0, 0, 6, 'a');
    const under = markerBox(10, -15, 6, 'b');
    expect(placeLabels([cand('a', 0, 0, 1)], { obstacles: [own] }).size).toBe(1);
    expect(placeLabels([cand('a', 0, 0, 1)], { obstacles: [own, under] }).size).toBe(0);
    // A marker just clear of the box does not count.
    expect(placeLabels([cand('a', 0, 0, 1)], { obstacles: [markerBox(40, -15, 6, 'c')] }).size).toBe(1);
    // The selection is named over anything.
    expect(placeLabels([cand('a', 0, 0, 1)], { obstacles: [under], always: new Set(['a']) }).size).toBe(1);
  });

  it('puts the label above its anchor', () => {
    const b = labelBox({ id: 'x', x: 50, y: 50, w: 20, h: 10, priority: 0, offset: 8 });
    expect(b).toEqual({ x0: 40, y0: 32, x1: 60, y1: 42 });
    expect(estimateLabelWidth('Tehran')).toBeGreaterThan(estimateLabelWidth('Qom'));
  });
});

describe('clusterByPixels', () => {
  const pts = [
    { id: 'a', lat: 35.69, lon: 51.39 },
    { id: 'b', lat: 35.70, lon: 51.40 },
    { id: 'c', lat: 32.65, lon: 51.67 },
  ];
  it('groups points that share a screen spot, at the lead’s true position', () => {
    const cl = clusterByPixels(pts, 5, 12, p => (p.id === 'b' ? 1 : 0));
    expect(cl).toHaveLength(2);
    expect(cl[0]).toMatchObject({ id: 'b', lat: 35.70, lon: 51.40 });
    expect(cl[0].members.map(m => m.id)).toEqual(['b', 'a']);
  });
  it('splits them when zoomed in', () => {
    expect(clusterByPixels(pts, 15, 12)).toHaveLength(3);
  });
});

describe('frameForPoints', () => {
  const ring = (lat: number, lon: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `p${lat}-${i}`, lat: lat + (i % 5) * 0.1, lon: lon + Math.floor(i / 5) * 0.1 }));

  it('frames the main group and counts the outliers', () => {
    const pts = [...ring(31.4, 34.4, 30), { id: 'hague', lat: 52.08, lon: 4.3 }, { id: 'doha', lat: 25.29, lon: 51.53 }];
    const f = frameForPoints(pts)!;
    expect(f.outside.map(p => p.id)).toEqual(['hague', 'doha']);
    expect(contains(f.bounds, { lat: 31.6, lon: 34.6 })).toBe(true);
    expect(contains(f.bounds, { lat: 52.08, lon: 4.3 })).toBe(false);
  });

  it('frames everything when the spread is real, not a few outliers', () => {
    const pts = [...ring(10, 10, 10), ...ring(50, 100, 10)];
    expect(frameForPoints(pts)!.outside).toEqual([]);
  });

  it('never frames tighter than the minimum span, and falls back without points', () => {
    const f = frameForPoints(ring(19.4, -99.1, 6))!;
    expect(f.bounds.latMax - f.bounds.latMin).toBeGreaterThanOrEqual(0.6);
    const fb = { latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 };
    expect(frameForPoints([], fb)).toEqual({ bounds: fb, outside: [] });
    expect(frameForPoints([])).toBeUndefined();
  });

  it('on the corpus, leaves out at most the allowed share of any tracker', () => {
    const root = path.resolve(__dirname, '../../trackers');
    let checked = 0;
    for (const slug of fs.readdirSync(root)) {
      const file = path.join(root, slug, 'data', 'map-points.json');
      if (!fs.existsSync(file)) continue;
      const pts: { id: string; lat: number; lon: number }[] = JSON.parse(fs.readFileSync(file, 'utf8'));
      const f = frameForPoints(pts);
      if (!f) continue;
      checked++;
      expect(f.outside.length, slug).toBeLessThanOrEqual(pts.length * FRAME_MAX_OUTSIDE);
      const framed = pts.filter(p => !f.outside.some(o => o.id === p.id));
      const fb = boundsOf(framed)!;
      expect(contains(f.bounds, { lat: fb.latMin, lon: fb.lonMin }) && contains(f.bounds, { lat: fb.latMax, lon: fb.lonMax }), slug).toBe(true);
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe('shortLabel', () => {
  it('keeps the place and drops what follows a dash, a colon or a parenthesis', async () => {
    const { shortLabel } = await import('./map-declutter');
    expect(shortLabel('Al-Azraq (Muwaffaq Salti) AB, Jordan — 20 IRGC Missiles, 18 Intercepted (Day 194)')).toBe('Al-Azraq AB, Jordan');
    expect(shortLabel('Natanz — Strike (Day 96)')).toBe('Natanz');
    expect(shortLabel('Tehran')).toBe('Tehran');
    expect(shortLabel('Gaza: Northern Corridor')).toBe('Gaza');
  });
  it('cuts a long name at a word, with an ellipsis', async () => {
    const { shortLabel, LABEL_MAX_CHARS } = await import('./map-declutter');
    const s = shortLabel('Houthi Strikes Confirmed on Abha, Taif & Khamis Mushait');
    expect(s.length).toBeLessThanOrEqual(LABEL_MAX_CHARS);
    expect(s).toBe('Houthi Strikes Confirmed…');
  });
});

describe('clipLabel', () => {
  it('keeps a colon and a dash (a headline, not a place name) and cuts only at a word', async () => {
    const { clipLabel, SELECTED_LABEL_MAX_CHARS } = await import('./map-declutter');
    expect(clipLabel('Ukraine: drones hit Kyiv', SELECTED_LABEL_MAX_CHARS)).toBe('Ukraine: drones hit Kyiv');
    const s = clipLabel('Russian strike on Chernihiv region energy facility leaves about 124,000 consumers without power', SELECTED_LABEL_MAX_CHARS);
    expect(s.length).toBeLessThanOrEqual(SELECTED_LABEL_MAX_CHARS);
    expect(s).toBe('Russian strike on Chernihiv region energy…');
  });
});

describe('clusterOnScreen', () => {
  it('groups projected items within the radius, led by the highest priority', async () => {
    const { clusterOnScreen } = await import('./map-declutter');
    const items = [
      { item: 'a', x: 100, y: 100, priority: 1 },
      { item: 'b', x: 110, y: 105, priority: 5 },
      { item: 'c', x: 300, y: 300, priority: 0 },
      { item: 'd', x: 118, y: 100, priority: 2 },
    ];
    // b leads; a (10.4 px away) and d (9.4 px) join it at 24 px, c stays alone.
    expect(clusterOnScreen(items, 24)).toEqual([['b', 'd', 'a'], ['c']]);
    // At 10 px, a is just out of b's reach and leads its own group.
    expect(clusterOnScreen(items, 10)).toEqual([['b', 'd'], ['a'], ['c']]);
  });

  it('is what clusterByPixels does on the Web Mercator plane', async () => {
    const { clusterByPixels, clusterOnScreen, worldPx } = await import('./map-declutter');
    const pts = [
      { id: 'x', lat: 31.5, lon: 34.45 },
      { id: 'y', lat: 31.51, lon: 34.46 },
      { id: 'z', lat: 33.9, lon: 35.5 },
    ];
    const byPixels = clusterByPixels(pts, 8, 10).map(c => c.members.map(m => m.id));
    const onScreen = clusterOnScreen(pts.map(p => ({ item: p.id, ...worldPx(p.lat, p.lon, 8), priority: 0 })), 10);
    expect(byPixels).toEqual(onScreen);
  });

  it('sizes a numbered marker by its count', async () => {
    const { clusterMarkerSize } = await import('./map-declutter');
    expect([clusterMarkerSize(2), clusterMarkerSize(10), clusterMarkerSize(174)]).toEqual([22, 26, 30]);
  });
});

describe('spotsOnScreen (the globe)', () => {
  const at = (id: string, x: number, priority: number, now: boolean) => ({ item: { id, now }, x, y: 0, priority });
  it('is led by the window, counts it alone and leaves single points out', () => {
    const spots = spotsOnScreen([
      at('old-tier-1', 0, 3_000, false), at('new-a', 5, 1_000, true), at('new-b', 8, 2_000, true),
      at('older', 100, 3_000, false), at('new-c', 104, 0, true),
      at('alone', 300, 0, true),
    ], 24, i => i.now);
    expect(spots.map(s => ({ lead: s.members[0].id, n: s.counted.length, before: s.earlier.map(i => i.id) }))).toEqual([
      { lead: 'new-b', n: 2, before: ['old-tier-1'] },
      { lead: 'new-c', n: 1, before: ['older'] },
    ]);
  });
});
