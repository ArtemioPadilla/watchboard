/**
 * ontology/network.ts — the whole network of names and topics, small enough
 * for the browser (graph/explorer/network.json, ~50 KB gzipped), and what the
 * explorer does with it: what stands two or three steps from a name, how two
 * names are connected, and where each one is drawn. Until 2026-12-29 the
 * explorer drew eight direct connections and nothing past them.
 *
 * Two names are linked by the news that names both; how strongly is `strength`:
 * that count against how much news each has. By count alone every path went
 * through the United States. Pure and deterministic: no model, no random.
 */
import type { NodeKind } from './explorer';
import type { NodeRef } from './explorer-view';

/** `[ref, label, Spanish label or 0, entity kind or 0, news items, 1 when it has a page, or the slug of the topic about it]`, and where it stands in the whole graph (network-layout.ts): its region (-1: tied to nobody) and its place in [0, 1000]². */
export type NetworkNode = [ref: string, l: string, es: string | 0, s: string | 0, events: number, page: 0 | 1 | string, region?: number, x?: number, y?: number];

export interface NetworkFile {
  nodes: NetworkNode[];
  /** Flat `a, b, news in common` triples; `a` and `b` index `nodes`. */
  links: number[];
}

/** Links kept per node: the strongest, and the most frequent for the hubs whose links are all weak. */
export const LINKS_STRONGEST = 16;
export const LINKS_FREQUENT = 6;
/** Named together fewer times than this is a coincidence. */
export const MIN_TOGETHER = 3;

export const strength = (n: number, eventsA: number, eventsB: number): number => n / Math.sqrt(Math.max(1, eventsA) * Math.max(1, eventsB));

