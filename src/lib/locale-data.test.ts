import { describe, it, expect } from 'vitest';
import { isLocaleFileServable, isLocaleFileUsable, isTranslationCurrent, newestEntryDate, recordedSourceHash, unwrapModule } from './locale-data';
import { sha256 } from '../../scripts/lib/translation-run';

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

// ── Per-file rule: the recorded English hash must equal today's English ──
// `recorded` is what scripts/lib/translation-run.ts writes after validation
// (sha256 of the English bytes it translated); `bytes` stands for the English
// file as it is on disk now.
const bytes = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const hashesFile = (locale: string, hashes: Record<string, string>, version: number = 2) =>
  ({ version, locales: { [locale]: { lastTranslated: '2026-12-13T22:40:00Z', hashes } } });

describe('recordedSourceHash', () => {
  const h = sha256('x');

  it('returns the hash recorded for this locale and file', () => {
    expect(recordedSourceHash(hashesFile('es', { 'kpis.json': h }), 'es', 'kpis.json')).toBe(h);
    expect(recordedSourceHash(hashesFile('es', { 'events/2026-12-01.json': h }), 'es', 'events/2026-12-01.json')).toBe(h);
  });

  it('is null for a missing file, another locale, or a missing hash file', () => {
    expect(recordedSourceHash(hashesFile('es', { 'kpis.json': h }), 'es', 'meta.json')).toBeNull();
    expect(recordedSourceHash(hashesFile('fr', { 'kpis.json': h }), 'es', 'kpis.json')).toBeNull();
    expect(recordedSourceHash(undefined, 'es', 'kpis.json')).toBeNull();
  });

  it('ignores a version-1 file: its one locale field was overwritten by every run', () => {
    expect(recordedSourceHash({ locale: 'es', hashes: { 'kpis.json': h } }, 'es', 'kpis.json')).toBeNull();
    expect(recordedSourceHash(hashesFile('es', { 'kpis.json': h }, 1), 'es', 'kpis.json')).toBeNull();
  });

  it('ignores values that are not a sha256 hex digest', () => {
    expect(recordedSourceHash(hashesFile('es', { 'kpis.json': 'abc' }), 'es', 'kpis.json')).toBeNull();
    expect(recordedSourceHash({ version: 2, locales: { es: { hashes: { 'kpis.json': 42 } } } }, 'es', 'kpis.json')).toBeNull();
    expect(recordedSourceHash({ version: 2, locales: { es: {} } }, 'es', 'kpis.json')).toBeNull();
  });

  it('does not read inherited properties', () => {
    expect(recordedSourceHash(hashesFile('es', {}), 'es', 'constructor')).toBeNull();
    expect(recordedSourceHash({ version: 2, locales: {} }, 'toString', 'kpis.json')).toBeNull();
  });
});

