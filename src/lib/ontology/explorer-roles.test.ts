/**
 * The explorer and the profiles say what a person heads and since when from
 * the dated statements on disk. Gadi Eisenkot became Israel's prime minister on
 * 2026-12-10 (ontology/statements/2026-12.json), and Benjamin Netanyahu holds
 * no office there any more.
 */
import { describe, expect, it } from 'vitest';
import { officeLines } from './explorer-node';
import { officesOf } from './statements-node';

describe('offices from the dated statements', () => {
  const offices = officeLines(process.cwd(), '2026-12-20');

  it('in both languages, with the date and the source', () => {
    const [line] = offices('Q796885');
    expect(line.en).toMatch(/^Head of government, Israel, since Dec 10, 2026$/);
    expect(line.es).toMatch(/^Jefatura de gobierno, Israel, desde el 10 dic 2026$/);
    expect(line.source?.url).toMatch(/^https:/);
  });

  it('nothing for who left it, nor for an id nobody knows', () => {
    expect(offices('Q43723')).toEqual([]);
    expect(offices('Q-not-a-person')).toEqual([]);
  });

  it('read from the country: who heads it', () => {
    expect(officesOf('Q801', '2026-12-20', 'es')[0]).toMatchObject({ office: 'Jefatura de gobierno', holder: { name: 'Gadi Eisenkot', id: 'Q796885' }, since: 'desde el 10 dic 2026' });
    expect(officesOf('Q801', '2026-12-01', 'en').some((o) => o.holder.id === 'Q796885')).toBe(false);
    expect(officesOf('Q22686', '2026-12-20')).toEqual([]);
  });
});
