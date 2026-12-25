import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CORRECTION_SECTIONS, CorrectionsFileSchema, loadCorrections, parseCorrections, SECTION_NAMES } from './corrections';

const valid = {
  id: '2026-12-07-x',
  date: '2026-12-07',
  trackers: ['*'],
  sections: ['timeline'],
  wrong: { en: 'w', es: 'w' },
  fixed: { en: 'f', es: 'f' },
  reference: 'https://github.com/ArtemioPadilla/watchboard/pull/1',
};

describe('corrections log', () => {
  it('the checked-in file is valid, newest first, with unique ids', () => {
    const list = loadCorrections();
    const raw = JSON.parse(readFileSync('src/data/corrections.json', 'utf8'));
    expect(list).toHaveLength(raw.length);
    const dates = list.map((c) => c.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(new Set(list.map((c) => c.id)).size).toBe(list.length);
  });

  it('rejects a malformed entry instead of dropping it', () => {
    expect(() => CorrectionsFileSchema.parse([{ ...valid, wrong: { en: 'only english' } }])).toThrow();
    expect(() => CorrectionsFileSchema.parse([{ ...valid, reference: 'https://example.com/x' }])).toThrow();
    expect(() => CorrectionsFileSchema.parse([{ ...valid, sections: ['nonsense'] }])).toThrow();
    expect(() => CorrectionsFileSchema.parse([valid, valid])).toThrow(/duplicate id/);
    expect(() => CorrectionsFileSchema.parse([{ ...valid, id: '2026-12-01-x' }])).toThrow(/does not start with its date/);
  });

  it('sorts newest first and keeps file order within a day', () => {
    const out = parseCorrections([
      { ...valid, id: '2026-11-01-a', date: '2026-11-01' },
      { ...valid, id: '2026-12-07-b' },
      { ...valid, id: '2026-12-07-c' },
    ]);
    expect(out.map((c) => c.id)).toEqual(['2026-12-07-b', '2026-12-07-c', '2026-11-01-a']);
  });

  it('an empty log is valid (the page says so)', () => {
    expect(parseCorrections([])).toEqual([]);
  });
});

describe('the page speaks to a reader', () => {
  it('no file name, address or word of the workshop in its text', () => {
    const JARGON = /\b[\w-]+\.(?:json|ts|yml|astro|mjs)\b|\btrackers?\b|\bKPIs?\b|\bslug\b|\bheroHeadline\b|(?:content|delta|footer)Note\b|\b(?:iran-conflict|ukraine-war|gaza-war)\b/;
    const bad = loadCorrections().flatMap((c) => [c.wrong, c.fixed, ...(c.items ?? [])].flatMap((t) => [t.en, t.es]).filter((t) => JARGON.test(t)).map((t) => `${c.id}: ${t.slice(0, 120)}`));
    expect(bad).toEqual([]);
    expect(loadCorrections().flatMap((c) => [c.wrong, c.fixed, ...(c.items ?? [])].map((t) => t.es)).filter((t) => /\btier\b/i.test(t))).toEqual([]);
  });
  it('every section has a name in both languages', () => {
    for (const l of ['en', 'es'] as const) expect(Object.keys(SECTION_NAMES[l]).sort()).toEqual([...CORRECTION_SECTIONS].sort());
  });
});
