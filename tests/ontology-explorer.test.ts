/**
 * The graph explorer's files (src/lib/ontology/explorer*.ts) built from the
 * real corpus: every click leads to a file that exists, every event link to
 * a page the build creates, and the files stay small enough to fetch one at
 * a time (the page never loads the corpus).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { join } from 'node:path';
import { loadGraph } from '../src/lib/ontology/graph-node';
import { buildExplorerFromDisk, readExplorerEvents } from '../src/lib/ontology/explorer-node';
import { readTrackerEvents } from '../src/lib/ontology/entity-pages-node';
import { EVENTS_PER_FILE, type ExplorerOutput } from '../src/lib/ontology/explorer';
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
    expect(named('bad-bunny')).not.toContain('Q44333953');
    expect(named('trump-presidencies')).not.toContain('Q22686');
  });

  it('every number of a row is an event, and the browser cuts the files where the build does', () => {
    expect(PER_FILE).toBe(EVENTS_PER_FILE);
    const { file } = out.rows.find((r) => r.kind === 'e' && r.id === 'Q22686')!;
    expect(file.rows.length).toBe(out.nodes.find((n) => n.id === 'Q22686')!.file.node.counts.events);
    for (const [n, , tr] of file.rows) expect(out.events[n]?.tr).toBe(file.trackers[tr]);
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

  it('stays small: the page-load index under 32 KB, search under 200 KB, each node under 32 KB, its rows under 256 KB, the whole under 24 MB', () => {
    expect(size(out.index)).toBeLessThan(32_000);
    expect(size(out.search)).toBeLessThan(200_000);
    const sizes = out.nodes.map((n) => size(n.file));
    expect(Math.max(...sizes)).toBeLessThan(32_000);
    const rows = out.rows.map((n) => size(n.file));
    expect(Math.max(...rows)).toBeLessThan(256_000);
    expect([...sizes, ...rows].reduce((a, b) => a + b, 0) + size(out.events) + size(out.arcs)).toBeLessThan(24_000_000);
  });
});
