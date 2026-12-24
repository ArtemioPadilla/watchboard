import { describe, expect, it } from 'vitest';
import { csvCell, eventsCsv, figuresCsv, toCsv } from './csv';

describe('csv', () => {
  it('quotes what needs it', () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell(null)).toBe('');
    expect(toCsv([['á', 1]])).toBe('\uFEFFá,1\r\n');
  });

  it('a cell cannot be a formula, and a signed number stays a number', () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    for (const bad of ['+cmd|x', '-2+3', '@SUM(A1)', '\t=1']) expect(csvCell(bad).startsWith("'"), bad).toBe(true);
    for (const ok of ['-0.2%', '+1,300', '-5']) expect(csvCell(ok).replace(/"/g, ''), ok).toBe(ok);
  });

  it('a figure has its own date and says if it is disputed', () => {
    const [, row] = figuresCsv([{ id: 'k', label: 'Killed', value: '~7,039+', color: 'red', source: 'HRANA', contested: true, contestNote: 'Iran says less', lastUpdated: '2026-09-13' } as never]).split('\r\n');
    expect(row).toBe('Killed,"~7,039+",,2026-09-13,HRANA,yes,Iran says less');
  });

  it('an event keeps its date as written when it is no day, its mark and its best tier', () => {
    const csv = eventsCsv([{ events: [{ id: 'e', year: 'March 1916', title: 'T', detail: 'D', type: 'military', status: 'unverified', sources: [{ name: 'A', tier: 3, url: 'https://a.test' }, { name: 'B', tier: 2 }] } as never] }], () => null);
    expect(csv.split('\r\n')[1]).toBe('March 1916,T,D,military,unverified,A; B,https://a.test,2,e');
  });
});
