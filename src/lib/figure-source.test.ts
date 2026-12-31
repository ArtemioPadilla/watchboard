import { describe, expect, it } from 'vitest';
import { dataDate, newestDay, withCheckedDay } from './figure-date';
import { figureSource, sourceLineLang, isPublisherNamed } from './figure-source';

describe('isPublisherNamed', () => {
  it('knows a publisher by its names, its address or its initials', () => {
    for (const [url, text] of [
      ['https://english.wafa.ps/Pages/Details/177965', 'Gaza medical sources via WAFA (Dec 20, 2026)'],
      ['https://apnews.com/article/1', 'AP, Dec 3'],
      ['https://www.bls.gov/news.release/empsit.htm', 'Bureau of Labor Statistics'],
      ['https://www.ochaopt.org/content/1', 'UN OCHA Situation Report'],
      ['https://www.gob.mx/sedena/prensa/1', 'SEDENA official statement'],
      ['https://www.thenationalnews.com/a', 'The National, June 2026'],
      ['https://data.bis.org/topics/CBPOL', 'Banco de México target rate (BIS policy-rate series), 2026-12-15'],
    ]) expect(isPublisherNamed(url, text), url).toBe(true);
  });
  it('does not take one for another', () => {
    expect(isPublisherNamed('https://www.bbc.com/news/1', 'Reuters')).toBe(false);
    expect(isPublisherNamed('https://apnews.com/a', 'Map of the region')).toBe(false);
    expect(isPublisherNamed('https://www.gob.mx/profeco/1', 'SEDENA')).toBe(false);
  });
});

describe('figureSource', () => {
  it('names the page when the line names somebody else, and cuts a long line whole', () => {
    expect(figureSource({ source: 'Reuters', sourceUrl: 'https://www.reuters.com/a' })).toEqual({ name: 'Reuters', url: 'https://www.reuters.com/a' });
    expect(figureSource({ source: 'Gaza Ministry of Health', sourceUrl: 'https://www.reuters.com/a' })).toMatchObject({ site: 'reuters.com' });
    const long = 'Reuters, '.repeat(40);
    expect(figureSource({ source: long })!.name.length).toBeLessThan(95);
    expect(figureSource({ source: long })!.full).toBe(long.trim());
    expect(figureSource({ source: '' })).toBeUndefined();
  });
});

describe('the two dates of a figure', () => {
  it('reads the day it is of out of its source', () => {
    expect(dataDate('UN HRMMU via Ukrainska Pravda (Nov 17, 2026; through Oct 2026)', '2026-12-21')).toBe('2026-10');
    expect(newestDay('Up from ~$84.67 (Dec 15); down 2% on Dec 23', '2026-12-24')).toBeNull();
    expect(newestDay('Up from ~$84.67 (Dec 15); down 2% on Dec 23', '2026-12-24', true)).toBe('2026-12-23');
  });
  it('was not checked before the page it cites', () => {
    const row = (source: string) => ({ source, lastUpdated: '2026-09-21' });
    expect(withCheckedDay([row('Rosstat, Sep 25 2026')], '2026-12-24')[0].lastUpdated).toBe('2026-09-25');
    // A day without a year is often an anniversary; one ahead is a plan.
    for (const s of ['National September 11 Memorial', 'NATO meeting June 18', 'due Dec 30, 2026']) expect(withCheckedDay([row(s)], '2026-12-24')[0].lastUpdated).toBe('2026-09-21');
  });
});

it('knows a line in English from a name', () => {
  for (const t of ["UN's DiCarlo to Security Council, via SANA (Dec 2026)", 'DeepState (19.25% at the end of 2025)', 'Ukrainian General Staff figures']) expect(sourceLineLang(t), t).toBe('en');
  for (const t of ['INEGI', 'Reuters, 24 Dec', 'Banxico']) expect(sourceLineLang(t), t).toBeUndefined();
});
