import { describe, expect, it } from 'vitest';
import { buildGraph, type GraphInput } from './graph';
import {
  arcWorthShowing,
  buildExplorer,
  eventExploreNode,
  explorerArcs,
  explorerStarters,
  MAX_SEARCH_NAMES,
  monthCounts,
  searchNames,
  toExplorerArcs,
  topicsFromTrackers,
  type ExplorerEventInput,
} from './explorer';
import { evidenceText, exploreLinkLabel, formatDay, xs } from './explorer-i18n';
import { sanitizeRoles } from './explorer-node';

const input: GraphInput = {
  trackers: [
    { slug: 'iran-conflict', name: 'Iran Conflict', status: 'active', topics: ['nuclear', 'armed-conflict'], related: [{ slug: 'hormuz-crisis', relation: 'context' }] },
    { slug: 'hormuz-crisis', name: 'Hormuz Crisis', status: 'active', topics: ['shipping'], related: [] },
    { slug: 'yemen-conflict', name: 'Yemen Conflict', status: 'active', topics: ['armed-conflict'] },
    { slug: 'secret-draft', name: 'Draft', status: 'draft', topics: ['nuclear'] },
  ],
  topics: [
    { id: 'nuclear', label: { en: 'Nuclear', es: 'Nuclear' } },
    { id: 'armed-conflict', label: { en: 'Armed conflict', es: 'Conflicto armado' } },
    { id: 'shipping', label: { en: 'Shipping', es: 'Transporte marítimo' } },
  ],
  entities: [
    { id: 'Q794', kind: 'state', labels: { en: 'Iran', es: 'Irán', fr: 'Iran', pt: 'Irão' }, aliases: { en: ['Islamic Republic of Iran', 'IR'], es: ['República Islámica de Irán'] }, description: 'country in Western Asia' },
    { id: 'Q30', kind: 'state', labels: { en: 'United States', es: 'Estados Unidos' } },
    { id: 'Q5', kind: 'person', labels: { en: 'Ali Khamenei' } },
  ],
  eventEntities: {
    'iran-conflict': {
      a: { entities: ['Q794', 'Q30'] },
      b: { entities: ['Q794', 'Q30', 'Q5'] },
      c: { entities: ['Q794'] },
    },
    'hormuz-crisis': { h1: { entities: ['Q794', 'Q30'] } },
    'yemen-conflict': { y1: { entities: ['Q30'] } },
    'secret-draft': { d1: { entities: ['Q794', 'Q5'] } },
  },
  happenings: [
    {
      id: 'hp_1',
      date: '2026-12-10',
      title: 'Tankers hit mines in Hormuz',
      members: [
        { tracker: 'iran-conflict', event: 'b', date: '2026-12-10', title: 'Tankers hit mines' },
        { tracker: 'hormuz-crisis', event: 'h1', date: '2026-12-10', title: 'Mines hit tankers' },
      ],
    },
  ],
  relatedEvidence: [{ a: 'iran-conflict', b: 'hormuz-crisis', shared: 7 }],
  relations: [
    {
      type: 'respondsTo',
      from: { tracker: 'iran-conflict', event: 'c', date: '2026-12-12', title: 'Iran warns after mine strikes' },
      to: { tracker: 'iran-conflict', event: 'b', date: '2026-12-10', title: 'Tankers hit mines' },
    },
  ],
};

const ev = (tracker: string, id: string, date: string | null, extra: Partial<ExplorerEventInput> = {}): [string, ExplorerEventInput] => [
  `${tracker}/${id}`,
  { tracker, id, date, title: `${tracker} ${id}`, tier: 2, typeId: 'conflict.assault', ...extra },
];
const events = new Map<string, ExplorerEventInput>([
  ev('iran-conflict', 'a', '2026-11-01'),
  ev('iran-conflict', 'b', '2026-12-10', { happening: 'hp_1', tier: 1 }),
  ev('iran-conflict', 'c', '2026-12-12', { unverified: true, typeId: 'diplomacy.statement' }),
  ev('iran-conflict', 'old', null),
  ev('hormuz-crisis', 'h1', '2026-12-10', { happening: 'hp_1' }),
  ev('yemen-conflict', 'y1', '2026-12-01'),
  ev('secret-draft', 'd1', '2026-12-01'),
]);

