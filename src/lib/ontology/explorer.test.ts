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
  namesTopic,
  searchNames,
  toExplorerArcs,
  type ExplorerEventInput,
} from './explorer';
import { evidenceText, exploreLinkLabel, formatDay, formatRowDay, stepsText, xs } from './explorer-i18n';
import { countedNeighbours, matchingRows, rowsWith } from './explorer-view';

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
    { id: 'Q794', kind: 'state', labels: { en: 'Iran', es: 'Irán', fr: 'Iran', pt: 'Irão' }, aliases: { en: ['Islamic Republic of Iran', 'IR'], es: ['República Islámica de Irán'] }, description: 'country in Western Asia', descriptionEs: 'país de Asia occidental' },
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
  ev('iran-conflict', 'c', '2026-12-12', { unverified: true, typeId: 'diplomacy.statement', titleEs: 'Irán advierte', esPage: true, urls: ['a.com/warning'] }),
  ev('iran-conflict', 'old', null),
  ev('hormuz-crisis', 'h1', '2026-12-10', { happening: 'hp_1' }),
  ev('hormuz-crisis', 'h2', '2026-12-12', { urls: ['a.com/warning'] }),
  ev('yemen-conflict', 'y1', '2026-12-01'),
  ev('secret-draft', 'd1', '2026-12-01'),
]);

const graph = buildGraph(input);
const arcEvents = [...events.values()].map((e) => ({ tracker: e.tracker, id: e.id, date: e.date, title: e.title, ...(e.happening ? { happening: e.happening } : {}) }));
const arcs = toExplorerArcs(explorerArcs(arcEvents, graph.relations, '2026-12-20'), events);

const out = buildExplorer({
  input,
  graph,
  events,
  entityPages: new Set(['Q794']),
  arcs,
  typeGroups: [{ id: 'conflict', label: { en: 'Conflict' } }],
  trackerNamesEs: { 'iran-conflict': 'Conflicto en Irán' },
  offices: (id) => (id === 'Q5' ? [{ en: 'Head of state, Iran, since Jun 4, 1989', es: 'Jefatura de Estado, Irán, desde el 4 jun 1989' }] : []),
  toSpanish: (s) => (s === 'Tankers hit mines in Hormuz' ? 'Petroleros chocan con minas en Ormuz' : undefined),
  asOf: '2026-12-20',
});
const node = (k: string, id: string) => out.nodes.find((n) => n.kind === k && n.id === id)!.file;
const rowsOf = (k: string, id: string) => out.rows.find((n) => n.kind === k && n.id === id)!.file;
const topicsOf = (slug: string) => out.index.trackers[slug].topics;
const idsOf = (rows: Array<[number, ...unknown[]]>) => rows.map(([n]) => out.events[n].id);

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
    // Inside a longer name it is found all the same; a nickname of one word stays.
    expect(searchNames('Trump', undefined, ['Trump Presidencies', 'Donald Trump Presidencies', 'Potus', 'Potus 47'])).toEqual(['donald trump presidencies', 'potus', 'potus 47']);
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
    const trackers = iran.neighbours.filter((n) => n.k === 't');
    expect(trackers.map((n) => [n.id, n.ev.events])).toEqual([
      ['iran-conflict', 3],
      ['hormuz-crisis', 1],
    ]);
    expect(iran.neighbours.filter((n) => n.k === 'h').map((n) => [n.id, n.L?.es, n.ev.trackers])).toEqual([['hp_1', 'Petroleros chocan con minas en Ormuz', 2]]);
  });

  it('drafts give it nothing', () => {
    expect(iran.events.some((e) => e.tr === 'secret-draft')).toBe(false);
    expect(iran.neighbours.some((n) => n.id === 'secret-draft')).toBe(false);
  });

  it('latest events newest first, with tier, type, unverified mark, page slug and arc', () => {
    // Same day: by tracker, then id.
    expect(iran.events.map((e) => e.id)).toEqual(['c', 'h1', 'b', 'a']);
    const c = iran.events[0];
    expect(c).toMatchObject({ tr: 'iran-conflict', d: '2026-12-12', tier: 2, ty: 'diplomacy.statement', u: 1, p: '2026-12-12-c', te: 'Irán advierte', es: 1 });
    expect(c.a).toBeDefined();
    expect(iran.arcs).toContain(c.a);
    expect(iran.months).toEqual({ '2026-11': 1, '2026-12': 3 });
  });

  it('carries its page, its topics and the trackers it mentions', () => {
    expect(iran.node).toMatchObject({ k: 'e', page: true, desc: { en: 'Country in Western Asia', es: 'País de Asia occidental' }, counts: { events: 4, trackers: 2 } });
    expect(iran.facets).toEqual({ topics: ['armed-conflict', 'nuclear', 'shipping'], types: ['conflict', 'diplomacy'] });
    expect(iran.trackers['iran-conflict']).toEqual({ n: 'Iran Conflict', es: 'Conflicto en Irán' });
    expect(node('e', 'Q30').node.page).toBe(false);
  });

  it('offices only from the statements', () => {
    expect(node('e', 'Q5').node.offices).toHaveLength(1);
    expect(iran.node.offices).toBeUndefined();
  });
});

