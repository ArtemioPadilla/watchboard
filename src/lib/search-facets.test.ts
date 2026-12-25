import { describe, expect, it } from 'vitest';
import {
  ENTITY_FACET_LIMIT,
  FACET_KEYS,
  buildFacets,
  cleanFacetValue,
  eventTypeValue,
  facetName,
  pagefindFilterAttr,
  periodOf,
  periodsBetween,
  topFacetEntities,
  topicValues,
  yearOf,
} from './search-facets';
import { SUPPORTED_LOCALES } from '../i18n/translations';

describe('periods', () => {
  it('is a year from 2000, a decade in the 20th century, a century from 1500, one bucket before', () => {
    expect(periodOf(2026, 'en')).toBe('2026');
    expect(periodOf(2000, 'en')).toBe('2000');
    expect(periodOf(1999, 'en')).toBe('1990–1999');
    expect(periodOf(1900, 'en')).toBe('1900–1909');
    expect(periodOf(1810, 'en')).toBe('1800–1899');
    expect(periodOf(1500, 'es')).toBe('1500–1599');
    expect(periodOf(1499, 'en')).toBe('Before 1500');
    expect(periodOf(-2_500_000, 'es')).toBe('Antes de 1500');
    expect(periodOf(-550, 'fr')).toBe('Avant 1500');
  });

  it('reads the year of ISO dates, negative years included', () => {
    expect(yearOf('2026-03-01')).toBe(2026);
    expect(yearOf('-0550-01-01')).toBe(-550);
    expect(yearOf('1810')).toBe(1810);
    expect(yearOf('Mar 1, 2026')).toBeUndefined();
    expect(yearOf(undefined)).toBeUndefined();
  });

  it('spans millions of years in a few dozen buckets, oldest first, without repeats', () => {
    const all = periodsBetween(-2_500_000, 2026, 'en');
    expect(all[0]).toBe('Before 1500');
    expect(all).toContain('1500–1599');
    expect(all).toContain('1800–1899');
    expect(all).toContain('1940–1949');
    expect(all.at(-1)).toBe('2026');
    expect(new Set(all).size).toBe(all.length);
    // 1 + 4 centuries + 10 decades + 27 years
    expect(all).toHaveLength(42);
    expect(periodsBetween(1995, 2002, 'en')).toEqual(['1990–1999', '2000', '2001', '2002']);
    expect(periodsBetween(2026, 2026, 'en')).toEqual(['2026']);
    expect(periodsBetween(2027, 2026, 'en')).toEqual([]);
  });
});

describe('values', () => {
  it('labels topics in the page locale and skips unknown ids', () => {
    expect(topicValues(['armed-conflict', 'not-a-topic'], 'en')).toEqual(['Armed conflict']);
    expect(topicValues(['armed-conflict'], 'es')).toEqual(['Conflicto armado']);
    expect(topicValues(undefined, 'en')).toEqual([]);
  });

  it('uses the event-type group, as the badge does, with "other" for unmapped text', () => {
    expect(eventTypeValue('diplomatic', 'en')).toBe('Diplomacy');
    expect(eventTypeValue('diplomatic', 'es')).toBe('Diplomacia');
    expect(eventTypeValue('military', 'en')).toBe('Conflict');
    expect(eventTypeValue('zz-no-such-type', 'en')).toBe(eventTypeValue(undefined, 'en'));
  });

  it('drops angle brackets (Pagefind writes values with innerHTML) and collapses whitespace', () => {
    expect(cleanFacetValue('  <img src=x onerror=alert(1)>Hamas\n ')).toBe('img src=x onerror=alert(1)Hamas');
    expect(cleanFacetValue('Nuclear  weapons,\tproliferation')).toBe('Nuclear weapons, proliferation');
    const long = cleanFacetValue('word '.repeat(40));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('word')).toBe(true);
  });
});

describe('top entities', () => {
  it('keeps only entities with a page, most facts first, ties by id, up to the limit', () => {
    const ents = [
      { id: 'Q3', facts: 5, page: { indexable: true } },
      { id: 'Q1', facts: 9, page: { indexable: true } },
      { id: 'Q2', facts: 99, page: { indexable: false } },
      { id: 'Q0', facts: 5, page: { indexable: true } },
    ];
    expect([...topFacetEntities(ents, 2)]).toEqual(['Q1', 'Q0']);
    expect(topFacetEntities(ents).has('Q2')).toBe(false);
    expect(ENTITY_FACET_LIMIT).toBeLessThanOrEqual(60);
  });
});

describe('buildFacets', () => {
  it('orders by key, names in the locale, drops empty values and repeats', () => {
    const facets = buildFacets(
      { period: ['2026', '2026'], tracker: ['Iran Conflict'], topic: ['Armed conflict', '', undefined], type: ['Conflict'] },
      'en',
    );
    expect(facets.map((f) => [f.key, f.name, f.value])).toEqual([
      ['topic', 'Subject', 'Armed conflict'],
      ['type', 'Event type', 'Conflict'],
      ['tracker', 'Topic', 'Iran Conflict'],
      ['period', 'Period', '2026'],
    ]);
    expect(pagefindFilterAttr(facets[0])).toBe('Subject[data-value]');
    expect(buildFacets({ topic: ['Conflicto'] }, 'es')[0].name).toBe('Asunto');
  });

  it('has a filter name in every locale that Pagefind can parse as a key', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const names = FACET_KEYS.map((k) => facetName(k, locale));
      expect(new Set(names).size, locale).toBe(FACET_KEYS.length);
      // `key[attr]` and `key:value` are Pagefind's own syntax.
      for (const n of names) expect(n, `${locale} ${n}`).toMatch(/^[^[\]:,]+$/);
    }
  });
});