const graph = buildGraph(input);
const arcEvents = [...events.values()].map((e) => ({ tracker: e.tracker, id: e.id, date: e.date, title: e.title, ...(e.happening ? { happening: e.happening } : {}) }));
const arcs = toExplorerArcs(explorerArcs(arcEvents, graph.relations, '2026-12-20'), (t, id) => !!events.get(`${t}/${id}`)?.date);

const out = buildExplorer({
  input,
  graph,
  events,
  entityPages: new Set(['Q794']),
  arcs,
  typeGroups: [{ id: 'conflict', label: { en: 'Conflict' } }],
  trackerNamesEs: { 'iran-conflict': 'Conflicto en Irán' },
  roles: (id) => (id === 'Q5' ? [{ role: 'Supreme Leader of Iran', since: '1989-06-04' }] : []),
  asOf: '2026-12-20',
});
const node = (k: string, id: string) => out.nodes.find((n) => n.kind === k && n.id === id)!.file;

describe('search index', () => {
  it('lists entities and trackers, never drafts, with every language’s names', () => {
    expect(out.search.nodes.map((n) => `${n.k}:${n.id}`).sort()).toEqual(['e:Q30', 'e:Q5', 'e:Q794', 't:hormuz-crisis', 't:iran-conflict', 't:yemen-conflict']);
    const iran = out.search.nodes.find((n) => n.id === 'Q794')!;
    expect(iran.L).toEqual({ es: 'Irán', pt: 'Irão' });
    expect(iran.n).toEqual(['islamic republic of iran', 'republica islamica de iran']);
    expect(out.search.nodes.find((n) => n.id === 'iran-conflict')!.L).toEqual({ es: 'Conflicto en Irán' });
  });

  it('search names drop duplicates, two-letter codes and stop at the cap', () => {
    expect(searchNames('Iran', undefined, ['IRAN', 'Irán', 'IR', 'the Iran', undefined])).toBeUndefined();
    const many = searchNames('X', undefined, Array.from({ length: 40 }, (_, i) => `name ${i}`))!;
    expect(many).toHaveLength(MAX_SEARCH_NAMES);
  });

  it('only topics trackers carry', () => {
    expect(out.index.topics.map((t) => t.id).sort()).toEqual(['armed-conflict', 'nuclear', 'shipping']);
  });
});

