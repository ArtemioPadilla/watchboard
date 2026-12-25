import { describe, expect, it } from 'vitest';
import { check, draw, isoWeek, sample, type Drawn } from './figure-sample';

const row = (id: string, value: string): Drawn => ({ tracker: 't', section: 'kpis', id, label: id, value, source: 'WHO', sourceUrl: `https://who.int/news/${id}-2026` });
const rows = Array.from({ length: 12 }, (_, i) => row(`f${i}`, `${100 + i} people`));
const filler = 'x '.repeat(1000);

describe('the weekly draw', () => {
  it('is the same for a week whoever runs it, and another the week after', () => {
    const order = (w: string, r = rows) => draw(r, w).map((x) => x.id);
    expect(order('2026-W52')).toEqual(order('2026-W52', [...rows].reverse()));
    expect(order('2026-W52')).not.toEqual(order('2026-W53'));
    expect([isoWeek('2026-12-24'), isoWeek('2027-01-01'), isoWeek('2027-01-04')]).toEqual(['2026-W52', '2026-W53', '2027-W01']);
  });
  it('a table in billions prints the figure without its unit', async () => {
    const read = async () => ({ status: 200, text: `${filler} deficits, in billions of dollars, Mexico ($196.9), Vietnam ($178.2)` });
    expect(await check(row('m', '$196.9B'), read)).toBe('same');
    expect(await check(row('m', '$96.9B'), read)).toBe('differs');
  });
  it('a page read whole without the figure differs; one that refuses or says nothing is replaced', async () => {
    const [a, b, c] = draw(rows, '2026-W52');
    const { checked, unreadable } = await sample(rows, '2026-W52', async (url) => {
      const r = rows.find((x) => x.sourceUrl === url)!;
      if (r === a) return { status: 403, text: '' };
      if (r === b) return { status: 200, text: 'Loading' };
      return { status: 200, text: r === c ? filler : `${filler} ${r.value} died` };
    }, 5);
    expect(checked.map((x) => x.id)).not.toContain(a.id);
    expect([checked.length, unreadable, checked.filter((x) => x.result === 'differs').map((x) => x.id)]).toEqual([5, 2, [c.id]]);
  });
});
