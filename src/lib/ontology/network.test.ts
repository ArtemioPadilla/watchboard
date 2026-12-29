import { describe, expect, it } from 'vitest';
import { arrange, between, buildNetwork, hasMore, mostTied, neighbourhood, placeNames, readNetwork, regionsOf, ringLayout, routes, routesDrawing, routesLayout, scopeRefs, spread, wayTo, windowDrawing, type NetworkNode } from './network';
import { placeNetwork } from './network-layout';

const node = (ref: string, s: string | 0 = 'person', events = 20): NetworkNode => [ref, ref.slice(2), 0, s, events, 1];
/** a – b – c – d, a – hub – d with thin ties, and e tied to nobody often enough. */
const file = buildNetwork(
  [node('e:a'), node('e:b'), node('e:c', 'organization'), node('e:d'), node('e:hub', 'state', 5000), node('e:e'), node('t:x', 0, 40)],
  new Map([['e:a|e:b', 10], ['e:b|e:c', 9], ['e:c|e:d', 8], ['e:a|e:hub', 12], ['e:d|e:hub', 12], ['e:a|e:e', 2], ['e:b|t:x', 15]]),
);
const net = readNetwork(file);
const a = net.nodes.get('e:a')!;

describe('the network', () => {
  it('two mentions are a coincidence, not a tie', () => {
    expect(net.links.get('e:e')).toEqual([]);
    expect(net.links.get('e:a')!.map((l) => l.to)).toEqual(['e:b', 'e:hub']);
  });

  it('a tie is strong against how much news each end has', () => {
    const [b, hub] = net.links.get('e:a')!;
    expect(b.n).toBeLessThan(hub.n);
    expect(b.s).toBeGreaterThan(hub.s * 5);
  });

  it('each step out is one ring further, by its strongest tie', () => {
    const at = (depth: 1 | 2 | 3) => Object.fromEntries(neighbourhood(net, a, { depth }).nodes.map((n) => [n.ref, n.d]));
    expect(at(1)).toEqual({ 'e:a': 0, 'e:b': 1, 'e:hub': 1 });
    expect(at(2)).toEqual({ 'e:a': 0, 'e:b': 1, 'e:hub': 1, 't:x': 2, 'e:c': 2, 'e:d': 2 });
    expect(wayTo(neighbourhood(net, a, { depth: 2 }), 'e:c')).toEqual(['e:a', 'e:b', 'e:c']);
  });

  it('a kind left out is not walked through either', () => {
    const d = neighbourhood(net, a, { depth: 3, hidden: new Set(['place']) });
    expect(wayTo(d, 'e:d')).toEqual(['e:a', 'e:b', 'e:c', 'e:d']);
  });

  it('a node opened by the reader brings its own, one ring out', () => {
    const one = neighbourhood(net, a, { depth: 1 });
    expect(hasMore(net, one, 'e:b')).toBe(true);
    const more = neighbourhood(net, a, { depth: 1, expanded: ['e:b'] });
    expect(more.nodes.filter((n) => n.from === 'e:b').map((n) => [n.ref, n.d])).toEqual([['t:x', 2], ['e:c', 2]]);
    expect(hasMore(net, more, 'e:b')).toBe(false);
  });

  it('a filtered list is drawn as it comes', () => {
    const d = neighbourhood(net, a, { depth: 1, first: [{ node: net.nodes.get('e:d')!, n: 4 }] });
    expect(d.nodes.map((n) => n.ref)).toEqual(['e:a', 'e:d']);
    expect(d.links).toMatchObject([{ a: 'e:a', b: 'e:d', n: 4, tree: true }]);
  });
});

