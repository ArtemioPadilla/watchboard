import { describe, expect, it } from 'vitest';
import type { ExplorerArc, ExplorerNeighbour, SearchEntry } from './explorer';
import {
  arcLayout,
  arcsForNode,
  decodeExplorerState,
  nodePage,
  throughSubjects,
  DEFAULT_STATE,
  encodeExplorerState,
  entityPagePath,
  eventsDataPath,
  eventText,
  explorerPagePath,
  explorerUrl,
  groupNeighbours,
  isNavigation,
  labelIn,
  labelIsEnglish,
  nodeDataPath,
  parseNodeRef,
  periodStart,
  rowsDataPath,
  searchKey,
  searchNodes,
  timelineBins,
  trackerPagePath,
  type ExplorerState,
} from './explorer-view';

const nodes: SearchEntry[] = [
  { k: 'e', id: 'Q30', l: 'United States', L: { es: 'Estados Unidos', fr: 'États-Unis' }, n: ['usa', 'us of america', 'eeuu'], s: 'state', w: 6000 },
  { k: 'e', id: 'Q794', l: 'Iran', L: { es: 'Irán', pt: 'Irão' }, n: ['islamic republic of iran'], s: 'state', w: 2400 },
  { k: 't', id: 'iran-conflict', l: 'Iran Conflict', L: { es: 'Conflicto en Irán' }, w: 900 },
  { k: 't', id: 'iran-history', l: 'Iran History', w: 300 },
  { k: 'e', id: 'Q1', l: 'Iranshahr', s: 'place', w: 1 },
];

describe('search', () => {
  it('folds accents, case, dots and leading articles', () => {
    expect(searchKey('  Irán ')).toBe('iran');
    expect(searchKey('the U.S.A.')).toBe('usa');
    expect(searchKey('Los Estados Unidos')).toBe('estados unidos');
    expect(searchKey("Côte d'Ivoire")).toBe('cote divoire');
  });

  it('finds a node by a label in another language or an alias', () => {
    expect(searchNodes(nodes, 'irán', 'en')[0].entry.id).toBe('Q794');
    expect(searchNodes(nodes, 'irão', 'pt')[0].entry.id).toBe('Q794');
    expect(searchNodes(nodes, 'EE.UU.', 'es')[0].entry.id).toBe('Q30');
    expect(searchNodes(nodes, 'United States of America', 'en')).toEqual([]);
    expect(searchNodes(nodes, 'us of america', 'en')[0].entry.id).toBe('Q30');
  });

  it('ranks an exact name over a prefix, a prefix over a word, then weight', () => {
    const ids = searchNodes(nodes, 'iran', 'en').map((h) => h.entry.id);
    expect(ids[0]).toBe('Q794');
    expect(ids.slice(1, 3)).toEqual(['iran-conflict', 'iran-history']);
    expect(ids).toContain('Q1');
    expect(searchNodes(nodes, 'conflict', 'en')[0].entry.id).toBe('iran-conflict');
  });

  it('needs two characters and caps the list', () => {
    expect(searchNodes(nodes, 'i', 'en')).toEqual([]);
    expect(searchNodes(nodes, 'ir', 'en', 2)).toHaveLength(2);
  });

  it('labels fall back to English and say so', () => {
    expect(labelIn(nodes[1], 'es')).toBe('Irán');
    expect(labelIn(nodes[3], 'es')).toBe('Iran History');
    expect(labelIsEnglish(nodes[3], 'es')).toBe(true);
    expect(labelIsEnglish(nodes[3], 'en')).toBe(false);
  });
});

