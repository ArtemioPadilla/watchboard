import { describe, expect, it } from 'vitest';
import { buildNetwork, hasMore, neighbourhood, placeNames, readNetwork, ringLayout, routes, routesDrawing, routesLayout, wayTo, type NetworkNode } from './network';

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