describe('the events behind each connection (plan 8.2)', () => {
  it('a row for every event of the node, not only the ones in its file', () => {
    expect(idsOf(rowsOf('e', 'Q794').rows)).toEqual(['c', 'h1', 'b', 'a']);
    expect(rowsOf('e', 'Q794').rows).toHaveLength(node('e', 'Q794').node.counts.events);
  });

  it('as many as the number the connection shows', () => {
    for (const { kind, id, file } of out.nodes) {
      if (kind !== 'e') continue;
      const rows = rowsOf(kind, id);
      for (const n of file.neighbours) if (n.ev.events) expect(rowsWith(rows, rows.rows, n), `${id} ${n.id}`).toHaveLength(n.ev.events);
    }
  });

  it('two topics are tied by a fact both tell and by an article both cite', () => {
    const rows = rowsOf('t', 'iran-conflict');
    expect(idsOf(rowsWith(rows, rows.rows, { k: 't', id: 'hormuz-crisis' }))).toEqual(['c', 'b']);
    expect(idsOf(rowsWith(rows, rows.rows, { k: 'e', id: 'Q5' }))).toEqual(['b']);
  });

  it('filters look at every event, and count the connections over what is left', () => {
    const rows = rowsOf('e', 'Q794');
    const diplomacy = matchingRows(rows, { type: 'diplomacy', period: 'all' }, topicsOf, '2026-12-20');
    expect(idsOf(diplomacy)).toEqual(['c']);
    expect(countedNeighbours(node('e', 'Q794').neighbours, rows, diplomacy).map((n) => [n.id, n.ev.events])).toEqual([['iran-conflict', 1]]);
    expect(idsOf(matchingRows(rows, { topic: 'shipping', period: 'all' }, topicsOf, '2026-12-20'))).toEqual(['h1']);
    expect(idsOf(matchingRows(rows, { period: '30d' }, topicsOf, '2026-12-20'))).toEqual(['c', 'h1', 'b']);
    expect(matchingRows(rows, { type: 'legal', period: 'all' }, topicsOf, '2026-12-20')).toEqual([]);
  });
});