/** The file, from every node and how often each pair is tied (`a|b` → count, one direction only). */
export function buildNetwork(nodes: NetworkNode[], together: ReadonlyMap<string, number>): NetworkFile {
  const at = new Map(nodes.map((n, i) => [n[0], i]));
  const of: Array<Array<{ key: string; n: number; s: number }>> = nodes.map(() => []);
  for (const [key, n] of together) {
    if (n < MIN_TOGETHER) continue;
    const [a, b] = key.split('|').map((r) => at.get(r));
    if (a === undefined || b === undefined) continue;
    const row = { key, n, s: strength(n, nodes[a][4], nodes[b][4]) };
    of[a].push(row);
    of[b].push(row);
  }
  const keep = new Map<string, number>();
  for (const list of of) {
    list.sort((x, y) => y.s - x.s || x.key.localeCompare(y.key)).slice(0, LINKS_STRONGEST).forEach((r) => keep.set(r.key, r.n));
    list.sort((x, y) => y.n - x.n || x.key.localeCompare(y.key)).slice(0, LINKS_FREQUENT).forEach((r) => keep.set(r.key, r.n));
  }
  const links = [...keep].map(([key, n]) => [...key.split('|').map((r) => at.get(r)!), n]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return { nodes, links: links.flat() };
}

// ── In the browser ──

export const KINDS = ['person', 'group', 'place', 't'] as const;
export type Kind = (typeof KINDS)[number];
/** Its colour (graph-explorer.css). */
export const KIND_CLASS: Record<Kind, string> = { person: 'gx-person', group: 'gx-org', place: 'gx-place', t: 'gx-t' };

export interface NetNode {
  ref: string;
  k: NodeKind;
  id: string;
  l: string;
  L?: { es: string };
  s?: string;
  kind: Kind;
  events: number;
  page: boolean;
  /** The topic about it: its page is that one, and we follow it every day. */
  topic?: string;
  region: number;
  x: number;
  y: number;
}
export interface NetLink { to: string; n: number; s: number }
export interface Network { nodes: Map<string, NetNode>; links: Map<string, NetLink[]> }

export const kindOf = (k: NodeKind, s?: string): Kind => (k === 't' ? 't' : s === 'person' ? 'person' : s === 'organization' || s === 'armed_group' ? 'group' : 'place');

export function readNetwork(file: NetworkFile): Network {
  const nodes = new Map<string, NetNode>();
  for (const [ref, l, es, s, events, page, region = -1, x = 0, y = 0] of file.nodes) {
    const k = ref[0] as NodeKind;
    nodes.set(ref, { ref, k, id: ref.slice(2), l, ...(es ? { L: { es } } : {}), ...(s ? { s } : {}), kind: kindOf(k, s || undefined), events, page: !!page, ...(typeof page === 'string' ? { topic: page } : {}), region, x, y });
  }
  const links = new Map<string, NetLink[]>([...nodes.keys()].map((r) => [r, []]));
  for (let i = 0; i < file.links.length; i += 3) {
    const [a, b] = [file.nodes[file.links[i]], file.nodes[file.links[i + 1]]];
    const n = file.links[i + 2];
    const s = strength(n, a[4], b[4]);
    links.get(a[0])!.push({ to: b[0], n, s });
    links.get(b[0])!.push({ to: a[0], n, s });
  }
  for (const list of links.values()) list.sort((x, y) => y.s - x.s || x.to.localeCompare(y.to));
  return { nodes, links };
}

export interface DrawnNode extends NetNode {
  /** Steps from the centre. */
  d: number;
  /** The node it was reached through. */
  from?: string;
}
export interface DrawnLink { a: string; b: string; n: number; s: number; /** On the way out from the centre, not across. */ tree: boolean }
export interface Drawing { nodes: DrawnNode[]; links: DrawnLink[] }

export type Depth = 1 | 2 | 3;
/** How many direct connections, how many more behind each one of a ring, and in all. */
const FIRST: Record<Depth, number> = { 1: 18, 2: 12, 3: 9 };
const FIRST_TOPICS: Record<Depth, number> = { 1: 5, 2: 3, 3: 2 };
const BEHIND = [0, 3, 2];
const MAX_NODES: Record<Depth, number> = { 1: 19, 2: 44, 3: 72 };
/** What "Show more" adds round a node. */
export const EXPAND = 6;

export interface DrawOptions {
  depth: Depth;
  hidden?: ReadonlySet<Kind>;
  /** Nodes the reader opened, in order. */
  expanded?: readonly string[];
  /** The direct connections, when they come from elsewhere: a filter, or a centre that is not in the network. */
  first?: Array<{ node: NetNode; n: number }>;
}

/** What stands round `centre`: each ring takes the strongest links of the one before it. */
export function neighbourhood(net: Network, centre: NetNode, o: DrawOptions): Drawing {
  const shown = (r: string): boolean => !o.hidden?.has(net.nodes.get(r)!.kind);
  const got = new Map<string, DrawnNode>([[centre.ref, { ...centre, d: 0 }]]);
  const own = new Map<string, number>();
  const add = (n: NetNode, d: number, from: string): void => void got.set(n.ref, { ...n, d, from });

  if (o.first) {
    for (const { node, n } of o.first.filter((x) => !o.hidden?.has(x.node.kind)).slice(0, FIRST[1])) {
      add(node, 1, centre.ref);
      own.set(node.ref, n);
    }
  } else {
    let topics = 0;
    for (const x of net.links.get(centre.ref) ?? []) {
      if (got.size > FIRST[o.depth]) break;
      if (!shown(x.to)) continue;
      if (x.to[0] === 't' && ++topics > FIRST_TOPICS[o.depth] && !o.hidden?.size) continue;
      add(net.nodes.get(x.to)!, 1, centre.ref);
    }
  }
  for (let d = 1; d < o.depth; d++) {
    const ring = [...got.values()].filter((n) => n.d === d);
    const behind = new Map<string, number>();
    const next = ring.flatMap((p) => (net.links.get(p.ref) ?? []).map((x) => ({ p: p.ref, ...x }))).sort((x, y) => y.s - x.s || x.to.localeCompare(y.to));
    for (const x of next) {
      if (got.size >= MAX_NODES[o.depth]) break;
      const n = behind.get(x.p) ?? 0;
      if (n >= BEHIND[d] || got.has(x.to) || !shown(x.to)) continue;
      behind.set(x.p, n + 1);
      add(net.nodes.get(x.to)!, d + 1, x.p);
    }
  }
  for (const ref of o.expanded ?? []) {
    const p = got.get(ref);
    if (!p) continue;
    (net.links.get(ref) ?? []).filter((x) => !got.has(x.to) && shown(x.to)).slice(0, EXPAND).forEach((x) => add(net.nodes.get(x.to)!, p.d + 1, ref));
  }
  return { nodes: [...got.values()], links: linksAmong(net, got, own, centre.ref) };
}

/** Every link on the way out, and the strongest across: the ones that make it a network and not a tree. */
function linksAmong(net: Network, got: ReadonlyMap<string, DrawnNode>, own: ReadonlyMap<string, number>, centre: string): DrawnLink[] {
  const tree: DrawnLink[] = [];
  const across: DrawnLink[] = [];
  for (const [b, n] of own) tree.push({ a: centre, b, n, s: strength(n, got.get(centre)!.events, got.get(b)!.events), tree: true });
  for (const a of got.keys()) for (const x of net.links.get(a) ?? []) {
    if (a > x.to || !got.has(x.to) || (own.size && (a === centre || x.to === centre))) continue;
    const isTree = got.get(a)!.from === x.to || got.get(x.to)!.from === a;
    (isTree ? tree : across).push({ a, b: x.to, n: x.n, s: x.s, tree: isTree });
  }
  return [...tree, ...across.sort((x, y) => y.s - x.s || x.a.localeCompare(y.a)).slice(0, Math.round(got.size * 1.2))];
}

/** How many names stand in each ring round a centre over a few days: the ones told with it the most, nearer. */
const WINDOW_RINGS = [12, 20];
/** Behind one of them at most: one country would take half the circle. */
const BEHIND_ONE = 4;

/** What stands round `centre` in the news of a few days, given what the news that name it say (activity.ts, `across`). */
export function windowDrawing(net: Network, centre: NetNode, now: { count: ReadonlyMap<string, number>; ties: ReadonlyArray<{ a: string; b: string; n: number; s: number }> }, hidden?: ReadonlySet<Kind>): Drawing {
  const told = [...now.count].filter(([r]) => r !== centre.ref && net.nodes.has(r) && !hidden?.has(net.nodes.get(r)!.kind)).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  const near = told.slice(0, WINDOW_RINGS[0]).map(([r]) => r);
  const far = told.slice(near.length, near.length + WINDOW_RINGS[1]).map(([r]) => r);
  const nodes: DrawnNode[] = [{ ...centre, d: 0 }, ...near.map((r) => ({ ...net.nodes.get(r)!, d: 1, from: centre.ref }))];
  const behind = new Map<string, number>();
  for (const r of far) {
    const by = now.ties.filter((t) => (t.a === r && near.includes(t.b)) || (t.b === r && near.includes(t.a))).sort((x, y) => y.n - x.n).map((t) => (t.a === r ? t.b : t.a)).find((p) => (behind.get(p) ?? 0) < BEHIND_ONE);
    if (!by) continue;
    behind.set(by, (behind.get(by) ?? 0) + 1);
    nodes.push({ ...net.nodes.get(r)!, d: 2, from: by });
  }
  const from = new Map(nodes.map((n) => [n.ref, n.from]));
  const links = now.ties.filter((t) => from.has(t.a) && from.has(t.b)).map((t): DrawnLink => ({ ...t, tree: from.get(t.a) === t.b || from.get(t.b) === t.a }));
  const across = links.filter((l) => !l.tree && l.a !== centre.ref && l.b !== centre.ref).sort((x, y) => y.n * y.s - x.n * x.s).slice(0, nodes.length);
  return { nodes, links: [...links.filter((l) => l.tree), ...across] };
}

/**
 * How far each dot steps aside so that none covers another, in the same
 * pixels its place and size are given in: the big ones hardly move, and each
 * stays in its part of the drawing.
 */
export function spread(dots: ReadonlyArray<{ ref: string; x: number; y: number; r: number }>, gap = 2.5): Map<string, Point> {
  const list = dots.map((d) => ({ ...d, x0: d.x, y0: d.y })).sort((a, b) => b.r - a.r || a.ref.localeCompare(b.ref));
  for (let round = 0; round < 16; round++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      const room = a.r + b.r + gap;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      if (Math.abs(dx) >= room || Math.abs(dy) >= room) continue;
      const far = Math.hypot(dx, dy);
      if (far >= room) continue;
      // Two in one spot part along an angle of their own, the same at every draw.
      const [ux, uy] = far > 0.01 ? [dx / far, dy / far] : [Math.cos(j * 2.4), Math.sin(j * 2.4)];
      const push = (room - far) * 0.8;
      const heavy = (a.r * a.r) / (a.r * a.r + b.r * b.r);
      a.x -= ux * push * (1 - heavy);
      a.y -= uy * push * (1 - heavy);
      b.x += ux * push * heavy;
      b.y += uy * push * heavy;
      moved = true;
    }
    if (!moved) break;
  }
  return new Map(list.map((d) => [d.ref, { x: d.x - d.x0, y: d.y - d.y0 }]));
}

