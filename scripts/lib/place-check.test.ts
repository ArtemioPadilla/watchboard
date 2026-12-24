// A map point stands where its label says (step 3.2). Each case is one that
// was on the site on 2026-12-24.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkPlaces, type PlacedItem, type PlacedLine } from './place-check.js';
import { labelEnds, labelPlaces } from './place-names.js';
import { withReviewed } from '../../src/lib/known-places.js';
import { settleText } from '../settle-map-points.js';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const world = { known: withReviewed(read('src/data/known-places.json'), read('src/data/reviewed-places.json')), countries: read('public/geo/countries-110m.json') };
const p = (label: string, lat: number, lon: number, id = label): PlacedItem => ({ id, label, lat, lon });
const kinds = (points: PlacedItem[], country = 'SD', lines: PlacedLine[] = []) => checkPlaces({ points, lines, country }, world).map((i) => `${i.kind} ${i.id}`);

describe('checkPlaces', () => {
  it('finds a town drawn on another spot', () => {
    expect(kinds([p('Nertiti', 13.02, 25.49), p('Dilling', 11.38, 29.97), p('Halfa El Jadida', 15.31, 33.75)])).toEqual(['far Nertiti', 'far Dilling', 'far Halfa El Jadida']);
    expect(kinds([p('Nertiti', 12.965, 24.043), p('Dilling (Dalang)', 12.05, 29.65)])).toEqual([]);
    expect(kinds([p('Aden — Palace Hit', 15.6, 32.54)], 'YE')).toEqual(['far Aden — Palace Hit']);
  });

  it('finds a point outside the country its label names', () => {
    expect(kinds([p('Spa, Belgium — German HQ', 52.03, 8.77)], 'DE')).toEqual(['country Spa, Belgium — German HQ']);
  });

  it('finds one place in two spots', () => {
    expect(kinds([p('Concordia', 23.29, -106.07, 'a'), p('Concordia', 23.29, -105.6, 'b')], 'MX')).toEqual(['twin b']);
    expect(kinds([p('Al Nowhere', 11.15, 29.98, 'a'), p('Al Nowhere', 11.15, 30.6, 'b')])).toEqual(['twin b']);
  });

  it('checks both ends of a line', () => {
    const line = { id: 'l', label: 'SAC Jets: Naypyidaw → Paletwa (Chin State)', from: [96.13, 19.75], to: [93.03, 21.59] };
    expect(kinds([], 'MM', [line])).toEqual(['far l']);
    expect(kinds([], 'MM', [{ ...line, to: [92.86, 21.3] }])).toEqual([]);
  });

  it('leaves alone a neighbourhood in its city, a state, an airport and a sea', () => {
    expect(kinds([p('Miraflores, La Paz', -16.494, -68.128)], 'BO')).toEqual([]);
    expect(kinds([p('Michigan', 42.75, -84.55)], 'US')).toEqual([]);
    expect(kinds([p('Riyadh Airport — Attack Claim', 24.96, 46.7)], 'SA')).toEqual([]);
    expect(kinds([p('Black Sea', 43, 34, 'a'), p('Black Sea', 46, 31, 'b')], 'UA')).toEqual([]);
  });
});

describe('label names', () => {
  it('reads the subject, what holds it and the ends of a line', () => {
    expect(labelPlaces('Boya Area, North Waziristan — TTP Attack (Apr 27)')).toMatchObject({ subject: ['boya area'], within: ['north waziristan', 'apr 27'] });
    expect(labelEnds('SAC Jets: Naypyidaw → Paletwa (Chin State)')).toEqual({ from: 'Naypyidaw', to: 'Paletwa' });
    expect(labelEnds('Strike on Dilling')).toBeNull();
  });
});

describe('settleText', () => {
  const row = (id: string, lat: number) => `  {\n    "id": "${id}",\n    "lat": ${lat}\n  }`;
  const file = (...rows: string[]) => `[\n${rows.join(',\n')}\n]\n`;

  it('leaves out a new bad row, puts back a changed one and never touches an old one', () => {
    const base = file(row('old', 1), row('moved', 2));
    const now = file(row('new', 9), row('old', 1), row('moved', 7));
    const r = settleText(now, base, new Set(['new', 'old', 'moved']));
    expect(r.text).toBe(base);
    expect([...r.done]).toEqual([['new', 'left out'], ['moved', 'put back']]);
    expect(settleText(base, base, new Set(['old'])).done.size).toBe(0);
  });
});
