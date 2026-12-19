import { describe, expect, it } from 'vitest';
import { buildCountryMatcher, type StateEntity } from './country-trackers';

const state = (iso2: string, en: string, demonyms: string[] = [], aliases: string[] = []): StateEntity => ({
  id: `Q-${iso2}`, kind: 'state', iso2, labels: { en }, demonyms: { en: demonyms }, aliases: { en: aliases },
});
const STATES: StateEntity[] = [
  state('US', 'United States', ['American', 'U.S.']),
  state('RU', 'Russia', ['Russian']),
  state('RS', 'Serbia', ['Serbian']),
  state('UA', 'Ukraine', ['Ukrainian']),
  state('PK', 'Pakistan', ['Pakistani']),
  state('IN', 'India', ['Indian']),
  state('IL', 'Israel', ['Israeli']),
  state('LB', 'Lebanon', ['Lebanese']),
];

describe('buildCountryMatcher skipAttributors (country fan-out, 2026-12-19)', () => {
  const all = buildCountryMatcher(STATES);
  const fanout = buildCountryMatcher(STATES, undefined, { skipAttributors: true });

  it('leaves out the country that blames another for what happened in a third (the Serbian factory, triage log 18:46 and 19:01)', () => {
    for (const t of [
      'U.S. Is Said to Blame Russian Spies for Deadly Serbian Factory Explosions - The New York Times',
      'NEW - U.S. says Russia behind blasts at a Serbian explosives factory that killed at least 14 and injured over 1,700 people — NYT',
    ]) {
      expect(all(t), t).toEqual(['US', 'RU', 'RS']);
      expect(fanout(t), t).toEqual(['RU', 'RS']);
    }
  });

  it('keeps every other way of naming a country', () => {
    for (const [t, isos] of [
      ['Pakistan blames India for Balochistan attack', ['PK', 'IN']], // may be where it happened
      ['Israel says it struck Hezbollah targets in Lebanon', ['IL', 'LB']],
      ['Ukraine says Russia launched 300 drones overnight', ['UA', 'RU']],
      ['Russian strikes kill 5 in Kyiv, Ukraine says', ['RU', 'UA']],
      ['Russian officials said a drone hit an oil depot in Belgorod', ['RU']],
      ['U.S. says Russia behind blasts in the U.S. and Serbia', ['RU', 'US', 'RS']], // named again, as a place
    ] as const) expect(fanout(t), t).toEqual(isos);
  });
});