/** Whether a node still has connections that are not drawn. */
export const hasMore = (net: Network, drawing: Drawing, ref: string, hidden?: ReadonlySet<Kind>): boolean => {
  const on = new Set(drawing.nodes.map((n) => n.ref));
  return (net.links.get(ref) ?? []).some((x) => !on.has(x.to) && !hidden?.has(net.nodes.get(x.to)!.kind));
};

/** From the centre to `ref`, both included. */
export function wayTo(drawing: Drawing, ref: string): string[] {
  const at = new Map(drawing.nodes.map((n) => [n.ref, n]));
  const out: string[] = [];
  for (let n = at.get(ref); n; n = n.from ? at.get(n.from) : undefined) out.unshift(n.ref);
  return out;
}

/** A step costs this much, and more the weaker the link: a direct link wins unless it is a thread. */
const STEP_COST = 1;
export const MAX_ROUTES = 3;

/** Up to three ways from `a` to `b`, the best first, none through a name of an earlier one. */
export function routes(net: Network, a: string, b: string, hidden?: ReadonlySet<Kind>): string[][] {
  if (a === b || !net.nodes.has(a) || !net.nodes.has(b)) return [];
  const used = new Set<string>();
  const out: string[][] = [];
  let direct = false;
  while (out.length < MAX_ROUTES) {
    const cost = new Map([[a, 0]]);
    const prev = new Map<string, string>();
    const open = new Set([a]);
    while (open.size) {
      let u = '';
      for (const r of open) if (!u || cost.get(r)! < cost.get(u)!) u = r;
      open.delete(u);
      if (u === b) break;
      for (const x of net.links.get(u) ?? []) {
        if (x.to !== b && (used.has(x.to) || hidden?.has(net.nodes.get(x.to)!.kind))) continue;
        if (direct && u === a && x.to === b) continue;
        const c = cost.get(u)! + STEP_COST - Math.log(Math.min(1, x.s));
        if (c < (cost.get(x.to) ?? Infinity)) {
          cost.set(x.to, c);
          prev.set(x.to, u);
          open.add(x.to);
        }
      }
    }
    if (!prev.has(b)) break;
    const way = [b];
    while (way[0] !== a) way.unshift(prev.get(way[0])!);
    out.push(way);
    if (way.length === 2) direct = true;
    way.slice(1, -1).forEach((r) => used.add(r));
  }
  return out;
}

