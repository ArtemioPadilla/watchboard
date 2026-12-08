import { describe, it, expect } from 'vitest';
import { isLocaleFileUsable, isTranslationCurrent, newestEntryDate, unwrapModule } from './locale-data';

describe('isTranslationCurrent', () => {
  it('rejects a locale meta older than the English (the April es/pt case)', () => {
    expect(
      isTranslationCurrent({ lastUpdated: '2026-12-07T18:00:00Z' }, { lastUpdated: '2026-04-13T19:20:08.000Z' }),
    ).toBe(false);
  });

  it('rejects a locale meta even one second older than the English', () => {
    expect(
      isTranslationCurrent({ lastUpdated: '2026-12-07T18:00:00Z' }, { lastUpdated: '2026-12-07T17:59:59Z' }),
    ).toBe(false);
  });

  it('accepts a translation of the current English (stamps equal, mixed formats)', () => {
    expect(
      isTranslationCurrent({ lastUpdated: '2026-11-30T05:30:00Z' }, { lastUpdated: '2026-11-30T05:30:00.000Z' }),
    ).toBe(true);
  });

  it('accepts a locale meta newer than the English', () => {
    expect(isTranslationCurrent({ lastUpdated: '2026-11-30' }, { lastUpdated: '2026-12-01' })).toBe(true);
  });

  it('treats a missing or unparseable stamp on either side as not current', () => {
    expect(isTranslationCurrent({ lastUpdated: '2026-11-30' }, {})).toBe(false);
    expect(isTranslationCurrent({}, { lastUpdated: '2026-11-30' })).toBe(false);
    expect(isTranslationCurrent({ lastUpdated: '2026-11-30' }, { lastUpdated: 'April' })).toBe(false);
    expect(isTranslationCurrent(undefined, { lastUpdated: '2026-11-30' })).toBe(false);
    expect(isTranslationCurrent({ lastUpdated: '2026-11-30' }, undefined)).toBe(false);
  });
});

describe('isLocaleFileUsable', () => {
  const enDigests = [
    { date: '2026-12-07', title: 'Today' },
    { date: '2026-12-06', title: 'Yesterday' },
  ];

  it('rejects locale digests that stop before the newest English digest', () => {
    const localeDigests = [{ date: '2026-04-13', title: 'Abril' }];
    expect(isLocaleFileUsable('digests.json', enDigests, localeDigests)).toBe(false);
  });

  it('accepts locale digests that reach the newest English digest', () => {
    const localeDigests = [{ date: '2026-12-07', title: 'Hoy' }];
    expect(isLocaleFileUsable('digests.json', enDigests, localeDigests)).toBe(true);
  });

  it('rejects locale KPIs whose ids differ from the English set', () => {
    const en = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(isLocaleFileUsable('kpis.json', en, [{ id: 'a' }, { id: 'b' }])).toBe(false);
    expect(isLocaleFileUsable('kpis.json', en, [{ id: 'a' }, { id: 'b' }, { id: 'x' }])).toBe(false);
  });

  it('accepts locale KPIs with the same ids in any order', () => {
    const en = [{ id: 'a' }, { id: 'b' }];
    expect(isLocaleFileUsable('kpis.json', en, [{ id: 'b' }, { id: 'a' }])).toBe(true);
  });

  it('uses the locale file when there is no English counterpart, never when the locale file is absent', () => {
    expect(isLocaleFileUsable('meta.json', undefined, { lastUpdated: 'x' })).toBe(true);
    expect(isLocaleFileUsable('meta.json', { lastUpdated: 'x' }, undefined)).toBe(false);
  });
});

describe('helpers', () => {
  it('newestEntryDate ignores undated entries', () => {
    expect(newestEntryDate([{ date: '2026-01-02' }, {}, { date: '2026-03-04' }])).toBe(Date.parse('2026-03-04'));
    expect(newestEntryDate('nope')).toBeNull();
  });

  it('unwrapModule unwraps eager glob modules and passes raw JSON through', () => {
    expect(unwrapModule({ default: [1] })).toEqual([1]);
    expect(unwrapModule([1])).toEqual([1]);
  });
});
