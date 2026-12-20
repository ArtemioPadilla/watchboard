import { describe, it, expect } from 'vitest';
import { isLocaleFileServable, isLocaleFileUsable, isTranslationCurrent, newestEntryDate, projectionHash, recordedTranslationHash, servedLocaleData, spliceTranslation, translatableStrings, unwrapModule, type RecordedHash } from './locale-data';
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
const v2 = (hash: string | null): RecordedHash | null => (hash ? { version: 2, hash } : null);
const hashesFile = (locale: string, hashes: Record<string, string>, version: number = 2) =>
  ({ version, locales: { [locale]: { lastTranslated: '2026-12-13T22:40:00Z', hashes } } });

describe('recordedTranslationHash', () => {
  const h = sha256('x');

  it('returns the hash recorded for this locale and file', () => {
    expect(recordedTranslationHash(hashesFile('es', { 'kpis.json': h }), 'es', 'kpis.json')).toEqual({ version: 2, hash: h });
    expect(recordedTranslationHash(hashesFile('es', { 'events/2026-12-01.json': h }), 'es', 'events/2026-12-01.json')).toEqual({ version: 2, hash: h });
  });

  it('is null for a missing file, another locale, or a missing hash file', () => {
    expect(recordedTranslationHash(hashesFile('es', { 'kpis.json': h }), 'es', 'meta.json')).toBeNull();
    expect(recordedTranslationHash(hashesFile('fr', { 'kpis.json': h }), 'es', 'kpis.json')).toBeNull();
    expect(recordedTranslationHash(undefined, 'es', 'kpis.json')).toBeNull();
  });

  it('ignores a version-1 file: its one locale field was overwritten by every run', () => {
    expect(recordedTranslationHash({ locale: 'es', hashes: { 'kpis.json': h } }, 'es', 'kpis.json')).toBeNull();
    expect(recordedTranslationHash(hashesFile('es', { 'kpis.json': h }, 1), 'es', 'kpis.json')).toBeNull();
  });

  it('ignores values that are not a sha256 hex digest', () => {
    expect(recordedTranslationHash(hashesFile('es', { 'kpis.json': 'abc' }), 'es', 'kpis.json')).toBeNull();
    expect(recordedTranslationHash({ version: 2, locales: { es: { hashes: { 'kpis.json': 42 } } } }, 'es', 'kpis.json')).toBeNull();
    expect(recordedTranslationHash({ version: 2, locales: { es: {} } }, 'es', 'kpis.json')).toBeNull();
  });

  it('does not read inherited properties', () => {
    expect(recordedTranslationHash(hashesFile('es', {}), 'es', 'constructor')).toBeNull();
    expect(recordedTranslationHash({ version: 2, locales: {} }, 'toString', 'kpis.json')).toBeNull();
  });
});

