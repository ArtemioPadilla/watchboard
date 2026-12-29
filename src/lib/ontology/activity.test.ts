import { describe, expect, it } from 'vitest';
import { addDays } from '../time-window';
import { buildActivity, dailyNews, monthsFor, monthsUntil, readActivityMonth, rising, windowActivity } from './activity';
import type { ExplorerEvent } from './explorer';

const news = (d: string, names: string[], ti = 'Something happened', more: Partial<ExplorerEvent> = {}) => ({ names, event: { tr: 'x', id: `${d}-${ti}`, d, ti, tier: 2, ty: 'other', p: `${d}-x`, ...more } as ExplorerEvent });
/** Two months of the same two names, and one that bursts in the last week. */
const quiet = Array.from({ length: 60 }, (_, i) => addDays('2026-03-01', i)).flatMap((d) => Array.from({ length: 5 }, () => news(d, ['e:usa', 'e:trump'])));
const burst = Array.from({ length: 6 }, (_, i) => news(addDays('2026-04-24', i), ['e:quake', 'e:usa'], i === 3 ? 'Venezuela quake kills 100' : 'Rescue goes on'));
const input = { events: [...quiet, ...burst], labels: (r: string) => (r === 'e:quake' ? ['quake'] : [r]), asOf: '2026-04-29' };
const built = buildActivity(input);
const days = new Map(built.flatMap(({ month, file }) => readActivityMonth(month, file)));

describe('activity', () => {
  it('one file a month, and reading it gives back every item', () => {
    expect(built.map((b) => b.month)).toEqual(['2026-03', '2026-04']);
    expect(days.get('2026-04-24')).toHaveLength(6);
    expect(days.get('2026-04-24')!.at(-1)).toEqual(['e:quake', 'e:usa']);
    expect(dailyNews(input.events, '2026-04-29').slice(-7)).toEqual([5, 6, 6, 6, 6, 6, 6]);
  });

  it('counts a window: of everybody, or only the news of one name', () => {
    const all = windowActivity(days, '2026-04-29', 7);
    expect(all.count.get('e:usa')).toBe(41);
    expect(all.ties.map((t) => [t.a, t.b, t.n])).toContainEqual(['e:quake', 'e:usa', 6]);
    const one = windowActivity(days, '2026-04-29', 7, 'e:quake');
    expect([...one.count]).toEqual([['e:quake', 6], ['e:usa', 6]]);
  });

  it('what grew is measured against its own usual share, so the biggest is not always first', () => {
    expect(rising(days, '2026-04-29', 7)).toEqual(['e:quake']);
    expect(rising(days, '2026-04-20', 7)).toEqual([]);
    expect(rising(days, '2026-04-29', 7, (r) => r !== 'e:quake')).toEqual([]);
    // Too early to say what is usual.
    expect(rising(days, '2026-03-12', 7)).toEqual([]);
  });

  it('the headline of a day names what grew, is verified and has a page', () => {
    const april = built[1].file;
    expect(april.heads['29'].ti).toBe('Venezuela quake kills 100');
    expect(april.heads['20']).toBeUndefined();
    const bad = buildActivity({ ...input, events: input.events.map((e) => (e.event.ti.includes('kills') ? { ...e, event: { ...e.event, u: 1 as const } } : e)) });
    expect(bad[1].file.heads['29']).toBeUndefined();
  });

  it('asks only for the months a window needs', () => {
    expect(monthsFor('2026-12-29', '7d')).toEqual(['2026-11', '2026-12']);
    expect(monthsFor('2026-12-29', '30d')).toEqual(['2026-11', '2026-12']);
    expect(monthsFor('2026-03-10', '7d')).toEqual(['2026-03']);
    expect(monthsUntil('2027-01-02')).toHaveLength(11);
  });
});