describe('entity node', () => {
  const iran = node('e', 'Q794');
  it('neighbours ranked by events in common, with the evidence', () => {
    const entities = iran.neighbours.filter((n) => n.k === 'e');
    expect(entities.map((n) => [n.id, n.ev.events])).toEqual([
      ['Q30', 3],
      ['Q5', 1],
    ]);
    expect(entities[0].last).toBe('2026-12-10');
    const trackers = iran.neighbours.filter((n) => n.k === 't');
    expect(trackers.map((n) => [n.id, n.ev.events, n.last])).toEqual([
      ['iran-conflict', 3, '2026-12-12'],
      ['hormuz-crisis', 1, '2026-12-10'],
    ]);
    expect(iran.neighbours.filter((n) => n.k === 'h').map((n) => [n.id, n.ev.trackers])).toEqual([['hp_1', 2]]);
  });

  it('drafts give it nothing', () => {
    expect(iran.events.some((e) => e.tr === 'secret-draft')).toBe(false);
    expect(iran.neighbours.some((n) => n.id === 'secret-draft')).toBe(false);
  });

  it('latest events newest first, with tier, type, unverified mark, page slug and arc', () => {
    // Same day: by tracker, then id.
    expect(iran.events.map((e) => e.id)).toEqual(['c', 'h1', 'b', 'a']);
    const c = iran.events[0];
    expect(c).toMatchObject({ tr: 'iran-conflict', d: '2026-12-12', tier: 2, ty: 'diplomacy.statement', u: 1, p: '2026-12-12-c' });
    expect(c.a).toBeDefined();
    expect(iran.arcs).toContain(c.a);
    expect(iran.months).toEqual({ '2026-11': 1, '2026-12': 3 });
  });

  it('carries its page, its topics and the trackers it mentions', () => {
    expect(iran.node).toMatchObject({ k: 'e', page: true, desc: 'country in Western Asia', counts: { events: 4, trackers: 2 } });
    // Weighted by the trackers' events, ties alphabetical.
    expect(iran.node.topics).toEqual(['armed-conflict', 'nuclear', 'shipping']);
    expect(iran.trackers['iran-conflict']).toEqual({ n: 'Iran Conflict', es: 'Conflicto en Irán', topics: ['nuclear', 'armed-conflict'] });
    expect(node('e', 'Q30').node.page).toBe(false);
  });

  it('current roles only from the provider', () => {
    expect(node('e', 'Q5').node.roles).toEqual([{ role: 'Supreme Leader of Iran', since: '1989-06-04' }]);
    expect(iran.node.roles).toBeUndefined();
  });
});

describe('tracker and happening nodes', () => {
  it('a tracker’s related trackers carry relation and evidence; topics ride in the file map', () => {
    const t = node('t', 'iran-conflict');
    const hormuz = t.neighbours.find((n) => n.k === 't' && n.id === 'hormuz-crisis')!;
    expect(hormuz.ev).toEqual({ relation: 'context', sharedArticles: 7, sharedHappenings: 1 });
    expect(hormuz.topics).toBeUndefined();
    expect(t.trackers['hormuz-crisis'].topics).toEqual(['shipping']);
    expect(t.events.map((e) => e.id)).toEqual(['c', 'b', 'a', 'old']);
    expect(t.events[3].p).toBeUndefined();
  });

  it('a tracker that shares happenings without a related link still shows up', () => {
    const h = node('t', 'hormuz-crisis');
    expect(h.neighbours.find((n) => n.k === 't')).toMatchObject({ id: 'iran-conflict', ev: { sharedHappenings: 1 } });
  });

  it('a happening lists its trackers, entities and member events', () => {
    const h = node('h', 'hp_1');
    expect(h.node).toMatchObject({ k: 'h', date: '2026-12-10', counts: { events: 2, trackers: 2 } });
    expect(h.neighbours.filter((n) => n.k === 't').map((n) => n.id).sort()).toEqual(['hormuz-crisis', 'iran-conflict']);
    expect(h.neighbours.filter((n) => n.k === 'e').map((n) => n.id)).toEqual(['Q794', 'Q30', 'Q5']);
    expect(h.events.map((e) => e.id).sort()).toEqual(['b', 'h1']);
  });
});

