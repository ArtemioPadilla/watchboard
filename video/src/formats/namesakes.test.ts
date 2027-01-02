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
  nato: { ...topic('nato-airspace-incursions', 'PL', 'conflict', 20, 52, { lonMin: 11, lonMax: 30, latMin: 43, latMax: 60 }), crossBorder: true } as TrackerInfo,
  nino: topic('super-el-nino-2026', 'US', 'disaster', 0, 0, wide),
  ebola: { ...topic('ebola-outbreak', 'CD', 'disaster', 24, 0, { lonMin: -15, lonMax: 55, latMin: -20, latMax: 20 }), crossBorder: true } as TrackerInfo,
  iran: topic('iran-conflict', 'IR', 'conflict', 53, 32, { lonMin: 0, lonMax: 99, latMin: 0, latMax: 50 }),
};
const point = (label: string, lat: number, lon: number) => ({ label, lat, lon });
const gz = buildGazetteer([
  { slug: 'sudan-conflict', country: 'SD', points: [point('Bara', 13.73, 30.36), point('Khartoum', 15.5, 32.56)] },
  { slug: 'gaza-war', country: 'PS', points: [point('Khan Younis', 31.345, 34.3)] },
  { slug: 'north-korea', country: 'KP', points: [point('Seoul', 37.56, 126.97)] },
  { slug: 'nigeria', country: 'NG', points: [point('Lagos', 6.45, 3.39)] },
  { slug: 'pakistan', country: 'PK', points: [] },
  { slug: 'paraguay', country: 'PY', points: [point('Asunción', -25.28, -57.63), point('Pilar Port', -26.18, -58.14)] },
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

describe('a topic that runs across borders', () => {
  it('Finland’s airspace is not Poland’s (published on 2026-12-26)', () => {
    const s = told(T.nato, "Finland summons Russia's ambassador over the missile shot down in its airspace", "Finland's Foreign Ministry summoned the Russian ambassador on Dec 25.");
    expect([s.place.name, s.focus]).toEqual(['Finland', 'Finland']);
  });
  it('has no pin when the text names other countries and never its own', () => {
    expect(told(T.nato, 'Police confirm the object shot down was a cruise missile', "Finland's interior ministry gave the news.").place.nowhere).toBe(true);
    expect(told(T.nato, 'Prosecutors open a case over the drones', 'Poland counted 19 of them.').focus).toBe('Poland');
  });
  it('leaves a war named after its country, and the DR Congo, where they are', () => {
    expect(told(T.iran, 'Israel says its jets hit missile sites').focus).toBe('Iran');
    expect(told(T.ebola, "Congo's confirmed Ebola cases top 14,000").focus).toBe('Dem. Rep. Congo');
  });
});

describe('a distance from a town is not the town', () => {
  const title = 'Government starts evacuating Alberdi, a town of 7,500, before expected flooding in Paraguay';
  it('150 km south of Asunción is not Asunción (published on 2026-12-27)', () => {
    expect(told(T.nino, title, 'Alberdi lies about 150 km south of Asunción, across the river.').place.name).toBe('Paraguay');
  });
  it('a town close by is still the pin', () => {
    expect(told(T.nino, title, 'Alberdi lies about 20 km south of Asunción, across the river.').place.name).toBe('Asunción');
  });
});

describe('a town on a border river', () => {
  it('is in the country the story is about, not across the river', () => {
    const s = told(T.nino, 'Paraguay starts evacuating Pilar Port before expected flooding', 'The river keeps rising.');
    expect(countryAt(s.place.lon, s.place.lat, world)).toBe('Argentina');
    expect([s.place.name, s.focus]).toEqual(['Pilar Port', 'Paraguay']);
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
