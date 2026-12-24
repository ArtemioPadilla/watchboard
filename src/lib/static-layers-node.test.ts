import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countriesWithData, layersWithData } from './static-layers-node';

const offered = (slug: string) => {
  const { map } = JSON.parse(readFileSync(`trackers/${slug}/tracker.json`, 'utf8'));
  return layersWithData(map.staticLayers, map.radioCountryCodes);
};

describe('layersWithData', () => {
  it('leaves out a country-scoped layer with nothing in the tracker\'s countries', () => {
    const withData = (id: string) => new Set(id === 'radio-towers' ? ['ML'] : ['IL', 'YE']);
    const both = ['nuclear-plants', 'radio-towers', 'radio-stations'];
    expect(layersWithData(both, ['PS', 'IL'], withData)).toEqual(['nuclear-plants', 'radio-stations']);
    expect(layersWithData(both, ['ML', 'BF'], withData)).toEqual(['nuclear-plants', 'radio-towers']);
    expect(layersWithData(both, undefined, withData)).toEqual(['nuclear-plants']);
    expect(layersWithData(undefined, ['IL'], withData)).toBeUndefined();
  });

  it('on the real layers offers towers only where a country has one', () => {
    for (const slug of ['gaza-war', 'israel-palestine', 'yemen-conflict', 'iran-conflict', 'ukraine-war']) {
      const { map } = JSON.parse(readFileSync(`trackers/${slug}/tracker.json`, 'utf8'));
      const some = map.radioCountryCodes.some((cc: string) => countriesWithData('radio-towers').has(cc));
      expect(offered(slug)!.includes('radio-towers'), slug).toBe(some);
    }
    expect(offered('ukraine-war')).toContain('nuclear-plants');
  });
});