describe('isLocaleFileServable (version 2: bytes of the whole English file)', () => {
  const enKpis = [{ id: 'deaths', label: 'Deaths', value: '1,200' }];
  const esKpis = [{ id: 'deaths', label: 'Muertes', value: '1,200' }];

  it('serves a translation of exactly the English bytes on disk', () => {
    const h = sha256(bytes(enKpis));
    expect(isLocaleFileServable({ rel: 'kpis.json', recorded: v2(h), englishBytesHash: () => h, enData: enKpis, localeData: esKpis })).toBe(true);
  });

  it('falls back once the English changed after the translation, even with the same ids', () => {
    const translatedFrom = sha256(bytes(enKpis));
    const enNow = [{ id: 'deaths', label: 'Deaths', value: '1,350' }];
    expect(isLocaleFileServable({
      rel: 'kpis.json', recorded: v2(translatedFrom), englishBytesHash: () => sha256(bytes(enNow)), enData: enNow, localeData: esKpis,
    })).toBe(false);
  });

  it('falls back with no recorded hash, or no English file', () => {
    const h = sha256(bytes(enKpis));
    expect(isLocaleFileServable({ rel: 'kpis.json', recorded: v2(null), englishBytesHash: () => h, enData: enKpis, localeData: esKpis })).toBe(false);
    expect(isLocaleFileServable({ rel: 'kpis.json', recorded: v2(h), englishBytesHash: () => null, enData: undefined, localeData: esKpis })).toBe(false);
    expect(isLocaleFileServable({ rel: 'kpis.json', recorded: v2(h), englishBytesHash: () => h, enData: enKpis, localeData: undefined })).toBe(false);
  });

  it('still requires the English ids, even on a hash match', () => {
    const h = sha256(bytes(enKpis));
    expect(isLocaleFileServable({
      rel: 'kpis.json', recorded: v2(h), englishBytesHash: () => h, enData: enKpis, localeData: [{ id: 'other', label: 'Otro' }],
    })).toBe(false);
    const enEvents = [{ id: 'ev-a', title: 'A' }, { id: 'ev-b', title: 'B' }];
    const he = sha256(bytes(enEvents));
    expect(isLocaleFileServable({
      rel: 'events/2026-12-01.json', recorded: v2(he), englishBytesHash: () => he, enData: enEvents, localeData: [{ id: 'ev-a', title: 'A (es)' }],
    })).toBe(false);
  });

  it('still requires the meta stamp and the newest digest, even on a hash match', () => {
    const enMeta = { lastUpdated: '2026-12-13T14:00:00Z' };
    const hm = sha256(bytes(enMeta));
    expect(isLocaleFileServable({
      rel: 'meta.json', recorded: v2(hm), englishBytesHash: () => hm, enData: enMeta, localeData: { lastUpdated: '2026-04-13T00:00:00Z' },
    })).toBe(false);
    expect(isLocaleFileServable({
      rel: 'meta.json', recorded: v2(hm), englishBytesHash: () => hm, enData: enMeta, localeData: { lastUpdated: '2026-12-13T14:00:00Z' },
    })).toBe(true);
    const enDigests = [{ date: '2026-12-13' }, { date: '2026-12-12' }];
    const hd = sha256(bytes(enDigests));
    expect(isLocaleFileServable({
      rel: 'digests.json', recorded: v2(hd), englishBytesHash: () => hd, enData: enDigests, localeData: [{ date: '2026-12-12' }],
    })).toBe(false);
    // Partial digests (the translator may stop early) are fine while they hold the newest.
    expect(isLocaleFileServable({
      rel: 'digests.json', recorded: v2(hd), englishBytesHash: () => hd, enData: enDigests, localeData: [{ date: '2026-12-13' }],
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
      recorded: recordedTranslationHash(recorded, 'es', rel),
      englishBytesHash: () => sha256(bytes(enMonday[rel])),
      enData: enMonday[rel],
      localeData: es[rel],
    }));
    expect(served).toEqual(['kpis.json', 'events/2026-12-01.json']);
    // The same files for another locale: nothing recorded, nothing served.
    expect(Object.keys(enMonday).some(rel => recordedTranslationHash(recorded, 'pt', rel) !== null)).toBe(false);
  });
});

