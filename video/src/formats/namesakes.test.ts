import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { buildGazetteer } from '../../../src/lib/gazetteer';
import { BRIEF_CAPTION, BRIEF_MAP_CY, headlineBottom, pinFade } from './beats';
import { makeProjection } from './camera';
import { storyContext } from './context';
import { gazetteerReader, placeWorld, type TrackerInfo } from './data';
import { briefStory } from './judge';
import { countryAt, keepClear } from './places';
import type { BriefCandidate } from './select';

const world = JSON.parse(readFileSync(join(__dirname, 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
const wide = { lonMin: -150, lonMax: 150, latMin: -50, latMax: 70 };
const topic = (slug: string, country: string | undefined, domain: string, lon: number, lat: number, bounds = { lonMin: lon - 8, lonMax: lon + 8, latMin: lat - 8, latMax: lat + 8 }) =>
  ({ slug, name: slug, shortName: slug, domain, ...(country ? { country } : {}), center: { lon, lat }, bounds }) as unknown as TrackerInfo;

const T = {
  pakistan: topic('pakistan', 'PK', 'governance', 69, 30, { lonMin: 60, lonMax: 78, latMin: 23, latMax: 37 }),
  gaza: topic('gaza-war', 'PS', 'conflict', 34.4, 31.4, { lonMin: 3, lonMax: 52, latMin: 24, latMax: 52 }),
  battery: topic('battery-revolution', undefined, 'science', 20, 25, wide),
  bts: topic('bts', 'KR', 'culture', 127, 37.5, wide),
  nk: topic('north-korea', 'KP', 'security', 127, 40),
  chile: topic('chile', 'CL', 'governance', -71, -35),
  nigeria: topic('nigeria', 'NG', 'governance', 8, 9),
};
const point = (label: string, lat: number, lon: number) => ({ label, lat, lon });
const gz = buildGazetteer([
  { slug: 'sudan-conflict', country: 'SD', points: [point('Bara', 13.73, 30.36), point('Khartoum', 15.5, 32.56)] },
  { slug: 'gaza-war', country: 'PS', points: [point('Khan Younis', 31.345, 34.3)] },
  { slug: 'north-korea', country: 'KP', points: [point('Seoul', 37.56, 126.97)] },
  { slug: 'nigeria', country: 'NG', points: [point('Lagos', 6.45, 3.39)] },
  { slug: 'pakistan', country: 'PK', points: [] },
  { slug: 'ukraine-war', country: 'UA', points: [point('Black Sea', 43.5, 33)] },
]);
const gzOf = gazetteerReader(gz, placeWorld());

const told = (tracker: TrackerInfo, title: string, detail = '') => {
  const event = { id: 'e', date: '2026-12-24', title, detail, sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }] };
  return storyContext({ tracker, event } as unknown as BriefCandidate, [], gzOf, world);
};

describe('a place is not its namesake in another country', () => {
  it('Bara, Pakistan is not Bara, Sudan (published on 2026-12-25)', () => {
    const s = told(T.pakistan, 'Suicide bombing at a funeral in Qambar Khel, northwest Pakistan, kills at least 27', 'A suicide bomber struck a funeral in the Bara area of Khyber district.');
    expect([s.place.name, s.focus]).toEqual(['Pakistan', 'Pakistan']);
    expect(s.places.map((p) => p.name)).not.toContain('Bara');
  });
  it('keeps another topic’s place when the story names its country', () => {
    const s = told(T.pakistan, 'Pakistani doctors reach Bara as fighting nears', 'The team works in Bara, in Sudan, with local staff.');
    expect([s.place.name, s.focus]).toEqual(['Bara', 'Sudan']);
  });
  it('a surname in the detail is not a city, and Niger state is not Niger', () => {
    expect(told(T.chile, 'Investigation questions authorship of a famous photo', 'Former president Ricardo Lagos commented.').focus).toBe('Chile');
    expect(told(T.nigeria, 'Gunmen kill 24 in Zamfara and abduct more than 40 in Niger state').focus).toBe('Nigeria');
  });
  it('where a report was written is not where it happened', () => {
    expect(told(T.nk, 'Party plenum names a new head of the assembly', 'State media said on Tuesday, Yonhap reported from Seoul.').focus).toBe('North Korea');
  });
  it('a sea keeps its name and tints nobody', () => {
    const s = told(T.nigeria, 'Tanker hit by a drone in the Black Sea');
    expect([s.place.name, s.focus]).toEqual(['Black Sea', null]);
  });
});

describe('a story with no place of its own', () => {
  it('is not pinned on the centre of a worldwide map', () => {
    const s = told(T.battery, 'CATL begins first deliveries of sodium-ion batteries');
    expect([s.place.nowhere, s.focus]).toEqual([true, null]);
    const drawn = briefStory(s, null, world);
    expect(drawn).toMatchObject({ nowhere: true, focus: [], arcs: [] });
    expect(drawn.cam.scale).toBeLessThan(600);
  });
  it('takes the one country its title names', () => {
    expect(told(T.battery, 'Australia approves a record battery').focus).toBe('Australia');
    expect(told(T.bts, 'BTS open four-night Singapore run').focus).toBeNull();
  });
});

describe('countryAt on the coast', () => {
  it.each([['Turkey', 28.98, 41.01], ['Lebanon', 35.2, 33.27], ['Palestine', 34.3, 31.345], ['India', 72.83, 18.97]] as const)('%s', (name, lon, lat) => {
    expect(countryAt(lon, lat, world)).toBe(name);
  });
  it('nowhere near land is no country', () => expect(countryAt(-40, 30, world)).toBeNull());
});

describe('the story’s pin is never under the captions', () => {
  it('Khan Younis is seen though the whole of Palestine is framed', () => {
    const s = told(T.gaza, 'Israeli strike kills a Palestinian couple in Khan Younis');
    const d = briefStory(s, null, world);
    const y = makeProjection(d.cam, 540, BRIEF_MAP_CY)([d.place.lon, d.place.lat])![1];
    expect(d.focus).toEqual(['Palestine']);
    expect(pinFade(y, headlineBottom(d.headline), BRIEF_CAPTION.top)).toBe(1);
  });
  it('pulls back only when the points span more than the band', () => {
    const cam = { lon: 0, lat: 0, scale: 6000 };
    expect(keepClear(cam, [[0, 0]], 900, 600, 1070)).toEqual(cam);
    const far = keepClear(cam, [[0, -8], [0, 8]], 900, 600, 1070);
    expect(far.scale).toBeLessThan(6000);
    const ys = [-8, 8].map((lat) => makeProjection(far, 540, 900)([0, lat])![1]);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(598);
    expect(Math.max(...ys)).toBeLessThanOrEqual(1072);
  });
});