/** The routes as a drawing: only their own links. */
export function routesDrawing(net: Network, ways: string[][]): Drawing {
  const nodes = new Map<string, DrawnNode>();
  const links = new Map<string, DrawnLink>();
  for (const way of ways) way.forEach((ref, i) => {
    if (!nodes.has(ref)) nodes.set(ref, { ...net.nodes.get(ref)!, d: i, ...(i ? { from: way[i - 1] } : {}) });
    if (!i) return;
    const x = net.links.get(ref)!.find((l) => l.to === way[i - 1])!;
    links.set([way[i - 1], ref].sort().join('|'), { a: way[i - 1], b: ref, n: x.n, s: x.s, tree: true });
  });
  return { nodes: [...nodes.values()], links: [...links.values()] };
}

// ── Where each one stands ──

export interface Point { x: number; y: number }

/** Rings, as a share of the way to the edge. */
const RINGS: Record<number, number[]> = { 0: [0], 1: [0, 0.8], 2: [0, 0.44, 0.92], 3: [0, 0.3, 0.63, 0.96] };
const ringAt = (d: number, deepest: number): number => RINGS[deepest]?.[d] ?? 0.24 + (0.74 * (d - 1)) / Math.max(1, deepest - 1);

/** Direct connections in an order that puts the ones tied to each other side by side. */
function inOrder(first: DrawnNode[], links: DrawnLink[]): DrawnNode[] {
  const s = new Map(links.flatMap((l) => [[`${l.a}|${l.b}`, l.s], [`${l.b}|${l.a}`, l.s]] as Array<[string, number]>));
  const left = [...first];
  const out = left.splice(0, 1);
  while (left.length) {
    const last = out[out.length - 1].ref;
    let best = 0;
    left.forEach((n, i) => { if ((s.get(`${last}|${n.ref}`) ?? 0) > (s.get(`${last}|${left[best].ref}`) ?? 0)) best = i; });
    out.push(...left.splice(best, 1));
  }
  return out;
}