describe('URL state (ADR-0001)', () => {
  it('every key written is read back', () => {
    const full: ExplorerState = { node: { k: 'h', id: 'hp_20261203_de9419' }, with: { k: 'e', id: 'Q159' }, view: 'arcs', topic: 'armed-conflict', type: 'conflict', period: '90d', arc: 'somalia-conflict/somalia-helicopter-crash-13-dead-dec-11', to: { k: 't', id: 'markets' }, depth: 3, more: ['e:Q30', 't:iran'], hide: ['place', 't'], pick: ['e:Q30', 't:markets'], span: '30d', date: '2026-06-24' };
    expect(decodeExplorerState(encodeExplorerState(full))).toEqual(full);
    expect(decodeExplorerState(encodeExplorerState(DEFAULT_STATE))).toEqual(DEFAULT_STATE);
    const whole: ExplorerState = { ...DEFAULT_STATE, group: 'e:Q96', with: { k: 'e', id: 'Q5771800' }, pick: ['e:Q159'] };
    expect(decodeExplorerState(encodeExplorerState(whole))).toEqual(whole);
    expect(encodeExplorerState(DEFAULT_STATE).toString()).toBe('');
  });

  it('ignores unknown or invalid values without throwing', () => {
    expect(decodeExplorerState('?node=x:Q1&view=globe&period=5y&topic=Bad Topic&type=<b>&arc=%%%&depth=9&more=x,../y&hide=all&to=h:hp_1')).toEqual(DEFAULT_STATE);
    expect(parseNodeRef('e:Q30')).toEqual({ k: 'e', id: 'Q30' });
    expect(parseNodeRef('e:../../etc')).toBeUndefined();
    expect(parseNodeRef('t:')).toBeUndefined();
  });

  it('keeps other query keys and writes the node readably', () => {
    const url = explorerUrl({ ...DEFAULT_STATE, node: { k: 'e', id: 'Q30' }, span: 'all', period: '30d' }, { pathname: '/graph/', search: '?utm_source=x&node=t:old', hash: '#top' });
    expect(url).toBe('/graph/?utm_source=x&node=e:Q30&period=30d#top');
    expect(decodeExplorerState(url.slice(url.indexOf('?'), url.indexOf('#')))).toMatchObject({ node: { k: 'e', id: 'Q30' }, period: '30d' });
  });

  it('a new node or view is a navigation, a filter is not', () => {
    const a: ExplorerState = { ...DEFAULT_STATE, node: { k: 'e', id: 'Q30' } };
    expect(isNavigation(a, { ...a, node: { k: 'e', id: 'Q794' } })).toBe(true);
    expect(isNavigation(a, { ...a, view: 'list' })).toBe(true);
    expect(isNavigation(a, { ...a, with: { k: 'e', id: 'Q794' } })).toBe(true);
    expect(isNavigation(a, { ...a, to: { k: 'e', id: 'Q794' } })).toBe(true);
    expect(isNavigation(a, { ...a, topic: 'nuclear' })).toBe(false);
    // In the whole graph a region or a subject is a place to go.
    expect(isNavigation(DEFAULT_STATE, { ...DEFAULT_STATE, topic: 'nuclear' })).toBe(true);
    expect(isNavigation(DEFAULT_STATE, { ...DEFAULT_STATE, group: 'e:Q96' })).toBe(true);
    expect(isNavigation(DEFAULT_STATE, { ...DEFAULT_STATE, pick: ['e:Q96'] })).toBe(false);
    expect(isNavigation(a, { ...a, depth: 3, hide: ['place'], more: ['e:Q794'] })).toBe(false);
    expect(isNavigation(a, { ...a, period: '1y' })).toBe(false);
  });
});

const nb = (k: 'e' | 't' | 'h', id: string, w: number, s?: string): ExplorerNeighbour => ({ k, id, l: id, w, ev: {}, ...(s ? { s } : {}) });

describe('filters', () => {
  it('period start counts back from the data date', () => {
    expect(periodStart('all', '2026-12-20')).toBeNull();
    expect(periodStart('30d', '2026-12-20')).toBe('2026-11-20');
    expect(periodStart('1y', '2026-12-20')).toBe('2025-12-20');
  });
});

