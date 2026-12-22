import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Entity, EntityKind } from '../../src/lib/ontology/schemas';
import { existsSync, readFileSync } from 'node:fs';
import {
  ANCHOR_MAX_TRACKERS,
  anchorKey,
  parseAnchorOverrides,
  buildTitleMatcher,
  fold,
  isAnchorMention,
  selectAnchors,
  strongSurfaces,
  titleEntities,
  writtenCount,
  type AnchorTrackerStats,
} from './entity-anchors';
import { ANCHOR_OVERRIDES, loadEntityAnchors, ROOT } from './entity-anchors-node';
import { loadCatalog } from '../ontology/extract-entities';

const stats = (slug: string, events: number, counts: Record<string, number>, extra: Partial<AnchorTrackerStats> = {}): AnchorTrackerStats => ({
  slug,
  status: 'active',
  events,
  counts: new Map(Object.entries(counts)),
  ...extra,
});
const kinds = (m: Record<string, EntityKind>) => new Map(Object.entries(m));

describe('selectAnchors', () => {
  it('keeps a frequent person, group or place and drops countries', () => {
    const { bySlug } = selectAnchors(
      [stats('yemen-conflict', 100, { QH: 40, QYE: 60, QR: 20 })],
      kinds({ QH: 'armed_group', QYE: 'state', QR: 'place' }),
    );
    expect(bySlug.get('yemen-conflict')).toEqual(['QH', 'QR']);
  });

  it('needs ANCHOR_MIN_EVENTS events and ANCHOR_MIN_SHARE of the tracker', () => {
    const { bySlug } = selectAnchors(
      [stats('big', 1000, { QA: 99, QB: 100 }), stats('small', 20, { QC: 4 })],
      kinds({ QA: 'person', QB: 'person', QC: 'person' }),
    );
    expect(bySlug.get('big')).toEqual(['QB']);
    expect(bySlug.has('small')).toBe(false);
  });

  it(`an entity that is a focus of more than ${ANCHOR_MAX_TRACKERS} active trackers anchors none`, () => {
    const trackers = ['a', 'b', 'c', 'd'].map((s) => stats(s, 10, { QP: 5 }));
    expect(selectAnchors(trackers, kinds({ QP: 'person' })).bySlug.size).toBe(0);
    expect(selectAnchors(trackers.slice(0, 3), kinds({ QP: 'person' })).trackersOf.get('QP')).toEqual(['a', 'b', 'c']);
  });

  it('an entity most of whose events are elsewhere anchors nothing ("California")', () => {
    const { bySlug } = selectAnchors(
      [stats('quake', 10, { QC: 5 }), stats('other', 1000, { QC: 50 }, { status: 'archived' })],
      kinds({ QC: 'place' }),
    );
    expect(bySlug.size).toBe(0);
  });

  it('drafts count for nothing; archived trackers count for concentration but get no anchors', () => {
    const { bySlug } = selectAnchors(
      [stats('live', 10, { QX: 5 }), stats('old', 10, { QX: 5 }, { status: 'archived' }), stats('draft', 10, { QX: 500 }, { status: 'draft' })],
      kinds({ QX: 'person' }),
    );
    expect([...bySlug.keys()]).toEqual(['live']);
  });

  it('places do not anchor culture, science, space or economy trackers', () => {
    const { bySlug } = selectAnchors(
      [stats('bts', 100, { QLV: 40, QB: 90 }, { domain: 'culture' })],
      kinds({ QLV: 'place', QB: 'organization' }),
    );
    expect(bySlug.get('bts')).toEqual(['QB']);
  });

  it('drops a pair whose tracker never writes the entity\'s strong names', () => {
    const written = (slug: string, id: string) => (slug === 'paraguay' && id === 'QEPN' ? 0 : 10);
    const { bySlug, trackersOf } = selectAnchors(
      [stats('paraguay', 50, { QEPN: 18 }), stats('pena-nieto', 50, { QEPN: 40 })],
      kinds({ QEPN: 'person' }),
      written,
    );
    expect(bySlug.has('paraguay')).toBe(false);
    expect(trackersOf.get('QEPN')).toEqual(['pena-nieto']);
  });
});

const entity = (e: Partial<Entity> & Pick<Entity, 'id' | 'kind' | 'labels'>): Entity => ({ aliases: {}, ...e }) as Entity;

