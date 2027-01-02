/**
 * Entity pages (ontology ON-10): which entities get one, what each lists, and
 * that the sitemap index and the event links agree with the pages that exist.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildGraph, type GraphInput } from '../src/lib/ontology/graph';
import { buildEntityPages, ENTITY_PAGE_MAX_ITEMS, entitySchemaType, type EventRecord } from '../src/lib/ontology/entity-pages';
import { getEntityPages, loadEntityPages, partitionYear } from '../src/lib/ontology/entity-pages-node';
import { entityPath } from '../src/lib/ontology/entity-path';
import { buildSeoIndex } from '../src/lib/seo-index';
import { loadAllTrackers } from '../src/lib/tracker-registry';
import { loadTrackerData } from '../src/lib/data';
import { flattenTimelineEvents } from '../src/lib/timeline-utils';
import { eventToSlug } from '../src/lib/event-slug';

const NOW = new Date('2026-12-08T12:00:00Z');
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;

/**
 * Q1 is named by 12 events of tracker `a` (days 1–12) and by `b/x1`, which
 * with `a/e1` forms a happening: 12 facts in 2 trackers, over the guard.
 * Q2 is named by 12 events of `a` only: one tracker, under the guard.
 * Q3 is named by `a/e1` and `b/x1` only: two trackers, one fact.
 */
function fixture(): { input: GraphInput; events: Map<string, EventRecord> } {
  const aEvents: Record<string, { entities: string[] }> = {};
  const events = new Map<string, EventRecord>();
  for (let i = 1; i <= 12; i++) {
    aEvents[`e${i}`] = { entities: i === 1 ? ['Q1', 'Q2', 'Q3'] : ['Q1', 'Q2'] };
    events.set(`a/e${i}`, { date: day(i), title: `A event ${i}` });
  }
  events.set('b/x1', { date: day(1), title: 'B event 1' });
  const input: GraphInput = {
    trackers: [
      { slug: 'a', name: 'Tracker A', shortName: 'A', status: 'active' },
      { slug: 'b', name: 'Tracker B', status: 'active' },
    ],
    topics: [],
    entities: [
      { id: 'Q1', kind: 'person', labels: { en: 'One', es: 'Uno' }, description: 'first' },
      { id: 'Q2', kind: 'state', labels: { en: 'Two' } },
      { id: 'Q3', kind: 'place', labels: { en: 'Three' } },
    ],
    eventEntities: { a: aEvents, b: { x1: { entities: ['Q1', 'Q3'] } } },
    happenings: [
      {
        id: 'hp1',
        date: day(1),
        title: 'Shared fact',
        members: [
          { tracker: 'a', event: 'e1', date: day(1), title: 'A event 1' },
          { tracker: 'b', event: 'x1', date: day(1), title: 'B event 1' },
        ],
      },
    ],
    relatedEvidence: [],
  };
  return { input, events };
}