describe('arcs', () => {
  it('keeps arcs with a typed relation and links the event pages', () => {
    expect(arcs).toHaveLength(1);
    expect(arcs[0].steps.map((s) => s.e)).toContain('c');
    expect(arcs[0].steps.find((s) => s.e === 'c')).toMatchObject({ link: { kind: 'respondsTo', to: 'iran-conflict/b' }, p: '2026-12-12-c' });
  });

  it('a shared happening alone is not a story', () => {
    expect(arcWorthShowing({ steps: [{ tracker: 'a', event: '1', date: '2026-01-01', title: '' }, { tracker: 'b', event: '2', date: '2026-01-01', title: '', link: { kind: 'happening', to: 'a/1' } }] })).toBe(false);
    expect(
      arcWorthShowing({
        steps: [
          { tracker: 'a', event: '1', date: '2026-01-01', title: '' },
          { tracker: 'b', event: '2', date: '2026-01-01', title: '', link: { kind: 'happening', to: 'a/1' } },
          { tracker: 'b', event: '3', date: '2026-01-03', title: '', link: { kind: 'thread', to: 'b/2' } },
        ],
      }),
    ).toBe(true);
  });

  it('finds an arc whose relation is older than the 30-day window of today', () => {
    const old = explorerArcs(
      arcEvents.map((e) => ({ ...e, date: e.date ? e.date.replace('2026-12', '2026-03') : null })),
      graph.relations.map((r) => ({ ...r, from: { ...r.from, date: '2026-03-12' }, to: { ...r.to, date: '2026-03-10' } })),
      '2026-12-20',
    );
    expect(old).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('month counts skip undated events', () => {
    expect(monthCounts(['2026-12-01', null, '2026-12-03', '2025-01-01', 'Dec 2026'])).toEqual({ '2025-01': 1, '2026-12': 2 });
  });

  it('topics follow the trackers’ weight', () => {
    const topics = new Map([['a', ['x', 'y']], ['b', ['y']]]);
    expect(topicsFromTrackers(new Map([['a', 1], ['b', 5]]), (s) => topics.get(s) ?? [])).toEqual(['y', 'x']);
  });

  it('starters: entities with a page by kind quota, then connected trackers', () => {
    expect(explorerStarters(graph, input, new Set(['Q794', 'Q5'])).map((s) => `${s.k}:${s.id}`)).toEqual(['e:Q794', 'e:Q5', 't:iran-conflict', 't:hormuz-crisis', 't:yemen-conflict']);
  });

  it('an event page explores its happening, else its first actor, else its tracker', () => {
    expect(eventExploreNode(graph, 'iran-conflict', 'b')).toEqual({ k: 'h', id: 'hp_1' });
    expect(eventExploreNode(graph, 'iran-conflict', 'a', ['Q794'])).toEqual({ k: 'e', id: 'Q794' });
    expect(eventExploreNode(graph, 'iran-conflict', 'a')).toEqual({ k: 't', id: 'iran-conflict' });
  });

  it('roles from the provider are sanitised', () => {
    expect(sanitizeRoles([{ role: ' President ', since: '2024-10', sourceUrl: 'javascript:alert(1)' }, { role: '' }, null, 'x'])).toEqual([{ role: 'President', since: '2024-10' }]);
    expect(sanitizeRoles({ role: 'x' })).toEqual([]);
  });
});

describe('strings', () => {
  it('evidence in words, per locale', () => {
    expect(evidenceText({ k: 't', ev: { relation: 'context', sharedArticles: 7, sharedHappenings: 1 } }, 't', 'en')).toBe('context · 7 articles cited by both · 1 shared event');
    expect(evidenceText({ k: 't', ev: { events: 3 } }, 'e', 'es')).toBe('3 eventos en este tracker');
    expect(evidenceText({ k: 'e', ev: { events: 1 } }, 'e', 'en')).toBe('1 event in common');
    expect(evidenceText({ k: 'h', ev: { trackers: 2, link: 'respondsTo' } }, 'h', 'en')).toBe('responds to · told by 2 trackers');
    expect(evidenceText({ k: 'e', ev: {} }, 'h', 'en')).toBe('named in this event');
  });

  it('fr/pt fall back to English inside the explorer but not on the entry link', () => {
    expect(xs('title', 'fr')).toBe('Explore connections');
    expect(xs('counts', 'es', { events: 3, trackers: 2, happenings: 1 })).toBe('3 eventos · 2 trackers · 1 hechos compartidos');
    expect(exploreLinkLabel('pt')).toBe('Explorar conexões');
    expect(formatDay('2026-12-12', 'en')).toBe('Dec 12, 2026');
    expect(formatDay('1917', 'es')).toBe('1917');
  });
});