// ── Version 3: the hash covers the translatable text only ──
describe('translatable projection (version 3)', () => {
  const enKpis = [
    { id: 'deaths', label: 'Deaths', value: '1,200', lastUpdated: '2026-12-01', source: 'UN' },
    { id: 'idps', label: 'Displaced', value: '3M', contestNote: '' },
  ];
  const esKpis = [
    { id: 'deaths', label: 'Muertes', value: '1,200', lastUpdated: '2026-12-01', source: 'UN' },
    { id: 'idps', label: 'Desplazados', value: '3M', contestNote: '' },
  ];
  const recorded = (en: unknown, prefix?: number, rel = 'kpis.json'): RecordedHash => ({ version: 3, hash: projectionHash(rel, en, prefix)! });
  const cand = (rel: string, rec: RecordedHash | null, enData: unknown, localeData: unknown) =>
    ({ rel, recorded: rec, englishBytesHash: () => null, enData, localeData });

  it('lists every string at a translatable field with its path, empty ones included', () => {
    expect(translatableStrings(enKpis, ['[].label', '[].contestNote'])).toEqual([
      ['[0].label', 'Deaths'], ['[1].label', 'Displaced'], ['[1].contestNote', ''],
    ]);
    expect(translatableStrings({ heroHeadline: 'A', lastUpdated: 'x' }, ['heroHeadline'])).toEqual([['heroHeadline', 'A']]);
  });

  it('does not move when a value, date or source moves; moves when text or order does', () => {
    const base = projectionHash('kpis.json', enKpis);
    expect(projectionHash('kpis.json', [{ ...enKpis[0], value: '1,350', lastUpdated: '2026-12-20', source: 'OCHA' }, enKpis[1]])).toBe(base);
    expect(projectionHash('kpis.json', [{ ...enKpis[0], label: 'Deaths (UN)' }, enKpis[1]])).not.toBe(base);
    expect(projectionHash('kpis.json', [enKpis[1], enKpis[0]])).not.toBe(base);
    expect(projectionHash('nothing.json', enKpis)).toBeNull();
  });

  it('serves the translation with today\'s values after a non-translatable edit', () => {
    const rec = recorded(enKpis);
    const enNow = [{ ...enKpis[0], value: '1,350', lastUpdated: '2026-12-20', deltaDetail: { value: '+150', direction: 'up' } }, enKpis[1]];
    const served = servedLocaleData(cand('kpis.json', rec, enNow, esKpis)) as Array<Record<string, unknown>>;
    expect(served.map((k) => k.label)).toEqual(['Muertes', 'Desplazados']);
    expect(served[0].value).toBe('1,350');
    expect(served[0].lastUpdated).toBe('2026-12-20');
    expect(served[0].deltaDetail).toEqual({ value: '+150', direction: 'up' });
    // Key order and everything else is the English file's.
    expect(Object.keys(served[0])).toEqual(Object.keys(enNow[0]));
  });

  it('falls back to English when the English text changed, or the translation lacks a string', () => {
    const rec = recorded(enKpis);
    expect(servedLocaleData(cand('kpis.json', rec, [{ ...enKpis[0], label: 'Deaths (UN)' }, enKpis[1]], esKpis))).toBeUndefined();
    expect(servedLocaleData(cand('kpis.json', rec, enKpis, [{ ...esKpis[0], label: 7 }, esKpis[1]]))).toBeUndefined();
    expect(servedLocaleData(cand('kpis.json', null, enKpis, esKpis))).toBeUndefined();
    expect(servedLocaleData(cand('kpis.json', rec, undefined, esKpis))).toBeUndefined();
  });

  it('keeps today\'s meta stamp, so a hero whose text did not change is served after the nightly', () => {
    const enSunday = { heroHeadline: 'Talks stall', lastUpdated: '2026-12-13T14:00:00Z', dayCount: 10 };
    const es = { heroHeadline: 'Se estancan las negociaciones', lastUpdated: '2026-12-13T14:00:00Z', dayCount: 10 };
    const enMonday = { heroHeadline: 'Talks stall', lastUpdated: '2026-12-14T14:00:00Z', dayCount: 11 };
    const served = servedLocaleData(cand('meta.json', recorded(enSunday, undefined, 'meta.json'), enMonday, es)) as typeof es;
    expect(served).toEqual({ heroHeadline: 'Se estancan las negociaciones', lastUpdated: '2026-12-14T14:00:00Z', dayCount: 11 });
  });

  it('digests: a prefix stays served until a new English digest arrives', () => {
    const en = [
      { date: '2026-12-13', title: 'B', summary: 'b', provenance: { method: 'llm' } },
      { date: '2026-12-12', title: 'A', summary: 'a' },
    ];
    const es = [{ date: '2026-12-13', title: 'B (es)', summary: 'b (es)', provenance: { method: 'llm' } }];
    const rec = recorded(en, 1, 'digests.json');
    const stamped = [{ ...en[0], provenance: { method: 'llm', generatedAt: '2026-12-13T15:00:00Z' } }, en[1]];
    expect(servedLocaleData(cand('digests.json', rec, stamped, es))).toEqual([{ ...stamped[0], title: 'B (es)', summary: 'b (es)' }]);
    const newer = [{ date: '2026-12-14', title: 'C', summary: 'c' }, ...en];
    expect(servedLocaleData(cand('digests.json', rec, newer, es))).toBeUndefined();
  });

  it('never mutates the English or the locale data', () => {
    const en = structuredClone(enKpis);
    const es = structuredClone(esKpis);
    spliceTranslation('kpis.json', en, es);
    expect(en).toEqual(enKpis);
    expect(es).toEqual(esKpis);
  });

  it('reads version-3 files', () => {
    const h = projectionHash('kpis.json', enKpis)!;
    expect(recordedTranslationHash({ version: 3, locales: { es: { hashes: { 'kpis.json': h } } } }, 'es', 'kpis.json')).toEqual({ version: 3, hash: h });
    expect(recordedTranslationHash({ version: 4, locales: { es: { hashes: { 'kpis.json': h } } } }, 'es', 'kpis.json')).toBeNull();
  });

  it('isLocaleFileServable agrees with servedLocaleData', () => {
    expect(isLocaleFileServable(cand('kpis.json', recorded(enKpis), enKpis, esKpis))).toBe(true);
  });
});