/** Each node inside [-1, 1]², the centre in the middle and every step one ring further, a branch keeping to its own side. */
export function ringLayout(drawing: Drawing): Map<string, Point> {
  const at = new Map<string, Point>();
  const children = new Map<string, DrawnNode[]>();
  for (const n of drawing.nodes) if (n.from) children.set(n.from, [...(children.get(n.from) ?? []), n]);
  const centre = drawing.nodes[0];
  const deepest = Math.max(...drawing.nodes.map((n) => n.d));
  const leaves = (r: string): number => Math.max(1, (children.get(r) ?? []).reduce((sum, c) => sum + leaves(c.ref), 0));
  at.set(centre.ref, { x: 0, y: 0 });
  let turn = 0;
  const fan = (list: DrawnNode[], from: number, to: number): void => {
    const total = list.reduce((sum, n) => sum + leaves(n.ref), 0);
    let a = from;
    for (const n of list) {
      const wide = ((to - from) * leaves(n.ref)) / total;
      const mid = a + wide / 2;
      // Past the first ring, neighbours stand by turns nearer and further: twice the room for their names.
      const r = ringAt(n.d, deepest) * (n.d === deepest && list.length + drawing.nodes.length > 14 && turn++ % 2 ? 0.84 : 1);
      at.set(n.ref, { x: Math.cos(mid) * r, y: Math.sin(mid) * r });
      fan(children.get(n.ref) ?? [], a, a + wide);
      a += wide;
    }
  };
  fan(inOrder(children.get(centre.ref) ?? [], drawing.links), -Math.PI / 2, (3 * Math.PI) / 2);
  return at;
}

/** One end on each side, a way per row; from top to bottom when the room is taller than wide. */
export function routesLayout(ways: string[][], tall: boolean): Map<string, Point> {
  const at = new Map<string, Point>();
  ways.forEach((way, row) => way.forEach((ref, i) => {
    if (at.has(ref)) return;
    const along = -0.86 + (1.72 * i) / (way.length - 1);
    // The best way straight through the middle, the others on each side of it.
    const off = i === 0 || i === way.length - 1 ? 0 : [0, -0.72, 0.72][row];
    at.set(ref, tall ? { x: off, y: along } : { x: along, y: off });
  }));
  return at;
}

export interface NameBox { ref: string; x: number; y: number; w: number; h: number }
export const NAME_WIDTH = 132;
const LINE = 17;

/** Room a name takes, given how wide it is on one line: its two lines break at a word, so they need some air. */
export function nameSize(wide: number): { w: number; h: number } {
  const w = Math.ceil(wide) + 10;
  return w <= NAME_WIDTH ? { w, h: LINE + 2 } : { w: NAME_WIDTH, h: 2 * LINE + 2 };
}

/**
 * Which names fit, and where: the most important first, on whichever side of
 * its dot is free. A name that would cover another, or a dot, waits for the
 * reader to zoom in; `always` are drawn whatever they cover. `taken` is room
 * already used, and `dotsOf` every dot when only some may be named.
 */
