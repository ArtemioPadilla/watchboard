import { describe, expect, it } from 'vitest';
import { erasOutOfOrder, moveStrays, strayEvents } from './timeline-eras';
import { eraIssues } from '../validate-tracker-data';
import { planEras } from '../fix-event-lint';

const ev = (id: string, year: string) => ({ id, year });
const war = [
  { era: 'Pre-War Crisis (1939)', events: [ev('poland', 'Sep 1, 1939'), ev('katyn', 'Apr 1940')] },
  { era: 'Western Europe Falls (1940)', events: [ev('dunkirk', 'May 26, 1940'), ev('phoney', '1939–1940')] },
  { era: 'Aftermath', events: [ev('marshall', '1948')] },
];

describe('each event in the era of its years', () => {
  it('finds the one filed under other years, and moves it in order', () => {
    expect(strayEvents(war)).toEqual([{ era: 0, to: 1, id: 'katyn', year: 'Apr 1940' }]);
    const { timeline, moved } = moveStrays(war);
    expect(moved).toHaveLength(1);
    expect(timeline.map((e) => e.events.map((x) => x.id))).toEqual([['poland'], ['phoney', 'katyn', 'dunkirk'], ['marshall']]);
    expect(moveStrays(timeline).timeline).toBe(timeline);
  });

  it('what followed the coup goes to the era after it, not to the narrower one before', () => {
    const chile = [
      { era: 'The Allende Government (1970–1973)', events: [ev('elected', '1970')] },
      { era: 'The Coup — September 11, 1973', events: [ev('coup', 'Sep 11, 1973'), ev('caravan', 'Oct 1973')] },
      { era: 'Early Repression (1973–1977)', events: [ev('dina', 'Jun 14, 1974')] },
    ];
    expect(strayEvents(chile)).toEqual([{ era: 1, to: 2, id: 'caravan', year: 'Oct 1973' }]);
  });

  it('leaves one no era covers, and says so without failing', () => {
    const t = [{ era: 'The Final Push (1918)', events: [ev('versailles', 'Jun 28, 1919')] }];
    expect(moveStrays(t).timeline).toBe(t);
    expect(eraIssues('ww1', 'f', t)).toMatchObject({ issues: [], warnings: [{ kind: 'date', count: 1 }] });
    expect(eraIssues('ww2', 'f', war).issues).toMatchObject([{ kind: 'era', field: 'katyn' }]);
  });

  it('sees an era told before an earlier one', () => {
    expect(erasOutOfOrder([{ era: 'Final Week (May–June 2026)', events: [] }, { era: 'Draw (Dec 2025 – Mar 2026)', events: [] }])).toEqual([[0, 1]]);
    expect(erasOutOfOrder(war)).toEqual([]);
  });

  it('the nightly fixer writes only the eras it touched', () => {
    const text = `${JSON.stringify(war, null, 2)}\n`;
    const plan = planEras(text, 'ww2')!;
    expect(plan).toMatchObject({ spliced: true, fixes: [{ kind: 'era', id: 'katyn' }] });
    expect(plan.text).toBe(`${JSON.stringify(moveStrays(war).timeline, null, 2)}\n`);
    expect(planEras(plan.text, 'ww2')).toBeNull();
  });
});