describe('the list of every connection', () => {
  const list = [
    ...['t1', 't2', 't3', 't4', 't5'].map((id, i) => nb('t', id, 50 - i)),
    nb('e', 'usa', 900, 'state'), nb('e', 'madrid', 300, 'place'), nb('e', 'fifa', 40, 'organization'),
    nb('e', 'artist', 5, 'person'), nb('e', 'rival', 90, 'person'), nb('e', 'passer-by', 1, 'person'),
    nb('h', 'hp', 2),
  ];

  it('the whole list goes people, groups, topics, places, facts', () => {
    expect(groupNeighbours(list).map((g) => [g.group, g.items[0].id])).toEqual([['person', 'rival'], ['group', 'fifa'], ['t', 't1'], ['place', 'usa'], ['h', 'hp']]);
  });
});

describe('timeline strip', () => {
  it('months for a recent story, with every month in between', () => {
    const t = timelineBins({ '2026-10': 2, '2026-12': 5 }, '2026-12-20');
    expect(t.unit).toBe('month');
    expect(t.bins.map((b) => b.key)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(t.max).toBe(5);
    expect(t.earlier).toBe(0);
  });

  it('a few old outliers do not stretch a recent strip', () => {
    const t = timelineBins({ '1943-11': 1, '2026-11': 40, '2026-12': 60 }, '2026-12-20');
    expect(t.unit).toBe('month');
    expect(t.bins[0].key).toBe('2026-11');
    expect(t.earlier).toBe(1);
  });

  it('years for history', () => {
    const t = timelineBins({ '1910-11': 10, '1917-02': 5, '2018-12': 1 }, '2026-12-20');
    expect(t.unit).toBe('year');
    expect(t.bins.map((b) => b.key)).toEqual(['1910', '1917', '2018']);
    const dense = timelineBins({ '2000-01': 3, '2010-01': 4 }, '2026-12-20');
    expect(dense.bins).toHaveLength(27);
  });

  it('empty months give no bins', () => {
    expect(timelineBins({}, '2026-12-20').bins).toEqual([]);
  });
});

const arc: ExplorerArc = {
  id: 'somalia-conflict/crash',
  trackers: ['somalia-conflict', 'uganda'],
  start: '2026-12-11',
  end: '2026-12-12',
  steps: [
    { tr: 'somalia-conflict', e: 'crash', d: '2026-12-11', ti: 'Thirteen killed in helicopter crash' },
    { tr: 'uganda', e: 'withdraw', d: '2026-12-12', ti: 'Uganda to withdraw air crew after crash', link: { kind: 'respondsTo', to: 'somalia-conflict/crash' } },
    { tr: 'uganda', e: 'more', d: '2026-12-12', ti: 'More', link: { kind: 'thread', to: 'uganda/withdraw' } },
  ],
};

describe('story arcs', () => {
  it('one lane per tracker, steps on a time axis, links to the step followed', () => {
    const l = arcLayout(arc, 720);
    expect(l.lanes).toEqual(['somalia-conflict', 'uganda']);
    expect(l.points[0].x).toBe(24);
    expect(l.points[1].x).toBe(696);
    // Same day, same lane: nudged apart, kept inside the canvas.
    expect(l.points[2].x).not.toBe(l.points[1].x);
    expect(l.points[2].x).toBeLessThanOrEqual(696);
    expect(l.links).toEqual([
      { from: 0, to: 1, kind: 'respondsTo' },
      { from: 1, to: 2, kind: 'thread' },
    ]);
    expect(l.ticks.map((t) => t.anchor)).toEqual(['start', 'end']);
  });

  it('a node sees only its arcs; no node sees them all', () => {
    expect(arcsForNode([arc], ['somalia-conflict/crash'])).toEqual([arc]);
    expect(arcsForNode([arc], [])).toEqual([]);
    expect(arcsForNode([arc], undefined)).toEqual([arc]);
  });
});

describe('links', () => {
  it('keep the locale where the page exists in it', () => {
    expect(trackerPagePath('iran-conflict', 'fr', '/')).toBe('/fr/iran-conflict/');
    expect(entityPagePath('Q30', 'es')).toBe('/es/entity/Q30/');
    expect(entityPagePath('Q30', 'pt')).toBe('/entity/Q30/');
    expect(explorerPagePath('es', '/', { k: 'e', id: 'Q30' })).toBe('/es/graph/?node=e:Q30');
    expect(explorerPagePath('fr', '/')).toBe('/graph/');
    expect(nodeDataPath({ k: 'h', id: 'hp_1' })).toBe('/api/v1/graph/explorer/nodes/h/hp_1.json');
  });

  it('an event in Spanish where it exists, in English and marked where it does not (plan 8.4)', () => {
    const e = { tr: 'gaza-war', p: '2026-12-15-a', ti: 'Truce holds' };
    expect(eventText({ ...e, te: 'La tregua se mantiene', es: 1 }, 'es')).toEqual({ title: 'La tregua se mantiene', href: '/es/gaza-war/events/2026-12-15-a/' });
    expect(eventText({ ...e, te: 'La tregua se mantiene' }, 'es')).toEqual({ title: 'La tregua se mantiene', href: '/gaza-war/events/2026-12-15-a/', hrefLang: 'en' });
    expect(eventText(e, 'es')).toEqual({ title: 'Truce holds', lang: 'en', href: '/gaza-war/events/2026-12-15-a/', hrefLang: 'en' });
    expect(eventText({ ...e, te: 'La tregua se mantiene', es: 1 }, 'en', '/base')).toEqual({ title: 'Truce holds', href: '/base/gaza-war/events/2026-12-15-a/' });
    expect(eventText({ tr: 'x', ti: 'No page' }, 'en')).toEqual({ title: 'No page' });
  });

  it('data files', () => {
    expect(rowsDataPath({ k: 'e', id: 'Q30' })).toBe('/api/v1/graph/explorer/rows/e/Q30.json');
    expect(eventsDataPath(3, '/base')).toBe('/base/api/v1/graph/explorer/events/3.json');
  });
});

describe('a topic about one name', () => {
  it('links that ask for the topic open the name, once', () => {
    const s = throughSubjects(decodeExplorerState('?node=t:mexico&with=t:gaza-war&pick=t:mexico,e:Q96,e:Q30'), { mexico: 'Q96' });
    expect(s).toMatchObject({ node: { k: 'e', id: 'Q96' }, with: { k: 't', id: 'gaza-war' }, pick: ['e:Q96', 'e:Q30'] });
    expect(throughSubjects(decodeExplorerState('?node=t:constructor'), {}).node).toEqual({ k: 't', id: 'constructor' });
  });
  it('and its page is the topic', () => {
    expect(nodePage({ k: 'e', id: 'Q96', page: true, topic: 'mexico' }, 'es')).toEqual({ href: '/es/mexico/', topic: true });
    expect(nodePage({ k: 'e', id: 'Q22686', page: true }, 'es')).toEqual({ href: '/es/entity/Q22686/', topic: false });
    expect(nodePage({ k: 'e', id: 'Q1' }, 'es')).toBeUndefined();
  });
});

describe('one screen (the network, 29 Dec 2026)', () => {
  const of = (q: string) => decodeExplorerState(new URLSearchParams(q));
  it('opens on the last week, and a link to a name on all there is of it, as before', () => {
    expect(of('').span).toBe('7d');
    expect(of('node=e:Q30').span).toBe('all');
    expect(of('node=e:Q30&span=7d').span).toBe('7d');
    expect(encodeExplorerState({ ...of('node=e:Q30'), span: '7d' }).get('span')).toBe('7d');
    expect(encodeExplorerState(of('node=e:Q30')).has('span')).toBe(false);
    expect(encodeExplorerState({ ...of(''), span: 'all' }).get('span')).toBe('all');
  });
  it('a tie between two names is a place to go, and needs both', () => {
    const tie = of('with=e:Q30&and=e:Q96');
    expect(tie.and).toEqual({ k: 'e', id: 'Q96' });
    expect(encodeExplorerState(tie).get('and')).toBe('e:Q96');
    expect(isNavigation(of('with=e:Q30'), tie)).toBe(true);
    expect(of('and=e:Q96').and).toBeUndefined();
  });
});
