import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { publishedEcon, publishedPolitical, seriesDateLabel } from './evidence';
import { loadTrackerData } from './data';
import { SeriesSchema, QuoteSourceSchema } from './schemas';

const person = { id: 'p', name: 'P', role: 'Minister', avatar: 'us', initial: 'P', quote: 'Some words.' };
const quoteSource = { name: 'UN News', url: 'https://news.un.org/x', date: '2026-11-17', tier: 1 as const };
const card = { id: 'e', label: 'Oil', value: '$80', change: '+1', direction: 'up' as const, sparkData: [1, 2], color: 'red', source: 'EIA' };

describe('published evidence', () => {
  it('a quote needs its source, a curve its dates and source; the rest of the row stays', () => {
    expect(publishedPolitical([person])).toEqual([{ id: 'p', name: 'P', role: 'Minister', avatar: 'us', initial: 'P' }]);
    expect(publishedPolitical([{ ...person, quoteSource }])).toEqual([{ ...person, quoteSource }]);
    const { sparkData: _s, ...plain } = card;
    expect(publishedEcon([card])).toEqual([plain]);
    const series = [{ date: '2026-01', value: 70 }, { date: '2026-02', value: 80 }];
    expect(publishedEcon([{ ...card, series }])).toEqual([plain]);
    expect(publishedEcon([{ ...card, series, seriesSource: { name: 'EIA', url: 'https://eia.gov/x', tier: 1 } }])[0].series).toEqual(series);
  });

  it('nothing unsourced leaves the loader, whatever the files hold', () => {
    const slugs = readdirSync('trackers').filter((s) => existsSync(`trackers/${s}/data/political.json`)).slice(0, 12);
    let hidden = 0;
    for (const slug of slugs) {
      const raw = JSON.parse(readFileSync(`trackers/${slug}/data/political.json`, 'utf8')) as Array<{ quote?: string; quoteSource?: unknown }>;
      hidden += raw.filter((p) => p.quote && !p.quoteSource).length;
      const d = loadTrackerData(slug);
      for (const p of d.political) expect(Boolean(p.quote)).toBe(Boolean(p.quoteSource));
      for (const e of d.econ) expect(e.sparkData).toBeUndefined();
      expect(d.political).toHaveLength(raw.length);
    }
    expect(hidden).toBeGreaterThan(0);
  });

  it('dates: a series is dated and ordered, a quote is not from the future', () => {
    expect(SeriesSchema.safeParse([{ date: '2026-02', value: 1 }, { date: '2026-01', value: 2 }]).success).toBe(false);
    expect(SeriesSchema.safeParse([{ date: 'Jan', value: 1 }, { date: 'Feb', value: 2 }]).success).toBe(false);
    expect(QuoteSourceSchema.safeParse({ ...quoteSource, date: '2126-01-01' }).success).toBe(false);
    expect(QuoteSourceSchema.safeParse({ ...quoteSource, url: '' }).success).toBe(false);
    expect(seriesDateLabel('2026')).toBe('2026');
    expect(seriesDateLabel('2026-12', 'es')).toMatch(/dic.* 2026/);
  });
});
