import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CorrectionsFileSchema, loadCorrections, parseCorrections } from './corrections';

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