describe('buildEntityPages', () => {
  const { input, events } = fixture();
  const graph = buildGraph(input);
  const pages = buildEntityPages(input, graph, events, NOW);

  it('builds a page only for entities over the guard', () => {
    expect(graph.entities.get('Q1')!.page.indexable).toBe(true);
    expect(graph.entities.get('Q2')!.page.indexable).toBe(false);
    expect(graph.entities.get('Q3')!.page.indexable).toBe(false);
    expect([...pages.keys()]).toEqual(['Q1']);
  });

  it('lists each fact once, newest first, a happening with every tracker event', () => {
    const p = pages.get('Q1')!;
    expect(p.facts).toBe(12);
    expect(p.items.map((i) => i.date)).toEqual([...Array.from({ length: 11 }, (_, i) => day(12 - i)), day(1)]);
    const hp = p.items.at(-1)!;
    expect(hp).toMatchObject({ kind: 'happening', id: 'hp1', title: 'Shared fact' });
    expect(hp.events.map((e) => [e.tracker, e.trackerName, e.slug])).toEqual([
      ['a', 'A', `${day(1)}-e1`],
      ['b', 'Tracker B', `${day(1)}-x1`],
    ]);
    expect(p.items[0]).toMatchObject({ kind: 'event', title: 'A event 12', events: [{ slug: `${day(12)}-e12` }] });
    expect(p.lastmod).toBe(day(12));
    expect(p.trackers.map((t) => t.slug)).toEqual(['a', 'b']);
  });

  it('skips events the tracker no longer has or that have no day, and caps the list', () => {
    const many = fixture();
    for (let i = 13; i <= 60; i++) {
      many.input.eventEntities.a[`e${i}`] = { entities: ['Q1'] };
      many.events.set(`a/e${i}`, { date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`, title: `A ${i}` });
    }
    many.events.delete('a/e12');
    many.events.set('a/e11', { date: null, title: 'undated' });
    const p = buildEntityPages(many.input, buildGraph(many.input), many.events, NOW).get('Q1')!;
    expect(p.items).toHaveLength(ENTITY_PAGE_MAX_ITEMS);
    expect(p.items.some((i) => i.id === 'a/e12' || i.id === 'a/e11')).toBe(false);
    expect(p.lastmod).toBe(day(10));
  });

  it('never claims a lastmod after the build day', () => {
    const future = fixture();
    future.events.set('a/e12', { date: '2027-01-01', title: 'future' });
    expect(buildEntityPages(future.input, buildGraph(future.input), future.events, NOW).get('Q1')!.lastmod).toBe('2026-12-08');
  });

  it('maps kinds to schema.org types', () => {
    expect(['person', 'organization', 'armed_group', 'state', 'place', 'other'].map(entitySchemaType)).toEqual([
      'Person', 'Organization', 'Organization', 'Country', 'Place', 'Thing',
    ]);
  });
});

describe('entityPath', () => {
  it('builds the page and index paths, English for locales without pages', () => {
    expect(entityPath('Q22686', 'en')).toBe('/entity/Q22686/');
    expect(entityPath('Q22686', 'es')).toBe('/es/entity/Q22686/');
    expect(entityPath('Q22686', 'fr')).toBe('/entity/Q22686/');
    // A name we follow has its topic's page, in every language.
    expect(entityPath('Q96', 'en')).toBe('/mexico/');
    expect(entityPath('Q96', 'fr', '/sub')).toBe('/sub/fr/mexico/');
    expect(entityPath(undefined, 'es')).toBe('/es/entity/');
    expect(entityPath('Q22686', 'es', '/sub')).toBe('/sub/es/entity/Q22686/');
  });
});

describe('from the repository files', () => {
  let root: string;
  const write = (rel: string, value: unknown) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-pages-'));
    const { input } = fixture();
    write('trackers/a/tracker.json', { slug: 'a', name: 'Tracker A', shortName: 'A', status: 'active' });
    write('trackers/b/tracker.json', { slug: 'b', name: 'Tracker B', status: 'active' });
    // Tracker a: e1–e6 in timeline.json, e7–e12 in daily partitions with a year-less `year`.
    write('trackers/a/data/timeline.json', [
      { era: 'A', events: Array.from({ length: 6 }, (_, i) => ({ id: `e${i + 1}`, year: `Nov ${i + 1}, 2026`, title: `A event ${i + 1}` })) },
    ]);
    for (let i = 7; i <= 12; i++) write(`trackers/a/data/events/${day(i)}.json`, [{ id: `e${i}`, year: `Nov ${i}`, title: `A event ${i}` }]);
    write(`trackers/b/data/events/${day(1)}.json`, [{ id: 'x1', year: '2026', title: 'B event 1' }]);
    write('ontology/entities/persons.json', { entities: input.entities });
    write('ontology/event-entities/a.json', { tracker: 'a', events: input.eventEntities.a });
    write('ontology/event-entities/b.json', { tracker: 'b', events: input.eventEntities.b });
    write('ontology/happenings/2026-11.json', { happenings: input.happenings });
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('resolves dates as the event permalinks do and builds the same pages', () => {
    const pages = loadEntityPages(root, NOW);
    expect([...pages.keys()]).toEqual(['Q1']);
    const items = pages.get('Q1')!.items;
    expect(items[0].events[0].slug).toBe(`${day(12)}-e12`);
    // "2026" in the 2026-11-01 partition is that day, as data.ts serves it.
    expect(items.at(-1)!.events.find((e) => e.tracker === 'b')!.slug).toBe(`${day(1)}-x1`);
  });

  it('the SEO index lists exactly the entity pages, with their lastmod', () => {
    const index = buildSeoIndex(root, NOW);
    expect([...index.entityPages!.entries()]).toEqual([['Q1', { lastmod: day(12) }]]);
  });

  it('completes partition years like data.ts', () => {
    expect(partitionYear('2026', '2026-03-05.json')).toBe('Mar 5, 2026');
    expect(partitionYear('Mar 5', '2026-03-05.json')).toBe('Mar 5, 2026');
    expect(partitionYear('Mar 5, 2025', '2026-03-05.json')).toBe('Mar 5, 2025');
  });
});

describe('real data: every event link points at an event page that exists', () => {
  it('matches the slugs of src/pages/[tracker]/events/[...slug].astro', () => {
    const pages = [...getEntityPages().values()];
    expect(pages.length).toBeGreaterThan(0);
    const linked = new Map<string, Set<string>>();
    for (const p of pages) {
      for (const item of p.items) {
        for (const e of item.events) {
          if (!linked.has(e.tracker)) linked.set(e.tracker, new Set());
          linked.get(e.tracker)!.add(e.slug);
        }
      }
    }
    const configs = new Map(loadAllTrackers().map((t) => [t.slug, t]));
    const missing: string[] = [];
    for (const [slug, slugs] of linked) {
      const cfg = configs.get(slug)!;
      const real = new Set(
        flattenTimelineEvents(loadTrackerData(slug, cfg.eraLabel).timeline).map((ev) => eventToSlug(ev.resolvedDate, ev.id)),
      );
      for (const s of slugs) if (!real.has(s)) missing.push(`${slug}/events/${s}`);
    }
    expect(missing).toEqual([]);
  }, 120_000);
});