describe('isLocaleFileServable', () => {
  const enKpis = [{ id: 'deaths', label: 'Deaths', value: '1,200' }];
  const esKpis = [{ id: 'deaths', label: 'Muertes', value: '1,200' }];

  it('serves a translation of exactly the English bytes on disk', () => {
    const h = sha256(bytes(enKpis));
    expect(isLocaleFileServable({ rel: 'kpis.json', recordedHash: h, englishHash: h, enData: enKpis, localeData: esKpis })).toBe(true);
  });

  it('falls back once the English changed after the translation, even with the same ids', () => {
    const translatedFrom = sha256(bytes(enKpis));
    const enNow = [{ id: 'deaths', label: 'Deaths', value: '1,350' }];
    expect(isLocaleFileServable({
      rel: 'kpis.json', recordedHash: translatedFrom, englishHash: sha256(bytes(enNow)), enData: enNow, localeData: esKpis,
    })).toBe(false);
  });

  it('falls back with no recorded hash, or no English file', () => {
    const h = sha256(bytes(enKpis));
    expect(isLocaleFileServable({ rel: 'kpis.json', recordedHash: null, englishHash: h, enData: enKpis, localeData: esKpis })).toBe(false);
    expect(isLocaleFileServable({ rel: 'kpis.json', recordedHash: h, englishHash: null, enData: undefined, localeData: esKpis })).toBe(false);
    expect(isLocaleFileServable({ rel: 'kpis.json', recordedHash: h, englishHash: h, enData: enKpis, localeData: undefined })).toBe(false);
  });

  it('still requires the English ids, even on a hash match', () => {
    const h = sha256(bytes(enKpis));
    expect(isLocaleFileServable({
      rel: 'kpis.json', recordedHash: h, englishHash: h, enData: enKpis, localeData: [{ id: 'other', label: 'Otro' }],
    })).toBe(false);
    const enEvents = [{ id: 'ev-a', title: 'A' }, { id: 'ev-b', title: 'B' }];
    const he = sha256(bytes(enEvents));
    expect(isLocaleFileServable({
      rel: 'events/2026-12-01.json', recordedHash: he, englishHash: he, enData: enEvents, localeData: [{ id: 'ev-a', title: 'A (es)' }],
    })).toBe(false);
  });

  it('still requires the meta stamp and the newest digest, even on a hash match', () => {
    const enMeta = { lastUpdated: '2026-12-13T14:00:00Z' };
    const hm = sha256(bytes(enMeta));
    expect(isLocaleFileServable({
      rel: 'meta.json', recordedHash: hm, englishHash: hm, enData: enMeta, localeData: { lastUpdated: '2026-04-13T00:00:00Z' },
    })).toBe(false);
    expect(isLocaleFileServable({
      rel: 'meta.json', recordedHash: hm, englishHash: hm, enData: enMeta, localeData: { lastUpdated: '2026-12-13T14:00:00Z' },
    })).toBe(true);
    const enDigests = [{ date: '2026-12-13' }, { date: '2026-12-12' }];
    const hd = sha256(bytes(enDigests));
    expect(isLocaleFileServable({
      rel: 'digests.json', recordedHash: hd, englishHash: hd, enData: enDigests, localeData: [{ date: '2026-12-12' }],
    })).toBe(false);
    // Partial digests (the translator may stop early) are fine while they hold the newest.
    expect(isLocaleFileServable({
      rel: 'digests.json', recordedHash: hd, englishHash: hd, enData: enDigests, localeData: [{ date: '2026-12-13' }],
    })).toBe(true);
  });

  it('mixes per file within one tracker: only files whose English did not move stay translated', () => {
    // Sunday's es run translated four files; Monday's nightly rewrote meta and
    // added a partition for the day. Kpis and last week's partition did not move.
    const enSunday: Record<string, unknown> = {
      'meta.json': { lastUpdated: '2026-12-13T14:00:00Z', heroHeadline: 'Talks stall' },
      'kpis.json': enKpis,
      'events/2026-12-01.json': [{ id: 'ev-1', title: 'Ceasefire signed' }],
      'events/2026-12-13.json': [{ id: 'ev-2', title: 'Talks stall' }],
    };
    const es: Record<string, unknown> = {
      'meta.json': { lastUpdated: '2026-12-13T14:00:00Z', heroHeadline: 'Se estancan las negociaciones' },
      'kpis.json': esKpis,
      'events/2026-12-01.json': [{ id: 'ev-1', title: 'Se firma el alto el fuego' }],
      'events/2026-12-13.json': [{ id: 'ev-2', title: 'Se estancan las negociaciones' }],
    };
    const recorded = hashesFile('es', Object.fromEntries(Object.entries(enSunday).map(([k, v]) => [k, sha256(bytes(v))])));
    const enMonday: Record<string, unknown> = {
      ...enSunday,
      'meta.json': { lastUpdated: '2026-12-14T14:00:00Z', heroHeadline: 'Talks resume' },
      'events/2026-12-13.json': [{ id: 'ev-2', title: 'Talks stall' }, { id: 'ev-3', title: 'Late strike' }],
      'events/2026-12-14.json': [{ id: 'ev-4', title: 'Talks resume' }],
    };
    const served = Object.keys(enMonday).filter(rel => isLocaleFileServable({
      rel,
      recordedHash: recordedSourceHash(recorded, 'es', rel),
      englishHash: sha256(bytes(enMonday[rel])),
      enData: enMonday[rel],
      localeData: es[rel],
    }));
    expect(served).toEqual(['kpis.json', 'events/2026-12-01.json']);
    // The same files for another locale: nothing recorded, nothing served.
    expect(Object.keys(enMonday).some(rel => recordedSourceHash(recorded, 'pt', rel) !== null)).toBe(false);
  });
});
