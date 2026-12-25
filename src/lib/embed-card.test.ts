import { describe, expect, it } from 'vitest';
import { embedCardTexts, EMBED_FIGURES } from './embed-card';
import { embedIsFresh } from './embed';
import type { KpiItem } from './schemas';

const kpi = (over: Partial<KpiItem>): KpiItem => ({ id: 'k', label: 'Zzz label nobody translated', value: '12', color: '#fff', source: 'UN', lastUpdated: '2026-12-01', ...over }) as KpiItem;

describe('embedCardTexts', () => {
  it('takes the Spanish name from the table, also when it is written the same', () => {
    expect(embedCardTexts({ slug: 'ukraine-war', shortName: 'Ukraine War' }, []).name.attrs['data-es']).toBe('Guerra en Ucrania');
    // Once every language's memory has the name, and it is the same in all, it needs no attribute.
    const same = embedCardTexts({ slug: 'cdmx', shortName: 'CDMX' }, []).name;
    expect('data-i18n' in same.attrs ? same.attrs['data-es'] : same.text).toBe('CDMX');
  });

  it('leaves out the languages that have no translation, so the script marks them as English', () => {
    const [{ label }] = embedCardTexts({ slug: 'x', shortName: 'X' }, [kpi({})]).figures;
    expect(label).toEqual({ text: 'Zzz label nobody translated', attrs: { 'data-i18n': '' } });
  });

  it('says a figure in Spanish by its rules, and a bare number with the separators of each language', () => {
    const { figures } = embedCardTexts({ slug: 'x', shortName: 'X' }, [kpi({ value: 'Up to 13 killed' }), kpi({ value: '132,828' })]);
    expect(figures[0].value.attrs['data-es']).toBe('Hasta 13 muertos');
    expect(figures[1].value).toMatchObject({ text: '132,828', attrs: { 'data-es': '132,828', 'data-fr': '132\u202f828', 'data-pt': '132.828' } });
  });

  it('gives the days the figures shown were checked, not those of the ones left out', () => {
    const list = [kpi({ lastUpdated: '2026-09-13' }), kpi({ lastUpdated: '2026-10-30' }), kpi({ lastUpdated: '2026-10-02' }), kpi({ lastUpdated: '2020-01-01' })];
    const { figures, checked } = embedCardTexts({ slug: 'x', shortName: 'X' }, list);
    expect(figures).toHaveLength(EMBED_FIGURES);
    expect(checked!.text.replace(/\s/g, ' ')).toBe('Figures checked: Sep 13 – Oct 30, 2026');
    expect(checked!.attrs['data-es']).toContain('Cifras revisadas: 13');
  });

  it('keeps the number and leaves its note to the page', () => {
    const { figures } = embedCardTexts({ slug: 'x', shortName: 'X' }, [kpi({ value: '13,759 confirmed in DRC (Dec 22, WHO)', contested: true }), kpi({ value: '23 (Pentagon tally, per Oct 30 reports)' })]);
    expect(figures.map((f) => f.value.text)).toEqual(['13,759 confirmed in DRC', '23']);
    expect(figures.map((f) => f.contested)).toEqual([true, false]);
  });

  it('is as old as its oldest figure', () => {
    const { oldest } = embedCardTexts({ slug: 'x', shortName: 'X' }, [kpi({ lastUpdated: '2026-12-23' }), kpi({ lastUpdated: '2026-09-13' })]);
    expect(oldest).toBe('2026-09-13T00:00:00.000Z');
    expect(embedIsFresh(oldest!, new Date('2026-12-24T12:00:00Z'))).toBe(false);
    expect(embedIsFresh('2026-12-11', new Date('2026-12-24T12:00:00Z'))).toBe(true);
  });

  it('one day is one date; counters and closed figures give none', () => {
    const say = (...k: Partial<KpiItem>[]) => embedCardTexts({ slug: 'x', shortName: 'X' }, k.map(kpi)).checked?.text;
    expect(say({}, {})).toBe('Figures checked: Dec 1, 2026');
    expect(say({ dayCounter: { from: 'startDate' } } as never, { static: true } as never, { lastUpdated: undefined })).toBeUndefined();
  });
});
