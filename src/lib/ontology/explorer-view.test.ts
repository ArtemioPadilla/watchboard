import { describe, expect, it } from 'vitest';
import type { ExplorerArc, ExplorerNeighbour, ExplorerNodeFile, SearchEntry } from './explorer';
import {
  arcLayout,
  arcsForNode,
  availableFilters,
  decodeExplorerState,
  DEFAULT_STATE,
  egoLayout,
  encodeExplorerState,
  entityPagePath,
  eventPagePath,
  explorerPagePath,
  explorerUrl,
  filterEvents,
  filterNeighbours,
  groupNeighbours,
  isNavigation,
  labelIn,
  labelIsEnglish,
  nodeDataPath,
  parseNodeRef,
  periodStart,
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
    const full: ExplorerState = { node: { k: 'h', id: 'hp_20261203_de9419' }, view: 'arcs', topic: 'armed-conflict', type: 'conflict', period: '90d', arc: 'somalia-conflict/somalia-helicopter-crash-13-dead-dec-11' };
    expect(decodeExplorerState(encodeExplorerState(full))).toEqual(full);
    expect(decodeExplorerState(encodeExplorerState(DEFAULT_STATE))).toEqual(DEFAULT_STATE);
    expect(encodeExplorerState(DEFAULT_STATE).toString()).toBe('');
  });

  it('ignores unknown or invalid values without throwing', () => {
    expect(decodeExplorerState('?node=x:Q1&view=globe&period=5y&topic=Bad Topic&type=<b>&arc=%%%')).toEqual(DEFAULT_STATE);
    expect(parseNodeRef('e:Q30')).toEqual({ k: 'e', id: 'Q30' });
    expect(parseNodeRef('e:../../etc')).toBeUndefined();
    expect(parseNodeRef('t:')).toBeUndefined();
  });

  it('keeps other query keys and writes the node readably', () => {
    const url = explorerUrl({ ...DEFAULT_STATE, node: { k: 'e', id: 'Q30' }, period: '30d' }, { pathname: '/graph/', search: '?utm_source=x&node=t:old', hash: '#top' });
    expect(url).toBe('/graph/?utm_source=x&node=e:Q30&period=30d#top');
    expect(decodeExplorerState(url.slice(url.indexOf('?'), url.indexOf('#')))).toMatchObject({ node: { k: 'e', id: 'Q30' }, period: '30d' });
  });

  it('a new node or view is a navigation, a filter is not', () => {
    const a: ExplorerState = { ...DEFAULT_STATE, node: { k: 'e', id: 'Q30' } };
    expect(isNavigation(a, { ...a, node: { k: 'e', id: 'Q794' } })).toBe(true);
    expect(isNavigation(a, { ...a, view: 'list' })).toBe(true);
    expect(isNavigation(a, { ...a, topic: 'nuclear' })).toBe(false);
    expect(isNavigation(a, { ...a, period: '1y' })).toBe(false);
  });
});

const nb = (k: 'e' | 't' | 'h', id: string, w: number, last?: string, topics?: string[]): ExplorerNeighbour => ({ k, id, l: id, w, ev: {}, ...(last ? { last } : {}), ...(topics ? { topics } : {}) });

const file: ExplorerNodeFile = {
  node: { k: 'e', id: 'Q794', l: 'Iran', topics: ['nuclear'], counts: { events: 3, trackers: 2, happenings: 1 }, page: true },
  neighbours: [nb('t', 'iran-conflict', 10, '2026-12-15'), nb('t', 'iran-history', 3, '2024-01-01'), nb('e', 'Q30', 7, '2026-12-01', ['us-politics']), nb('h', 'hp_1', 2, '2026-11-01', ['nuclear'])],
  events: [
    { tr: 'iran-conflict', id: 'a', d: '2026-12-15', ti: 'A', tier: 2, ty: 'conflict.assault' },
    { tr: 'iran-history', id: 'b', d: '2025-06-01', ti: 'B', tier: 1, ty: 'diplomacy.talks' },
    { tr: 'iran-conflict', id: 'c', d: null, ti: 'C', tier: null, ty: 'other' },
  ],
  months: { '2025-06': 1, '2026-12': 1 },
  trackers: { 'iran-conflict': { n: 'Iran Conflict', topics: ['nuclear', 'armed-conflict'] }, 'iran-history': { n: 'Iran History', topics: ['history'] } },
  arcs: [],
};