export function placeNames(items: ReadonlyArray<{ ref: string; wide: number; x: number; y: number; r: number }>, room: { w: number; h: number }, always: ReadonlySet<string>, taken: readonly NameBox[] = [], dotsOf: ReadonlyArray<{ ref: string; x: number; y: number; r: number }> = items): Map<string, NameBox> {
  const out = new Map<string, NameBox>();
  const hits = (a: NameBox, b: { x: number; y: number; w: number; h: number }): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const dots = dotsOf.map((i) => ({ ref: i.ref, x: i.x - i.r, y: i.y - i.r, w: 2 * i.r, h: 2 * i.r }));
  for (const i of items) {
    if (i.x < 0 || i.y < 0 || i.x > room.w || i.y > room.h) continue;
    const { w, h } = nameSize(i.wide);
    const below = { x: i.x - w / 2, y: i.y + i.r + 2 };
    const above = { x: i.x - w / 2, y: i.y - i.r - 2 - h };
    const spots = [...(i.y >= room.h / 2 ? [below, above] : [above, below]), { x: i.x + i.r + 3, y: i.y - h / 2 }, { x: i.x - i.r - 3 - w, y: i.y - h / 2 }]
      .map((p) => ({ ref: i.ref, w, h, x: Math.min(Math.max(2, p.x), Math.max(2, room.w - w - 2)), y: Math.min(Math.max(2, p.y), Math.max(2, room.h - h - 2)) }));
    const free = (b: NameBox, names: boolean): boolean => ![...taken, ...out.values()].some((o) => hits(b, o)) && (names || !dots.some((d) => d.ref !== i.ref && hits(b, d))) ;
    const box = spots.find((b) => free(b, false)) ?? (always.has(i.ref) ? spots.find((b) => free(b, true)) ?? spots[0] : undefined);
    if (box) out.set(i.ref, box);
  }
  return out;
}

export const refOf = (ref: string): NodeRef => ({ k: ref[0] as NodeKind, id: ref.slice(2) });

// ── The whole graph, and parts of it ──

export interface Region {
  /** Its most connected name: how a link names the region, whatever its number is in the next build. */
  lead: string;
  /** Two names that say what it is about. */
  names: [string] | [string, string];
  size: number;
  /** Over the thick of it, where its name goes. */
  x: number;
  y: number;
}

/** What each region is about, biggest first: the two names whose ties stay most within it. */
export function regionsOf(net: Network): Region[] {
  const by: NetNode[][] = [];
  for (const n of net.nodes.values()) if (n.region >= 0) (by[n.region] ??= []).push(n);
  return by.map((list) => {
    const inside = new Map(list.map((n) => [n.ref, net.links.get(n.ref)!.reduce((sum, l) => sum + (net.nodes.get(l.to)!.region === n.region ? l.s : 0), 0)]));
    const ranked = [...list].sort((a, b) => inside.get(b.ref)! * Math.sqrt(b.events) - inside.get(a.ref)! * Math.sqrt(a.events) || a.ref.localeCompare(b.ref));
    // A country and the topic about it carry one name.
    const second = ranked.find((n) => n.l !== ranked[0].l && !n.l.includes(ranked[0].l) && !ranked[0].l.includes(n.l));
    const sorted = (k: 'x' | 'y'): number[] => list.map((n) => n[k]).sort((a, b) => a - b);
    const part = (k: 'x' | 'y', share: number): number => sorted(k)[Math.floor((list.length - 1) * share)];
    return { lead: ranked[0].ref, names: second ? [ranked[0].ref, second.ref] : [ranked[0].ref], size: list.length, x: part('x', 0.5), y: part('y', 0.12) };
  });
}

/** A part of the graph: a region, a subject, or the names a reader put together. */
export type Scope = { k: 'group'; ref: string } | { k: 'subject'; topic: string } | { k: 'pick'; refs: readonly string[] };
/** Names that tie the chosen ones to each other, drawn with them. */
const MAX_BETWEEN = 24;