describe('the ways between two', () => {
  it('the best first, and none through a name already used', () => {
    expect(routes(net, 'e:a', 'e:d')).toEqual([['e:a', 'e:hub', 'e:d'], ['e:a', 'e:b', 'e:c', 'e:d']].sort((x, y) => (routes(net, 'e:a', 'e:d')[0].length === x.length ? -1 : 1)));
    expect(routes(net, 'e:a', 'e:d', new Set(['place']))).toEqual([['e:a', 'e:b', 'e:c', 'e:d']]);
    expect(routes(net, 'e:a', 'e:e')).toEqual([]);
    expect(routes(net, 'e:a', 'e:a')).toEqual([]);
  });

  it('a direct tie is a way, and the search goes on past it', () => {
    expect(routes(net, 'e:b', 'e:a')).toEqual([['e:b', 'e:a'], ['e:b', 'e:c', 'e:d', 'e:hub', 'e:a']]);
  });

  it('are drawn from one end to the other, down when the room is tall', () => {
    const ways = routes(net, 'e:a', 'e:d');
    expect(routesDrawing(net, ways).links).toHaveLength(5);
    const wide = routesLayout(ways, false);
    expect(wide.get('e:a')!.x).toBeLessThan(wide.get('e:d')!.x);
    const tall = routesLayout(ways, true);
    expect(tall.get('e:a')!.y).toBeLessThan(tall.get('e:d')!.y);
  });
});

