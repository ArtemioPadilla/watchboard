import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { countryBorderRings, withHeight } from './country-borders';

const countries = JSON.parse(readFileSync(resolve(__dirname, '../../../../public/geo/countries-110m.json'), 'utf8'));

describe('countryBorderRings (F-06: the tracker globe gets coastlines and borders)', () => {
  it('turns the shipped Natural Earth file into hundreds of drawable rings', () => {
    const rings = countryBorderRings(countries);
    // 177 countries, many of them MultiPolygons (islands, exclaves).
    expect(rings.length).toBeGreaterThan(200);
    for (const r of rings) {
      expect(r.length % 2).toBe(0);
      expect(r.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('covers the Middle East theatre the globe opens on (Iran present)', () => {
    const iran = countries.features.find((f: any) => f.properties?.ISO_A2 === 'IR');
    expect(iran).toBeDefined();
    const rings = countryBorderRings({ type: 'FeatureCollection', features: [iran] });
    expect(rings.length).toBeGreaterThan(0);
    const lons = rings[0].filter((_, i) => i % 2 === 0);
    expect(Math.min(...lons)).toBeGreaterThan(43);
    expect(Math.max(...lons)).toBeLessThan(64);
  });

  it('reads Polygon and MultiPolygon, outer rings and holes', () => {
    const sq = [[0, 0], [1, 0], [1, 1], [0, 0]];
    const rings = countryBorderRings({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [sq, sq] } },
        { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[sq], [sq]] } },
      ],
    });
    expect(rings).toHaveLength(4);
    expect(rings[0]).toEqual([0, 0, 1, 0, 1, 1, 0, 0]);
  });

  it('skips malformed input instead of throwing', () => {
    expect(countryBorderRings(null)).toEqual([]);
    expect(countryBorderRings({ type: 'Feature' })).toEqual([]);
    expect(countryBorderRings({ type: 'FeatureCollection', features: [null, { geometry: null }, { geometry: { type: 'Point', coordinates: [1, 2] } }] })).toEqual([]);
    // Out-of-range and non-numeric positions dropped; a ring left with < 2 points is dropped.
    expect(countryBorderRings({ type: 'FeatureCollection', features: [{ geometry: { type: 'Polygon', coordinates: [[[0, 0], [999, 0], ['a', 1]]] } }] })).toEqual([]);
  });
});

describe('withHeight', () => {
  it('interleaves a constant height', () => {
    expect(withHeight([10, 20, 30, 40], 800)).toEqual([10, 20, 800, 30, 40, 800]);
  });
});