describe('what a topic is named after is not one of its connections', () => {
  const person = (en: string, aliases: string[] = []) => ({ kind: 'person', labels: { en }, aliases: { en: aliases } });
  it('by its whole name, or a person by the surname or a one-word alias', () => {
    expect(namesTopic(person('Bad Bunny'), { slug: 'bad-bunny', name: 'Bad Bunny' })).toBe(true);
    expect(namesTopic(person('Donald Trump'), { slug: 'trump-presidencies', name: 'Trump 45 & 47' })).toBe(true);
    expect(namesTopic(person('Andrés Manuel López Obrador', ['AMLO']), { slug: 'amlo-presidency', name: 'AMLO presidency' })).toBe(true);
    expect(namesTopic({ kind: 'state', labels: { en: 'Mexico' } }, { slug: 'mexico', name: 'Mexico' })).toBe(true);
  });
  it('not somebody the topic only follows, nor a country in a longer name', () => {
    expect(namesTopic(person('Benito Mussolini'), { slug: 'bad-bunny', name: 'Bad Bunny' })).toBe(false);
    expect(namesTopic({ kind: 'state', labels: { en: 'Iran' } }, { slug: 'iran-conflict', name: 'Iran Conflict' })).toBe(false);
  });
});

describe('tracker and happening nodes', () => {
  it('a tracker’s related trackers carry relation and evidence; topics ride in the index', () => {
    const t = node('t', 'iran-conflict');
    const hormuz = t.neighbours.find((n) => n.k === 't' && n.id === 'hormuz-crisis')!;
    expect(hormuz.ev).toEqual({ relation: 'context', sharedArticles: 7, sharedHappenings: 1 });
    expect(out.index.trackers['hormuz-crisis'].topics).toEqual(['shipping']);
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

  it('starters: entities with a page by kind quota, then connected trackers', () => {
    expect(explorerStarters(graph, input, new Set(['Q794', 'Q5'])).map((s) => `${s.k}:${s.id}`)).toEqual(['e:Q794', 'e:Q5', 't:iran-conflict', 't:hormuz-crisis', 't:yemen-conflict']);
  });

  it('an event page explores its happening, else its first actor, else its tracker', () => {
    expect(eventExploreNode(graph, 'iran-conflict', 'b')).toEqual({ k: 'h', id: 'hp_1' });
    expect(eventExploreNode(graph, 'iran-conflict', 'a', ['Q794'])).toEqual({ k: 'e', id: 'Q794' });
    expect(eventExploreNode(graph, 'iran-conflict', 'a')).toEqual({ k: 't', id: 'iran-conflict' });
  });
});

describe('strings', () => {
  it('evidence in words, per locale', () => {
    expect(evidenceText({ k: 't', ev: { relation: 'context', sharedArticles: 7, sharedHappenings: 1 } }, 't', 'en')).toBe('context · 7 articles cited by both · 1 shared fact');
    expect(evidenceText({ k: 't', ev: { events: 3 } }, 'e', 'es')).toBe('3 noticias en este tema');
    expect(evidenceText({ k: 'e', ev: { events: 1 } }, 'e', 'en')).toBe('1 news item in common');
    expect(evidenceText({ k: 'h', ev: { trackers: 2, link: 'respondsTo' } }, 'h', 'en')).toBe('responds to · told by 2 topics');
    expect(evidenceText({ k: 'e', ev: {} }, 'h', 'en')).toBe('named in this fact');
  });

  it('fr/pt fall back to English inside the explorer but not on the entry link', () => {
    expect(xs('title', 'fr')).toBe('The network');
    expect(xs('countsEntity', 'es', { events: 3, trackers: 2 })).toBe('3 noticias en 2 temas.');
    expect(stepsText(2, 'es')).toBe('a 2 pasos');
    expect(stepsText(1, 'en')).toBe('direct connection');
    expect(formatRowDay('2026-12-23', 'es', '2026-12-24')).toBe('23 dic');
    expect(formatRowDay('2025-12-23', 'en', '2026-12-24')).toBe('Dec 23, 2025');
    expect(exploreLinkLabel('pt')).toBe('Explorar conexões');
    expect(formatDay('2026-12-12', 'en')).toBe('Dec 12, 2026');
    expect(formatDay('1917', 'es')).toBe('1917');
  });
});
