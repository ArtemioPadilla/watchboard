import { describe, it, expect } from 'vitest';
import { groupLayers, layerGroup, layerOrigin, refreshInterval, registryIdFor, LAYER_GROUPS } from './layer-groups';
import { LIVE_LAYERS } from './live-layers';
import { STATIC_LAYERS } from './geo-layer-schema';
import { GLOBE_LAYER_KEYS } from './map-profile';
import type { LayerState } from '../components/islands/useMapOverlays';

// IntelMap's MAP_LAYER_KEYS, typed against LayerState so a new 2D toggle fails here until it is described.
const MAP_LAYER_KEYS = ['noFlyZones', 'gpsJamming', 'internetBlackout', 'earthquakes', 'weather', 'flights', 'terminator', 'factCards'] as const satisfies readonly (keyof LayerState)[];
type Missing = Exclude<keyof LayerState, typeof MAP_LAYER_KEYS[number]>;
const allListed: Missing extends never ? true : false = true;

describe('layerOrigin', () => {
  it('reads snapshots with their capture date, so the March no-fly zones say March', () => {
    for (const key of ['noFlyZones', 'nfz']) {
      const o = layerOrigin(key);
      expect(o?.kind).toBe('snapshot');
      if (o?.kind === 'snapshot') {
        expect(o.date).toBe('2026-03-01');
        expect(o.source).toMatch(/NOTAM/);
      }
    }
  });

  it('reads feeds with their refresh interval and key requirement', () => {
    const quakes = layerOrigin('quakes');
    expect(quakes).toMatchObject({ kind: 'feed', source: 'USGS Earthquake Hazards Program' });
    const ships = layerOrigin('ships');
    expect(ships).toMatchObject({ kind: 'feed', requiresKey: true });
  });

  it('reads static layers from their metadata, dated once a file is loaded', () => {
    expect(layerOrigin('nuclear-plants')).toEqual({ kind: 'static', source: 'Wikidata', license: 'CC0 1.0', url: 'https://query.wikidata.org/', date: undefined });
    expect(layerOrigin('nuclear-plants', '2026-09-07T05:27:16.259Z')).toMatchObject({ date: '2026-09-07' });
  });

  it('knows the tracker and computed layers, and nothing it was not told', () => {
    expect(layerOrigin('factCards')).toEqual({ kind: 'tracker' });
    expect(layerOrigin('groundTruth')).toEqual({ kind: 'tracker' });
    expect(layerOrigin('terminator')).toEqual({ kind: 'computed' });
    expect(layerOrigin('nope')).toBeUndefined();
  });

  it('describes every toggle the 2D map and the globe have, and every registered layer', () => {
    expect(allListed).toBe(true);
    for (const key of [...MAP_LAYER_KEYS, ...GLOBE_LAYER_KEYS]) expect(layerOrigin(key), key).toBeDefined();
    for (const l of LIVE_LAYERS) expect(layerOrigin(l.id), l.id).toBeDefined();
    for (const l of STATIC_LAYERS) expect(layerOrigin(l.id), l.id).toBeDefined();
  });
});

describe('layerGroup', () => {
  it('puts the tracker\'s own data and its dated snapshots first, feeds live, static context in reference', () => {
    expect(layerGroup('factCards')).toBe('tracker');
    expect(layerGroup('gpsJam')).toBe('tracker');
    expect(layerGroup('internetBlackout')).toBe('tracker');
    expect(layerGroup('flights')).toBe('live');
    expect(layerGroup('satellites')).toBe('live');
    expect(layerGroup('gdacs-alerts')).toBe('live');
    expect(layerGroup('deepstate-frontline')).toBe('live');
    expect(layerGroup('submarine-cables')).toBe('reference');
    expect(layerGroup('terminator')).toBe('reference');
  });
});

describe('groupLayers', () => {
  it('keeps row order inside a group and drops empty groups', () => {
    const rows = ['weather', 'terminator', 'quakes', 'nuclear-plants'];
    expect(groupLayers(rows, r => r)).toEqual([
      { group: 'live', rows: ['weather', 'quakes'] },
      { group: 'reference', rows: ['terminator', 'nuclear-plants'] },
    ]);
    expect(LAYER_GROUPS).toEqual(['tracker', 'live', 'reference']);
  });
});

describe('refreshInterval / registryIdFor', () => {
  it('formats a TTL for people', () => {
    expect(refreshInterval(30_000)).toBe('30 s');
    expect(refreshInterval(5 * 60_000)).toBe('5 min');
    expect(refreshInterval(6 * 3_600_000)).toBe('6 h');
  });
  it('maps UI keys to registry ids', () => {
    expect(registryIdFor('gpsJamming')).toBe('gps-jamming');
    expect(registryIdFor('gdacs-alerts')).toBe('gdacs-alerts');
  });
});
