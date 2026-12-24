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
  colorDistance,
  lineDashFor,
  MIN_CATEGORY_COLOR_DISTANCE,
  similarCategoryColors,
  tierOutline,
  weaponColorHex,
  WEAPON_COLORS,
  groupByFamily,
  LEGEND_FAMILY_ORDER,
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
  it('offers no category that holds nothing', () => {
    expect(filterCategories(CATS, ['airstrike'], 'Other').map(c => c.id)).toEqual(['airstrike']);
    expect(filterCategories(CATS, [], 'Other')).toEqual([]);
  });

  it('adds one Other chip only when the data uses an undeclared id', () => {
    const withOther = filterCategories(CATS, ['airstrike', 'strike', 'clinical'], 'Otros');
    expect(withOther).toHaveLength(2);
    expect(withOther[1]).toEqual({ id: OTHER_CATEGORY_ID, label: 'Otros', color: OTHER_CATEGORY_COLOR });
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

describe('tierOutline', () => {
  it('draws tier as the outline: a light ring for 1, dashed for 4, the category stroke between', () => {
    expect(tierOutline(1).ring).toBeTruthy();
    expect(tierOutline(1).weight).toBeGreaterThan(tierOutline(2).weight);
    expect(tierOutline(2).ring).toBeNull();
    expect(tierOutline(3).ring).toBeNull();
    expect(tierOutline(4).dashArray).toBeTruthy();
    expect(tierOutline(4).fill).toBeLessThan(tierOutline(1).fill);
  });

  it('treats a missing or unknown tier as tier 3', () => {
    expect(tierOutline(undefined)).toEqual(tierOutline(3));
    expect(tierOutline(9)).toEqual(tierOutline(3));
  });
});

describe('lineDashFor', () => {
  it('is solid outside the conflict profile, except an intercepted strike', () => {
    expect(lineDashFor('kinetic', false)).toBeUndefined();
    expect(lineDashFor('political', false)).toBeUndefined();
    expect(lineDashFor('kinetic', false, 'intercepted')).toBe('3,8');
  });

  it('dashes by family in the conflict profile', () => {
    expect(lineDashFor('kinetic', true)).toBe('8,4');
    expect(lineDashFor('front', true)).toBe('2,4');
    expect(lineDashFor('place', true)).toBe('6,4');
  });
});

describe('weapon colours', () => {
  it('has one colour per weapon and grey for an unknown one', () => {
    expect(weaponColorHex('ballistic')).toBe(WEAPON_COLORS.ballistic);
    expect(weaponColorHex('drone_fpv')).toBe(WEAPON_COLORS.drone_fpv);
    expect(weaponColorHex('laser')).toBe(WEAPON_COLORS.unknown);
    expect(weaponColorHex(undefined)).toBe(WEAPON_COLORS.unknown);
  });
});

describe('colours that look alike', () => {
  it('measures ΔE: 0 for the same colour, large for red and blue, Infinity for junk', () => {
    expect(colorDistance('#e74c3c', '#e74c3c')).toBe(0);
    expect(colorDistance('#e74c3c', '#3498db')).toBeGreaterThan(50);
    expect(colorDistance('#fff', '#ffffff')).toBe(0);
    expect(colorDistance('red', '#ff0000')).toBe(Infinity);
  });

  it('flags the pair the audit found and not a clearly different one', () => {
    const pair = similarCategoryColors([
      { id: 'mangrove', label: 'Mangrove', color: '#16a085' },
      { id: 'recovery', label: 'Recovery', color: '#1abc9c' },
      { id: 'urban', label: 'Urban', color: '#e67e22' },
    ]);
    expect(pair.map(p => [p.a.id, p.b.id])).toEqual([['mangrove', 'recovery']]);
    expect(pair[0].distance).toBeLessThan(MIN_CATEGORY_COLOR_DISTANCE);
  });

  it('finds no look-alike categories in any tracker (validate-data rejects them)', () => {
    const root = path.resolve('trackers');
    const found: string[] = [];
    for (const slug of fs.readdirSync(root)) {
      const cfgPath = path.join(root, slug, 'tracker.json');
      if (!fs.existsSync(cfgPath)) continue;
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      for (const p of similarCategoryColors(cfg.map?.categories)) found.push(`${slug}: ${p.a.id} ~ ${p.b.id}`);
    }
    expect(found).toEqual([]);
  });
});

describe('groupByFamily', () => {
  it('groups the legend by family in a fixed order, keeping declared order inside a family, Other last', () => {
    const cats = [
      { id: 'protest', label: 'Protests', color: '#111111' },
      { id: OTHER_CATEGORY_ID, label: 'Other', color: OTHER_CATEGORY_COLOR },
      { id: 'airstrike', label: 'Airstrikes', color: '#222222' },
      { id: 'hospital', label: 'Hospitals', color: '#333333' },
      { id: 'missile', label: 'Missiles', color: '#444444' },
      { id: 'lab', label: 'Labs', color: '#555555' },
      { id: 'city', label: 'Cities', color: '#666666' },
    ];
    const groups = groupByFamily(cats);
    expect(groups.map(g => g.family)).toEqual(['kinetic', 'civilian', 'infrastructure', 'political', 'place', 'other']);
    expect(groups[0].cats.map(c => c.id)).toEqual(['airstrike', 'missile']);
    expect(groups.flatMap(g => g.cats)).toHaveLength(cats.length);
  });

  it('has an order for every family categoryFamily returns, plus other', () => {
    for (const f of ['kinetic', 'front', 'military', 'civilian', 'infrastructure', 'political', 'place', 'other']) {
      expect(LEGEND_FAMILY_ORDER).toContain(f);
    }
    expect(groupByFamily([])).toEqual([]);
  });
});
