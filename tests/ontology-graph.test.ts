/**
 * ON-08: the ontology graph behind /api/v1/graph/ and the MCP graph tools.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ENTITY_PAGE_MIN_FACTS,
  ENTITY_PAGE_MIN_TRACKERS,
  buildGraph,
  entityPageIndexable,
  findEntities,
  type GraphInput,
} from '../src/lib/ontology/graph';
import { graphApiFiles } from '../src/lib/ontology/graph-api';
import { loadGraph } from '../src/lib/ontology/graph-node';
import { apiDisclaimer } from '../src/lib/ai-disclosure';

const event = (tracker: string, id: string, date = '2026-05-01') => ({ tracker, event: id, date, title: `${tracker} ${id}` });

/** n events of `tracker`, each naming `ids`. */
const events = (prefix: string, n: number, ids: string[]) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${i}`, { entities: ids }]));

function input(over: Partial<GraphInput> = {}): GraphInput {
  return {
    trackers: [
      { slug: 'alpha', name: 'Alpha Tracker', shortName: 'Alpha', status: 'active', topics: ['t1', 'unknown-topic'], related: [
        { slug: 'bravo', relation: 'parallel' },
        { slug: 'charlie', relation: 'context' },
        { slug: 'ghost', relation: 'context' },
        { slug: 'alpha', relation: 'context' },
        { slug: 'bravo', relation: 'context' },
      ] },
      { slug: 'bravo', name: 'Bravo Tracker', status: 'archived' },
      { slug: 'charlie', name: 'Charlie Tracker', status: 'draft' },
    ],
    topics: [{ id: 't1', label: { en: 'Topic one', es: 'Tema uno' } }],
    entities: [
      { id: 'Q1', kind: 'state', labels: { en: 'Iran', es: 'Irán' } },
      { id: 'Q2', kind: 'person', labels: { en: 'Someone' }, aliases: { en: ['Mr Someone'] } },
      { id: 'Q3', kind: 'place', labels: { en: 'Only In Draft' } },
    ],
    eventEntities: {
      alpha: { a0: { entities: ['Q1', 'Q2'] }, ...events('ax', 9, ['Q1']), stale: { entities: ['Q404'] } },
      bravo: { b0: { entities: ['Q1'] }, b1: { entities: ['Q2'] } },
      charlie: { c0: { entities: ['Q1', 'Q3'] } },
    },
    happenings: [
      { id: 'hp_20260501_aaaaaa', date: '2026-05-01', title: 'Shared', members: [event('alpha', 'a0'), event('bravo', 'b0')] },
      { id: 'hp_20260601_bbbbbb', date: '2026-06-01', title: 'Draft pair', members: [event('alpha', 'ax0'), event('charlie', 'c0')] },
    ],
    relatedEvidence: [{ a: 'bravo', b: 'alpha', shared: 12 }],
    ...over,
  };
}

describe('buildGraph', () => {
  const graph = buildGraph(input());

  it('leaves drafts out everywhere', () => {
    expect([...graph.trackers.keys()]).toEqual(['alpha', 'bravo']);
    // The draft's only entity, its happening member and the happening it made with alpha are gone.
    expect(graph.entities.has('Q3')).toBe(false);
    expect([...graph.happenings.keys()]).toEqual(['hp_20260501_aaaaaa']);
    expect(graph.entities.get('Q1')!.trackers.map((t) => t.slug)).toEqual(['alpha', 'bravo']);
  });

  it('lists typed neighbours once, published only, with their evidence', () => {
    expect(graph.trackers.get('alpha')!.neighbours).toEqual([
      { slug: 'bravo', name: 'Bravo Tracker', relation: 'parallel', evidence: { sharedArticles: 12, sharedHappenings: 1 } },
    ]);
    // A link nobody measured has no article count, not zero.
    const g = buildGraph(input({ relatedEvidence: [] }));
    expect(g.trackers.get('alpha')!.neighbours[0].evidence).toEqual({ sharedArticles: null, sharedHappenings: 1 });
  });

  it('keeps known topics with their labels and ranks entities by events', () => {
    const alpha = graph.trackers.get('alpha')!;
    expect(alpha.topics).toEqual([{ id: 't1', label: { en: 'Topic one', es: 'Tema uno' } }]);
    expect(alpha.topEntities).toEqual([
      { id: 'Q1', kind: 'state', label: 'Iran', events: 10 },
      { id: 'Q2', kind: 'person', label: 'Someone', events: 1 },
    ]);
    // `stale` names only an id that is not in the catalog.
    expect(alpha.eventsWithEntities).toBe(10);
    expect(alpha.happenings).toEqual([{ id: 'hp_20260501_aaaaaa', date: '2026-05-01', title: 'Shared', event: 'a0', trackers: ['bravo'] }]);
  });

  it('counts a happening once among an entity’s facts and applies the O4 guard', () => {
    const iran = graph.entities.get('Q1')!;
    // alpha a0 + bravo b0 are one fact; the nine ax events are nine more.
    expect(iran.events).toBe(11);
    expect(iran.facts).toBe(10);
    expect(iran.page).toEqual({ indexable: true, minFacts: ENTITY_PAGE_MIN_FACTS, minTrackers: ENTITY_PAGE_MIN_TRACKERS });
    expect(graph.entities.get('Q2')!.page.indexable).toBe(false);
    // Without the happening the same events are eleven facts; with alpha alone, one tracker.
    const oneTracker = buildGraph(input({ eventEntities: { alpha: events('x', 50, ['Q1']) } }));
    expect(oneTracker.entities.get('Q1')!.page.indexable).toBe(false);
  });

  it('gives each happening the entities its events name, most events first', () => {
    expect(graph.happenings.get('hp_20260501_aaaaaa')!.entities.map((e) => e.id)).toEqual(['Q1', 'Q2']);
    expect(graph.happeningOfEvent.get('bravo/b0')).toBe('hp_20260501_aaaaaa');
  });

  it('puts relations between events on both ends, published trackers only (ON-12)', () => {
    const end = (tracker: string, id: string, date: string) => ({ tracker, event: id, date, title: `${tracker} ${id}` });
    const g = buildGraph(
      input({
        relations: [
          // bravo b1 reacts to alpha a0, which is in the happening.
          { type: 'respondsTo', from: end('bravo', 'b1', '2026-05-02'), to: end('alpha', 'a0', '2026-05-01'), source: 'title-cross' },
          { type: 'causes', from: end('alpha', 'ax1', '2026-05-03'), to: end('alpha', 'ax2', '2026-05-04'), source: 'title' },
          // A draft end hides the relation.
          { type: 'causes', from: end('charlie', 'c0', '2026-05-03'), to: end('alpha', 'ax3', '2026-05-04'), source: 'title' },
        ],
      }),
    );
    expect(g.relations.map((r) => r.type)).toEqual(['causes', 'respondsTo']);
    const hp = g.happenings.get('hp_20260501_aaaaaa')!;
    expect(hp.relations).toEqual([
      { type: 'respondsTo', direction: 'in', event: { tracker: 'alpha', event: 'a0' }, other: { tracker: 'bravo', event: 'b1', date: '2026-05-02', title: 'bravo b1' } },
    ]);
    expect(g.trackers.get('bravo')!.relations[0]).toMatchObject({
      direction: 'out',
      other: { tracker: 'alpha', event: 'a0', happening: 'hp_20260501_aaaaaa' },
    });
    // A relation inside one tracker gives it both ends.
    expect(g.trackers.get('alpha')!.relations.map((r) => `${r.type}:${r.direction}:${r.event.event}`)).toEqual([
      'causes:out:ax1',
      'causes:in:ax2',
      'respondsTo:in:a0',
    ]);
    expect(graphApiFiles(g, 'now').find((f) => f.path === 'graph/index.json')!.data.counts).toMatchObject({ relations: 2 });
  });

  it('finds entities by id, label or alias without case or accents', () => {
    const catalog = input().entities;
    expect(findEntities(graph, catalog, 'Q2').map((e) => e.id)).toEqual(['Q2']);
    expect(findEntities(graph, catalog, ' IRÁN ').map((e) => e.id)).toEqual(['Q1']);
    expect(findEntities(graph, catalog, 'mr someone').map((e) => e.id)).toEqual(['Q2']);
    expect(findEntities(graph, catalog, 'Only In Draft')).toEqual([]);
  });
});

describe('entityPageIndexable', () => {
  it('needs both thresholds', () => {
    expect(entityPageIndexable({ facts: 10, trackers: 2 })).toBe(true);
    expect(entityPageIndexable({ facts: 9, trackers: 2 })).toBe(false);
    expect(entityPageIndexable({ facts: 10, trackers: 1 })).toBe(false);
  });
});

describe('graphApiFiles', () => {
  it('writes the index, one file per tracker and entity, and happenings by month', () => {
    const files = graphApiFiles(buildGraph(input()), '2026-12-16T00:00:00Z');
    expect(files.map((f) => f.path).sort()).toEqual([
      'graph/entities.json',
      'graph/entities/Q1.json',
      'graph/entities/Q2.json',
      'graph/happenings/2026-05.json',
      'graph/index.json',
      'graph/trackers/alpha.json',
      'graph/trackers/bravo.json',
    ]);
    const index = files.find((f) => f.path === 'graph/index.json')!.data as Record<string, any>;
    expect(index.counts).toMatchObject({ trackers: 2, entities: 2, indexableEntities: 1, happenings: 1 });
    expect(index.happenings).toEqual([{ month: '2026-05', count: 1, path: '/api/v1/graph/happenings/2026-05.json' }]);
    expect(index.trackers.map((t: { path: string }) => t.path)).toEqual(['/api/v1/graph/trackers/alpha.json', '/api/v1/graph/trackers/bravo.json']);
  });
});

describe('the MCP copy', () => {
  it('mcp/graph.ts is byte-identical to src/lib/ontology/graph.ts', () => {
    // The MCP package compiles on its own and cannot import src/; the copy must not drift.
    expect(readFileSync(resolve('mcp/graph.ts'), 'utf8')).toBe(readFileSync(resolve('src/lib/ontology/graph.ts'), 'utf8'));
  });
});

describe('real data', () => {
  const { input: real, graph } = loadGraph(process.cwd());
  const files = graphApiFiles(graph, new Date().toISOString());
  const drafts = new Set(real.trackers.filter((t) => t.status === 'draft').map((t) => t.slug));
  const catalog = new Set(real.entities.map((e) => e.id));

  it('keeps every file well under 1 MB and carries no event bodies', () => {
    for (const f of files) {
      const text = JSON.stringify({ disclaimer: apiDisclaimer(), ...f.data }, null, 2);
      expect(text.length, f.path).toBeLessThan(1_000_000);
      expect(text, f.path).not.toMatch(/"detail":/);
    }
  });

  it('names only catalog entities and published trackers', () => {
    for (const e of graph.entities.values()) expect(catalog.has(e.id), e.id).toBe(true);
    for (const h of graph.happenings.values()) {
      expect(h.events.length).toBeGreaterThanOrEqual(2);
      for (const m of h.events) expect(drafts.has(m.tracker), `${h.id} ${m.tracker}`).toBe(false);
    }
    for (const t of graph.trackers.values()) {
      expect(drafts.has(t.slug)).toBe(false);
      for (const n of t.neighbours) expect(graph.trackers.has(n.slug), `${t.slug} → ${n.slug}`).toBe(true);
    }
  });

  it('has happenings, neighbours and indexable entities to serve', () => {
    expect(graph.happenings.size).toBeGreaterThan(100);
    expect([...graph.trackers.values()].filter((t) => t.neighbours.length > 0).length).toBeGreaterThan(20);
    const indexable = [...graph.entities.values()].filter((e) => e.page.indexable).length;
    expect(indexable).toBeGreaterThan(0);
    expect(indexable).toBeLessThan(graph.entities.size);
  });
});