/** The names in a part; null for all of it, or when the part is of nothing we know. */
export function scopeRefs(net: Network, scope: Scope | null, topicsOf: (slug: string) => readonly string[]): Set<string> | null {
  if (!scope) return null;
  if (scope.k === 'group') {
    const region = net.nodes.get(scope.ref)?.region ?? -1;
    return region < 0 ? null : new Set([...net.nodes.values()].filter((n) => n.region === region).map((n) => n.ref));
  }
  if (scope.k === 'subject') {
    const topics = [...net.nodes.values()].filter((n) => n.k === 't' && topicsOf(n.id).includes(scope.topic)).map((n) => n.ref);
    return topics.length ? new Set(topics.flatMap((t) => [t, ...net.links.get(t)!.map((l) => l.to)])) : null;
  }
  const refs = scope.refs.filter((r) => net.nodes.has(r));
  return refs.length ? new Set([...refs, ...between(net, refs)]) : null;
}

/** Names tied to two or more of `refs`, the ones that tie them most first. */
export function between(net: Network, refs: readonly string[]): string[] {
  const got = new Map<string, { n: number; s: number }>();
  for (const r of refs) for (const l of net.links.get(r) ?? []) {
    if (refs.includes(l.to)) continue;
    const g = got.get(l.to) ?? { n: 0, s: 0 };
    got.set(l.to, { n: g.n + 1, s: g.s + l.s });
  }
  return [...got].filter(([, g]) => g.n > 1).sort((a, b) => b[1].n - a[1].n || b[1].s - a[1].s || a[0].localeCompare(b[0])).slice(0, MAX_BETWEEN).map(([r]) => r);
}

/** The names with the most ties inside a part. */
export function mostTied(net: Network, inside: ReadonlySet<string> | null, n: number, hidden?: ReadonlySet<Kind>): NetNode[] {
  const list = [...net.nodes.values()].filter((x) => (!inside || inside.has(x.ref)) && !hidden?.has(x.kind));
  const ties = new Map(list.map((x) => [x.ref, net.links.get(x.ref)!.filter((l) => !inside || inside.has(l.to)).length]));
  return list.sort((a, b) => ties.get(b.ref)! - ties.get(a.ref)! || b.events - a.events || a.ref.localeCompare(b.ref)).slice(0, n);
}

/**
 * Places of their own for a few names from all over the graph: at their usual
 * ones a selection is two knots and the empty screen between them.
 */
export function arrange(net: Network, refs: readonly string[]): Map<string, Point> {
  const list = refs.map((ref, i) => ({ ref, x: 500 + Math.cos(i * 2.4) * 60 * Math.sqrt(i + 0.5), y: 500 + Math.sin(i * 2.4) * 60 * Math.sqrt(i + 0.5) }));
  const at = new Map(list.map((p) => [p.ref, p]));
  for (let round = 0; round < 220; round++) {
    const most = 26 * (1 - round / 220) + 0.5;
    const push = new Map(list.map((p) => [p.ref, { x: (500 - p.x) * 0.012, y: (500 - p.y) * 0.012 }]));
    const both = (a: string, b: string, x: number, y: number): void => {
      const [p, q] = [push.get(a)!, push.get(b)!];
      p.x += x; p.y += y; q.x -= x; q.y -= y;
    };
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
      const [dx, dy] = [a.x - b.x, a.y - b.y];
      const f = 5200 / Math.max(80, dx * dx + dy * dy);
      both(a.ref, b.ref, dx * f, dy * f);
    }));
    for (const a of list) for (const l of net.links.get(a.ref) ?? []) {
      const b = a.ref < l.to ? at.get(l.to) : undefined;
      if (b) both(a.ref, b.ref, (b.x - a.x) * l.s * 0.12, (b.y - a.y) * l.s * 0.12);
    }
    for (const p of list) {
      const f = push.get(p.ref)!;
      const k = Math.min(1, most / Math.max(1e-6, Math.hypot(f.x, f.y)));
      p.x += f.x * k;
      p.y += f.y * k;
    }
  }
  return new Map(list.map((p) => [p.ref, { x: p.x, y: p.y }]));
}