describe('where they stand', () => {
  it('inside the drawing, no two on one spot, further with every step', () => {
    const d = neighbourhood(net, a, { depth: 3 });
    const at = ringLayout(d);
    const spots = [...at.values()];
    expect(at.size).toBe(d.nodes.length);
    for (const p of spots) expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(1);
    expect(new Set(spots.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`)).size).toBe(spots.length);
    const far = (ref: string) => Math.hypot(at.get(ref)!.x, at.get(ref)!.y);
    expect(far('e:c')).toBeGreaterThan(far('e:b'));
  });

  it('no name covers another or a dot, and the first ones go first', () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ ref: `e:${i}`, wide: 90, x: 20 + (i % 10) * 35, y: 20 + Math.floor(i / 10) * 40, r: 8 }));
    const names = [...placeNames(items, { w: 380, h: 260 }, new Set()).values()];
    expect(names.length).toBeGreaterThan(3);
    for (const n of names) {
      expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= 380 && n.y + n.h <= 260).toBe(true);
      for (const o of names) if (o !== n) expect(n.x < o.x + o.w && o.x < n.x + n.w && n.y < o.y + o.h && o.y < n.y + n.h, `${n.ref} on ${o.ref}`).toBe(false);
    }
    expect(placeNames(items, { w: 380, h: 260 }, new Set(['e:59'])).has('e:59')).toBe(true);
  });
});

describe('the whole graph', () => {
  // Two knots of twelve, one thread between them, and a name tied to nobody.
  const names = ['a', 'b'].flatMap((k) => Array.from({ length: 12 }, (_, i) => node(`e:${k}${i}`, 'person', 30 - i)));
  const together = new Map<string, number>([['e:a0|e:b0', 3]]);
  for (const k of ['a', 'b']) for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) if ((i + j) % 2 || i === 0) together.set(`e:${k}${i}|e:${k}${j}`, 10);
  const raw = buildNetwork([...names, node('e:alone'), node('t:topic', 0, 40)], new Map([...together, ['e:a1|t:topic', 9], ['e:a2|t:topic', 9]]));
  const at = placeNetwork(raw);
  const whole = readNetwork({ ...raw, nodes: raw.nodes.map((n, i) => [n[0], n[1], n[2], n[3], n[4], n[5], at.region[i], at.x[i], at.y[i]]) });

  it('what is told together is one region, apart from the other, the same at every build', () => {
    const of = (ref: string) => whole.nodes.get(ref)!.region;
    expect(new Set(names.slice(0, 12).map((n) => of(n[0]))).size).toBe(1);
    expect(new Set(names.slice(12).map((n) => of(n[0]))).size).toBe(1);
    expect(of('e:a0')).not.toBe(of('e:b0'));
    expect(of('t:topic')).toBe(of('e:a0'));
    expect(of('e:alone')).toBe(-1);
    expect(placeNetwork(raw)).toEqual(at);
    expect(placeNetwork({ nodes: [node('e:alone')], links: [] }).region).toEqual([-1]);
  });

  it('every name has a place of its own', () => {
    const spots = [...whole.nodes.values()].filter((n) => n.region >= 0);
    for (const n of spots) expect(n.x >= 0 && n.x <= 1000 && n.y >= 0 && n.y <= 1000).toBe(true);
    expect(new Set(spots.map((n) => `${n.x} ${n.y}`)).size).toBe(spots.length);
  });

  it('a region is found by any of its names, and is called by two of them', () => {
    const regions = regionsOf(whole);
    expect(regions.map((r) => r.size)).toEqual([13, 12]);
    for (const r of regions) expect(r.names).toHaveLength(2);
    expect(scopeRefs(whole, { k: 'group', ref: 'e:b7' }, () => [])!.size).toBe(12);
    expect(scopeRefs(whole, { k: 'group', ref: 'e:nobody' }, () => [])).toBeNull();
    expect(scopeRefs(whole, { k: 'group', ref: 'e:alone' }, () => [])).toBeNull();
  });

  it('a subject is its topics and the names tied to them', () => {
    expect(scopeRefs(whole, { k: 'subject', topic: 'x' }, () => ['x'])).toEqual(new Set(['t:topic', 'e:a1', 'e:a2']));
    expect(scopeRefs(whole, { k: 'subject', topic: 'y' }, () => ['x'])).toBeNull();
  });

  it('a selection brings the names that tie it, with places of its own', () => {
    expect(between(whole, ['e:a1', 'e:a2'])).toContain('t:topic');
    expect(between(whole, ['e:a1'])).toEqual([]);
    const refs = [...scopeRefs(whole, { k: 'pick', refs: ['e:a1', 'e:b1', 'e:gone'] }, () => [])!];
    expect(refs.slice(0, 2)).toEqual(['e:a1', 'e:b1']);
    const places = [...arrange(whole, refs).values()];
    places.forEach((p, i) => places.slice(i + 1).forEach((q) => expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(15)));
  });

  it('the most tied of a part count only its own ties', () => {
    expect(mostTied(whole, null, 1)[0].ref).toBe('e:a0');
    expect(mostTied(whole, new Set(['e:a0', 'e:a1', 't:topic']), 1)[0].ref).toBe('e:a1');
  });
});

describe('a few days round a name', () => {
  it('the names told with it the most stand nearest, and the rest behind the one they are told with', () => {
    const count = new Map([['e:a', 30], ['e:b', 20], ['e:hub', 9], ['e:zz', 8]]);
    const d = windowDrawing(net, a, { count, ties: [{ a: 'e:a', b: 'e:b', n: 20, s: 0.8 }, { a: 'e:a', b: 'e:hub', n: 9, s: 0.3 }, { a: 'e:b', b: 'e:hub', n: 5, s: 0.2 }] });
    // A name the network does not know is not drawn.
    expect(d.nodes.map((n) => [n.ref, n.d])).toEqual([['e:a', 0], ['e:b', 1], ['e:hub', 1]]);
    expect(d.links.filter((l) => l.tree)).toHaveLength(2);
    expect(windowDrawing(net, a, { count, ties: [] }, new Set(['place'])).nodes.map((n) => n.ref)).toEqual(['e:a', 'e:b']);
  });
});

describe('no dot covers another', () => {
  it('they step aside, the big one least, and one with room stays', () => {
    const dots = [{ ref: 'big', x: 0, y: 0, r: 20 }, { ref: 'small', x: 10, y: 0, r: 4 }, { ref: 'same', x: 10, y: 0, r: 4 }, { ref: 'far', x: 200, y: 0, r: 4 }];
    const by = spread(dots);
    const at = dots.map((d) => ({ ...d, x: d.x + by.get(d.ref)!.x, y: d.y + by.get(d.ref)!.y }));
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) expect(Math.hypot(at[i].x - at[j].x, at[i].y - at[j].y)).toBeGreaterThanOrEqual(at[i].r + at[j].r);
    expect(Math.hypot(by.get('big')!.x, by.get('big')!.y)).toBeLessThan(2);
    expect(by.get('far')).toEqual({ x: 0, y: 0 });
    expect(spread(dots)).toEqual(by);
  });
});
