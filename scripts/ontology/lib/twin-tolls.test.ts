import { describe, expect, it } from 'vitest';
import type { Happening } from '../../../src/lib/ontology/schemas';
import { tollsOf, twinTolls } from './twin-tolls';

const pair = (a: string, b: string, date = '2026-12-26'): Happening => ({
  id: 'hp-20261226-aaaaaa', date, title: a, sources: [], articles: [],
  members: [{ tracker: 'israel', event: 'x', date, title: a }, { tracker: 'israel-palestine', event: 'y', date, title: b }],
} as unknown as Happening);

describe('counts in a title', () => {
  it('reads figures and words, before and after the verb', () => {
    expect(tollsOf('Russian airstrikes kill 3, injure 20 in Zaporizhzhia', 'killed')).toEqual([3]);
    expect(tollsOf('Russian airstrikes kill 3, injure 20 in Zaporizhzhia', 'injured')).toEqual([20]);
    expect(tollsOf('One killed, three wounded in gunfire', 'injured')).toEqual([3]);
    expect(tollsOf('Death at a crossing: 1,204 civilians killed', 'killed')).toEqual([1204]);
  });
  it('an age, a share and a span are not a toll', () => {
    expect(tollsOf('Israeli Drone Kills 9-Year-Old Adel Al-Najjar', 'killed')).toEqual([]);
    expect(tollsOf('Strike kills 77% of capacity after 10 months', 'killed')).toEqual([]);
  });
});

describe('two topics, one incident', () => {
  const at = "Clashes after Netanyahu's Tel Aviv rally injure ";
  it('says where the counts differ', () => {
    const [t] = twinTolls([pair(`${at}31 police officers, police say`, `${at}13 police officers, police say`)], '2026-12-01');
    expect(t).toMatchObject({ measure: 'injured', a: { counts: [31] }, b: { counts: [13] } });
  });
  it('nothing when they share a count, when one gives none, or when it is old', () => {
    expect(twinTolls([pair('Strike kills six', 'Rocket strike kills 6 in the village')], '2026-12-01')).toEqual([]);
    expect(twinTolls([pair('Strike hits a depot', 'Strike kills 6 at a depot')], '2026-12-01')).toEqual([]);
    expect(twinTolls([pair('Strike kills 4', 'Strike kills 5')], '2026-12-27')).toEqual([]);
  });
});
