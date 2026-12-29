/**
 * The graph explorer's files (src/lib/ontology/explorer*.ts) built from the
 * real corpus: every click leads to a file that exists, every event link to
 * a page the build creates, and the files stay small enough to fetch one at
 * a time (the page never loads the corpus).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { monthsUntil } from '../src/lib/ontology/activity';
import { loadGraph } from '../src/lib/ontology/graph-node';
import { buildExplorerFromDisk, readExplorerEvents } from '../src/lib/ontology/explorer-node';
import { readTrackerEvents } from '../src/lib/ontology/entity-pages-node';
import { EVENTS_PER_FILE, type ExplorerOutput } from '../src/lib/ontology/explorer';
import { neighbourhood, readNetwork, regionsOf, routes, wayTo } from '../src/lib/ontology/network';
import { getExplorerPairs } from '../src/lib/ontology/explorer-node';
import { PER_FILE } from '../src/components/islands/GraphExplorer/graph-data';

const root = process.cwd();
let out: ExplorerOutput;
let trackers: string[];

beforeAll(async () => {
  const { input, graph } = loadGraph(root);
  trackers = [...graph.trackers.keys()];
  out = await buildExplorerFromDisk(root, input, graph, new Date('2026-12-20T12:00:00Z'));
}, 60_000);

const size = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

describe('graph explorer on the real corpus', () => {
  it('has a node file for every search entry and every neighbour', () => {
    const files = new Set(out.nodes.map((n) => `${n.kind}:${n.id}`));
    expect(out.search.nodes.length).toBeGreaterThan(500);
    for (const e of out.search.nodes) expect(files.has(`${e.k}:${e.id}`), `${e.k}:${e.id}`).toBe(true);
    const dangling = out.nodes.flatMap((n) => n.file.neighbours.filter((nb) => !files.has(`${nb.k}:${nb.id}`)).map((nb) => `${n.id} → ${nb.k}:${nb.id}`));
    expect(dangling).toEqual([]);
  });

  it('no person who names a topic is the first thing it connects to (plan 8.1)', () => {
    const named = (slug: string) => out.nodes.find((n) => n.kind === 't' && n.id === slug)!.file.neighbours.map((n) => n.id);
    expect(named('trump-presidencies')).not.toContain('Q22686');
  });

  it('a topic about one name is that name: one node, with the news of both', () => {
    const { input } = loadGraph(root);
    const about = input.trackers.filter((t) => t.subject);
    expect(about.length).toBeGreaterThan(35);
    // Two topics about the same name would fight for its page.
    expect(new Set(about.map((t) => t.subject)).size).toBe(about.length);
    const refs = new Set(out.nodes.map((n) => `${n.kind}:${n.id}`));
    expect(about.filter((t) => refs.has(`t:${t.slug}`) || !refs.has(`e:${t.subject}`)).map((t) => t.slug)).toEqual([]);
    const mexico = out.nodes.find((n) => n.id === 'Q96')!.file;
    expect(mexico.node).toMatchObject({ topic: 'mexico', page: true });
    const rows = out.rows.find((r) => r.id === 'Q96')!.file;
    const own = new Set(rows.rows.map((r) => r[0]));
    expect(out.events.flatMap((e, i) => (e.tr === 'mexico' && !own.has(i) ? [e.id] : []))).toEqual([]);
    expect(rows.trackers.length).toBeGreaterThan(5);
    // Nobody is tied to itself, nor twice to another.
    for (const n of out.nodes) {
      const list = n.file.neighbours.map((x) => `${x.k}:${x.id}`);
      expect(new Set(list).size, n.id).toBe(list.length);
      expect(list).not.toContain(`${n.kind}:${n.id}`);
    }
  });

  it('every number of a row is an event, and the browser cuts the files where the build does', () => {
    expect(PER_FILE).toBe(EVENTS_PER_FILE);
    const { file } = out.rows.find((r) => r.kind === 'e' && r.id === 'Q22686')!;
    expect(file.rows.length).toBe(out.nodes.find((n) => n.id === 'Q22686')!.file.node.counts.events);
    for (const [n, , tr] of file.rows) expect(out.events[n]?.tr).toBe(file.trackers[tr]);
  });

  it('every tie of the network has the news it counts, whichever two it joins', () => {
    const net = readNetwork(out.network);
    const rows = new Map(out.rows.map((r) => [`${r.kind}:${r.id}`, r.file]));
    const own = new Map([...rows].map(([k, f]) => [k, new Set(f.rows.map((r) => r[0]))]));
    const wrong: string[] = [];
    for (const [a, list] of net.links) for (const { to: b, n } of list) {
      if (a > b) continue;
      const tied = a[0] === 't' && b[0] === 't'
        ? Math.max(...[[a, b], [b, a]].map(([x, y]) => { const f = rows.get(x)!; const i = f.neighbours.indexOf(y); return i < 0 ? 0 : f.rows.filter((r) => r[4].includes(i)).length; }))
        : [...own.get(a)!].filter((x) => own.get(b)!.has(x)).length;
      if (tied < n) wrong.push(`${a} ${b}: ${n} said, ${tied} found`);
    }
    expect(wrong).toEqual([]);
  });

  it('goes past the first step, and two names far apart have a way between them', () => {
    const net = readNetwork(out.network);
    const drawing = neighbourhood(net, net.nodes.get('e:Q5771800')!, { depth: 3 });
    expect(Math.max(...drawing.nodes.map((n) => n.d))).toBe(3);
    for (const n of drawing.nodes) expect(wayTo(drawing, n.ref)).toHaveLength(n.d + 1);
    const pairs = getExplorerPairs(root);
    expect(pairs).toHaveLength(3);
    for (const [a, b] of pairs) expect(routes(net, `e:${a.id}`, `e:${b.id}`).length, `${a.l} – ${b.l}`).toBeGreaterThan(0);
  });

  it('the days: every name is on the drawing, every headline has a page, and a month is small', () => {
    const net = readNetwork(out.network);
    const months = out.activity;
    expect(months.map((m) => m.month)).toEqual(monthsUntil('2026-12-20'));
    expect(months.at(-1)!.file.days).toHaveLength(20);
    for (const { month, file } of months) {
      expect(file.names.filter((n) => !net.nodes.has(n)), month).toEqual([]);
      expect(gzipSync(JSON.stringify(file)).length, month).toBeLessThan(45_000);
      for (const e of Object.values(file.heads)) expect(e.p && !e.u).toBeTruthy();
    }
    // Most days have something to tell.
    const heads = months.slice(1).reduce((n, m) => n + Object.keys(m.file.heads).length, 0);
    expect(heads).toBeGreaterThan(150);
    // The bars count the same news.
    expect(out.index.daily).toHaveLength(295);
    const may = months.find((m) => m.month === '2026-05')!.file;
    expect(may.days[9].length).toBeLessThanOrEqual(out.index.daily[70]);
  });

  it('the whole graph has regions, every tied name a place in one, and none swallows it', () => {
    const net = readNetwork(out.network);
    const regions = regionsOf(net);
    expect(regions.length).toBeGreaterThan(8);
    expect(regions.length).toBeLessThan(40);
    expect(regions[0].size).toBeLessThan(net.nodes.size / 4);
    const without = [...net.nodes.values()].filter((n) => (n.region < 0) !== (net.links.get(n.ref)!.length === 0)).map((n) => n.ref);
    expect(without).toEqual([]);
    // Told together by the news of any month.
    const of = (ref: string) => net.nodes.get(ref)!.region;
    expect(of('e:Q159')).toBe(of('e:Q212'));
    expect(of('e:Q159')).not.toBe(of('e:Q96'));
  });

  it('titles and links in Spanish where the site has them (plan 8.4)', () => {
    const translated = out.events.filter((e) => e.es);
    expect(translated.length).toBeGreaterThan(100);
    for (const e of translated) expect(e.te, `${e.tr}/${e.id}`).toBeTruthy();
  });

  it('dates events exactly as the event pages do', () => {
    const mismatches: string[] = [];
    for (const slug of trackers) {
      const pages = readTrackerEvents(join(root, 'trackers', slug));
      for (const [id, e] of readExplorerEvents(join(root, 'trackers', slug), slug)) {
        const p = pages.get(id);
        if (!p || p.date !== e.date) mismatches.push(`${slug}/${id}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('every arc id an event or node names is in arcs.json', () => {
    const ids = new Set(out.arcs.map((a) => a.id));
    for (const n of out.nodes) {
      for (const a of n.file.arcs) expect(ids.has(a), a).toBe(true);
      for (const e of n.file.events) if (e.a) expect(ids.has(e.a), e.a).toBe(true);
    }
    for (const a of out.arcs) expect(a.steps.length).toBeGreaterThanOrEqual(2);
  });

  it('stays small: the page-load index under 32 KB, search under 220 KB, the network under 170 KB, each node under 32 KB, its rows under 256 KB, the whole under 24 MB', () => {
    expect(size(out.index)).toBeLessThan(32_000);
    expect(size(out.search)).toBeLessThan(220_000);
    // ~55 KB gzipped, fetched with the first node.
    expect(size(out.network)).toBeLessThan(170_000);
    const sizes = out.nodes.map((n) => size(n.file));
    expect(Math.max(...sizes)).toBeLessThan(32_000);
    const rows = out.rows.map((n) => size(n.file));
    expect(Math.max(...rows)).toBeLessThan(256_000);
    expect([...sizes, ...rows].reduce((a, b) => a + b, 0) + size(out.events) + size(out.arcs)).toBeLessThan(24_000_000);
  });
});
