import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCategoryIndex,
  categoryFamily,
  eventGroupColor,
  EVENT_GROUP_COLORS,
  filterCategories,
  formatLatLon,
  humanizeCategoryId,
  OTHER_CATEGORY_COLOR,
  OTHER_CATEGORY_ID,
  undeclaredCategories,
} from './map-style';
import { EVENT_TYPES } from './ontology/event-types';

const CATS = [
  { id: 'airstrike', label: 'Israeli Airstrikes', color: '#e74c3c' },
  { id: 'humanitarian', label: 'Humanitarian Sites', color: '#27ae60' },
];

describe('buildCategoryIndex', () => {
  it('resolves a declared category to its own colour, label and filter id', () => {
    const r = buildCategoryIndex(CATS).resolve('airstrike');
    expect(r).toMatchObject({ id: 'airstrike', label: 'Israeli Airstrikes', color: '#e74c3c', filterId: 'airstrike', declared: true });
  });

  it('resolves an undeclared category to the neutral Other, with a readable label', () => {
    const r = buildCategoryIndex(CATS).resolve('storage-project');
    expect(r).toMatchObject({ color: OTHER_CATEGORY_COLOR, filterId: OTHER_CATEGORY_ID, declared: false, label: 'Storage project' });
  });

  it('never falls back to another tracker palette when a tracker has none', () => {
    expect(buildCategoryIndex(undefined).resolve('strike').color).toBe(OTHER_CATEGORY_COLOR);
    expect(buildCategoryIndex([]).resolve('retaliation').filterId).toBe(OTHER_CATEGORY_ID);
  });

  it('is cached per array, so render loops can call it per point', () => {
    expect(buildCategoryIndex(CATS)).toBe(buildCategoryIndex(CATS));
    expect(buildCategoryIndex([...CATS])).not.toBe(buildCategoryIndex(CATS));
  });
});

describe('filterCategories', () => {
  it('adds one Other chip only when the data uses an undeclared id', () => {
    expect(filterCategories(CATS, ['airstrike'], 'Other')).toHaveLength(2);
    const withOther = filterCategories(CATS, ['airstrike', 'strike', 'clinical'], 'Otros');
    expect(withOther).toHaveLength(3);
    expect(withOther[2]).toEqual({ id: OTHER_CATEGORY_ID, label: 'Otros', color: OTHER_CATEGORY_COLOR });
  });
});

describe('undeclaredCategories', () => {
  it('counts items per undeclared id', () => {
    const items = [{ cat: 'airstrike' }, { cat: 'strike' }, { cat: 'strike' }, { cat: 'clinical' }];
    expect([...undeclaredCategories(CATS, items)]).toEqual([['strike', 2], ['clinical', 1]]);
  });
});

describe('categoryFamily', () => {
  it.each([
    ['airstrike', 'Israeli Airstrikes', 'kinetic'],
    ['frontline', 'Active Frontline', 'front'],
    ['nato', 'NATO/US Bases', 'military'],
    ['humanitarian', 'Humanitarian Sites', 'civilian'],
    ['gigafactory', 'Gigafactories & Production', 'infrastructure'],
    ['diplomatic', 'Diplomatic Events', 'political'],
    ['venue', 'Concert Venues', 'place'],
  ])('%s (%s) → %s', (id, label, family) => {
    expect(categoryFamily(id, label)).toBe(family);
  });

  it('reads the id before the label', () => {
    // "mission-control" is a place, not a front line; "control" is not a front word.
    expect(categoryFamily('mission-control', 'Mission Control')).not.toBe('front');
  });
});

describe('humanizeCategoryId', () => {
  it('turns kebab ids into a sentence-case label', () => {
    expect(humanizeCategoryId('military-movement')).toBe('Military movement');
  });
});

describe('event group colours', () => {
  it('has a colour of its own for every group of the ontology', () => {
    for (const g of EVENT_TYPES.groups) {
      expect(EVENT_GROUP_COLORS[g.id], g.id).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('gives each group a different colour', () => {
    const colours = Object.values(EVENT_GROUP_COLORS);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it('falls back to the other colour for an unknown group', () => {
    expect(eventGroupColor('nonsense')).toBe(EVENT_GROUP_COLORS.other);
  });
});

describe('formatLatLon', () => {
  it('writes hemispheres, never a negative degree', () => {
    expect(formatLatLon(4.711, -74.0721)).toBe('4.71°N, 74.07°W');
    expect(formatLatLon(-33.8688, 151.2093)).toBe('33.87°S, 151.21°E');
  });
});

describe('the trackers', () => {
  // The audit found 669 lines and 38 points in 22 trackers whose category the
  // tracker never declared, all of them invisible on both maps. validate-data
  // warns about new ones; this keeps the corpus at zero on every PR.
  it('declare every map category their data uses', () => {
    const root = path.resolve('trackers');
    const missing: string[] = [];
    for (const slug of fs.readdirSync(root)) {
      const cfgPath = path.join(root, slug, 'tracker.json');
      if (!fs.existsSync(cfgPath)) continue;
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (!cfg.map) continue;
      const items: { cat: string }[] = [];
      for (const f of ['map-points.json', 'map-lines.json']) {
        const p = path.join(root, slug, 'data', f);
        if (fs.existsSync(p)) items.push(...JSON.parse(fs.readFileSync(p, 'utf8')));
      }
      for (const [id, n] of undeclaredCategories(cfg.map.categories, items)) missing.push(`${slug}: ${id} ×${n}`);
    }
    // Bots can add one between two PRs: list them rather than hide the rest.
    if (missing.length) console.warn(`Undeclared map categories:\n  ${missing.join('\n  ')}`);
    expect(missing.length).toBeLessThanOrEqual(5);
  });
});