describe('anchor exclusions (ontology/entity-anchor-overrides.json)', () => {
  it('an excluded pair is dropped; the entity still anchors its other trackers', () => {
    const trackers = [stats('ai-for-good', 100, { QW: 20 }), stats('ebola-outbreak', 100, { QW: 30 })];
    const { bySlug, trackersOf } = selectAnchors(trackers, kinds({ QW: 'organization' }), undefined, new Set([anchorKey('ai-for-good', 'QW')]));
    expect(bySlug.has('ai-for-good')).toBe(false);
    expect(trackersOf.get('QW')).toEqual(['ebola-outbreak']);
  });

  it('parses entries and reports bad ones instead of throwing', () => {
    const r = parseAnchorOverrides({ exclude: [
      { entity: 'Q7817', tracker: 'ai-for-good', reason: 'any health story' },
      { entity: 'Q7817', tracker: 'ai-for-good' },
      { entity: 'WHO', tracker: 'ai-for-good', reason: 'x' },
    ] });
    expect(r.exclude).toEqual([{ entity: 'Q7817', tracker: 'ai-for-good', reason: 'any health story' }]);
    expect(r.problems).toHaveLength(2);
    expect(parseAnchorOverrides(null)).toEqual({ exclude: [], problems: [] });
  });

  it('the committed list is valid: catalog entities, existing trackers, a reason each, no duplicates', () => {
    const r = parseAnchorOverrides(JSON.parse(readFileSync(join(ROOT, ANCHOR_OVERRIDES), 'utf8')));
    expect(r.problems).toEqual([]);
    const ids = new Set(loadCatalog(join(ROOT, 'ontology', 'entities')).entities.map((e) => e.id));
    for (const o of r.exclude) {
      expect(ids.has(o.entity), o.entity).toBe(true);
      expect(existsSync(join(ROOT, 'trackers', o.tracker, 'tracker.json')), o.tracker).toBe(true);
    }
    expect(new Set(r.exclude.map((o) => anchorKey(o.tracker, o.entity))).size).toBe(r.exclude.length);
  });
});

describe('strong names', () => {
  const epn = entity({ id: 'QEPN', kind: 'person', labels: { en: 'Enrique Peña Nieto' }, aliases: { en: ['EPN'], es: ['Peña', 'Peña Nieto'] } });
  const lv = entity({ id: 'QLV', kind: 'place', labels: { en: 'Las Vegas' }, aliases: { en: ['Sin City', 'Vegas'] } });
  const pentagon = entity({ id: 'QP', kind: 'organization', labels: { en: 'The Pentagon' } });

  it('labels, corpus terms and multi-word aliases; no one-word alias, no place nickname', () => {
    expect(strongSurfaces(epn, ['Peña Nieto'])).toEqual(['Enrique Peña Nieto', 'Peña Nieto']);
    expect(strongSurfaces(lv)).toEqual(['Las Vegas']);
    expect(strongSurfaces(pentagon)).toEqual(['Pentagon']);
  });

  it('isAnchorMention follows the same rule', () => {
    expect(isAnchorMention({ source: 'alias', weak: false, surface: 'Peña' })).toBe(false);
    expect(isAnchorMention({ source: 'alias', weak: false, surface: 'Peña Nieto' })).toBe(true);
    expect(isAnchorMention({ source: 'alias', weak: false, surface: 'Sin City' }, 'place')).toBe(false);
    expect(isAnchorMention({ source: 'surname', weak: true, surface: 'Rubio' })).toBe(false);
    expect(isAnchorMention({ source: 'term', weak: false, surface: 'WHO' })).toBe(true);
    expect(isAnchorMention({ source: 'demonym', weak: false, surface: 'Venezuelan' })).toBe(false);
  });

  it('writtenCount counts names as written, folded, on word boundaries', () => {
    const text = fold('Peña Nieto met Enrique Peña Nieto. peña nieto. Peña Nietos.');
    expect(writtenCount(text, ['Enrique Peña Nieto', 'Peña Nieto'])).toBe(2);
  });

  it('titleEntities keeps strong mentions only, each once', () => {
    const m = buildTitleMatcher({ entities: [epn, lv], terms: [{ term: 'Peña Nieto', id: 'QEPN' }] });
    expect(titleEntities(m, "Paraguay's Peña resigns")).toEqual([]);
    expect(titleEntities(m, 'Peña Nieto testifies; Peña Nieto denies')).toEqual([{ id: 'QEPN', surface: 'Pena Nieto' }]);
    expect(titleEntities(m, 'Comic artist dies in Sin City')).toEqual([]);
    // The extractor drops a leading article from a label ("Las Vegas" → "Vegas").
    expect(titleEntities(m, 'Storm closes Las Vegas airport')).toEqual([{ id: 'QLV', surface: 'Vegas', place: true }]);
  });
});

describe('loadEntityAnchors (repository files)', () => {
  it('builds anchors from the committed ontology in well under a few seconds', () => {
    const trackers = [
      { slug: 'yemen-conflict', status: 'active', domain: 'conflict' },
      { slug: 'saudi-arabia', status: 'active', domain: 'governance' },
      { slug: 'venezuela', status: 'active', domain: 'governance' },
    ];
    const a = loadEntityAnchors(trackers, ROOT, () => {});
    expect(a.bySlug.size).toBeGreaterThan(0);
    expect(a.bySlug.get('yemen-conflict')).not.toContain('Q3692'); // Riyadh, excluded in the overrides
    expect(a.mentions('Houthis fire missiles at Riyadh').map((t) => t.surface)).toContain('Houthis');
    expect(a.ms).toBeLessThan(5000);
  });

  it('missing ontology files are a warning and no anchors, never a throw', () => {
    const logs: string[] = [];
    const a = loadEntityAnchors([{ slug: 'x', status: 'active' }], mkdtempSync(join(tmpdir(), 'anchors-')), (m) => logs.push(m));
    expect(a.bySlug.size).toBe(0);
    expect(a.mentions('Houthis fire missiles')).toEqual([]);
    expect(logs.join('\n')).toMatch(/::warning::/);
  });
});
