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
import type { ExplorerOutput } from '../src/lib/ontology/explorer';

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

  it('stays small: the page-load index under 32 KB, search under 200 KB, each node under 64 KB, the whole under 12 MB', () => {
    expect(size(out.index)).toBeLessThan(32_000);
    expect(size(out.search)).toBeLessThan(200_000);
    const sizes = out.nodes.map((n) => size(n.file));
    expect(Math.max(...sizes)).toBeLessThan(64_000);
    expect(sizes.reduce((a, b) => a + b, 0) + size(out.arcs)).toBeLessThan(12_000_000);
  });
});
