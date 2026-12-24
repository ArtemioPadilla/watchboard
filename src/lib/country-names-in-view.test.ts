import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countryNamesInView, countryShapes } from './country-names-in-view';

const shapes = countryShapes(JSON.parse(readFileSync('public/geo/countries-110m.json', 'utf8')));

describe('countryNamesInView', () => {
  it('names the shores of the Strait of Hormuz inside a close view', () => {
    const view = { west: 53, east: 59.5, south: 24, north: 28.5 };
    const names = countryNamesInView(shapes, view);
    expect(names.map(n => n.code)).toEqual(expect.arrayContaining(['IR', 'OM', 'AE']));
    for (const n of names) {
      expect(n.lon).toBeGreaterThan(view.west);
      expect(n.lon).toBeLessThan(view.east);
      expect(n.lat).toBeGreaterThan(view.south);
      expect(n.lat).toBeLessThan(view.north);
    }
  });

  it('names only the large ones from far away', () => {
    const names = countryNamesInView(shapes, { west: -180, east: 180, south: -90, north: 90 });
    expect(names.map(n => n.name)).toEqual(expect.arrayContaining(['Russia', 'Canada', 'Brazil']));
    expect(names.map(n => n.name)).not.toContain('Kuwait');
  });

  it('crosses the antimeridian, and says nothing over the open sea', () => {
    expect(countryNamesInView(shapes, { west: 170, east: -160, south: 60, north: 72 }).map(n => n.code)).toEqual(expect.arrayContaining(['RU', 'US']));
    expect(countryNamesInView(shapes, { west: -160, east: -140, south: -20, north: -5 })).toEqual([]);
  });
});