describe('filters', () => {
  it('period start counts back from the data date', () => {
    expect(periodStart('all', '2026-12-20')).toBeNull();
    expect(periodStart('30d', '2026-12-20')).toBe('2026-11-20');
    expect(periodStart('1y', '2026-12-20')).toBe('2025-12-20');
  });

  it('topic reads a tracker’s topics from the file map and an entity’s own', () => {
    expect(filterNeighbours(file, { topic: 'nuclear', period: 'all' }, '2026-12-20').map((n) => n.id)).toEqual(['iran-conflict', 'hp_1']);
    expect(filterNeighbours(file, { topic: 'us-politics', period: 'all' }, '2026-12-20').map((n) => n.id)).toEqual(['Q30']);
  });

  it('period hides neighbours and events with no evidence in it', () => {
    expect(filterNeighbours(file, { period: '30d' }, '2026-12-20').map((n) => n.id)).toEqual(['iran-conflict', 'Q30']);
    expect(filterEvents(file, { period: '30d' }, '2026-12-20').map((e) => e.id)).toEqual(['a']);
    expect(filterEvents(file, { period: 'all' }, '2026-12-20')).toHaveLength(3);
  });

  it('type filters by group, topic by the event’s tracker', () => {
    expect(filterEvents(file, { type: 'diplomacy', period: 'all' }, '2026-12-20').map((e) => e.id)).toEqual(['b']);
    expect(filterEvents(file, { topic: 'armed-conflict', period: 'all' }, '2026-12-20').map((e) => e.id)).toEqual(['a', 'c']);
  });

  it('offers only the topics and types the file has', () => {
    expect(availableFilters(file)).toEqual({ topics: ['armed-conflict', 'history', 'nuclear', 'us-politics'], types: ['conflict', 'diplomacy', 'other'] });
  });

  it('groups trackers, entities, happenings, strongest first', () => {
    expect(groupNeighbours(file.neighbours).map((g) => [g.k, g.items.map((n) => n.id)])).toEqual([
      ['t', ['iran-conflict', 'iran-history']],
      ['e', ['Q30']],
      ['h', ['hp_1']],
    ]);
  });
});

describe('ego layout', () => {
  const list = Array.from({ length: 20 }, (_, i) => nb(i % 3 === 0 ? 't' : i % 3 === 1 ? 'e' : 'h', `n${i}`, 20 - i));
  it('is deterministic and stays inside the canvas', () => {
    const a = egoLayout(list, 720, 520);
    expect(egoLayout(list, 720, 520)).toEqual(a);
    expect(a).toHaveLength(20);
    for (const p of a) {
      expect(p.x).toBeGreaterThan(p.r);
      expect(p.x).toBeLessThan(720 - p.r);
      expect(p.y).toBeGreaterThan(p.r);
      expect(p.y).toBeLessThan(520 - p.r);
    }
  });

  it('draws stronger evidence closer to the centre and larger', () => {
    const two = egoLayout([nb('t', 'strong', 100), nb('t', 'weak', 1), nb('t', 'strong2', 100), nb('t', 'weak2', 1)], 720, 520);
    const dist = (id: string) => {
      const p = two.find((x) => x.n.id === id)!;
      return Math.hypot((p.x - 360) / 220, (p.y - 260) / 216);
    };
    expect(dist('strong')).toBeLessThan(dist('weak'));
    expect(two.find((x) => x.n.id === 'strong')!.r).toBeGreaterThan(two.find((x) => x.n.id === 'weak')!.r);
    expect(egoLayout([], 720, 520)).toEqual([]);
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
    expect(eventPagePath('iran-conflict', '2026-12-15-a', '/base')).toBe('/base/iran-conflict/events/2026-12-15-a/');
    expect(explorerPagePath('es', '/', { k: 'e', id: 'Q30' })).toBe('/es/graph/?node=e:Q30');
    expect(explorerPagePath('fr', '/')).toBe('/graph/');
    expect(nodeDataPath({ k: 'h', id: 'hp_1' })).toBe('/api/v1/graph/explorer/nodes/h/hp_1.json');
  });
});
