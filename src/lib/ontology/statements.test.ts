import { describe, expect, it } from 'vitest';
import {
  StatementSchema,
  currentPeriod,
  formatQuantity,
  keyOf,
  kpiAgrees,
  percentOf,
  reduceStatements,
  samePerson,
  sourcesQualify,
  statementId,
  type Statement,
  type StatementValue,
} from './statements';

const src = (eventId: string, url = `https://www.reuters.com/${eventId}`) => ({ url, name: 'Reuters', tier: 2, tracker: 't', eventId });

function st(over: Partial<Statement> & { value: StatementValue; validFrom: string }): Statement {
  const base = {
    subject: 'Q801',
    property: 'headOfGovernment' as const,
    sources: [src(`e-${over.validFrom}`)],
    recordedAt: '2026-12-20T00:00:00Z',
    recordedBy: 'seed' as const,
  };
  const s = { ...base, ...over };
  return { ...s, id: over.id ?? statementId({ ...s, eventKey: `t/${s.sources[0].eventId}` }) } as Statement;
}

const person = (label: string, id?: string): StatementValue => ({ type: 'item', label, ...(id ? { id } : {}) });
const rate = (amount: number, upper?: number): StatementValue => ({ type: 'quantity', amount, unit: 'percent', ...(upper !== undefined ? { upper } : {}) });

describe('StatementSchema', () => {
  it('accepts an office and a rate, and rejects a value of the wrong type or a closed vocabulary miss', () => {
    expect(StatementSchema.safeParse(st({ value: person('Gadi Eisenkot', 'Q796885'), validFrom: '2026-12-10' })).success).toBe(true);
    expect(StatementSchema.safeParse(st({ property: 'policyRate', subject: 'local:banxico', value: rate(6.25), validFrom: '2026-11-05' })).success).toBe(true);
    expect(StatementSchema.safeParse(st({ property: 'policyRate', subject: 'local:banxico', value: person('Gadi Eisenkot'), validFrom: '2026-11-05' })).success).toBe(false);
    expect(StatementSchema.safeParse({ ...st({ value: person('A B'), validFrom: '2026-01-01' }), property: 'mayor' }).success).toBe(false);
    expect(StatementSchema.safeParse({ ...st({ value: person('A B'), validFrom: '2026-01-01' }), subject: 'Israel' }).success).toBe(false);
    expect(StatementSchema.safeParse({ ...st({ value: person('A B'), validFrom: '2026-01-01' }), sources: [] }).success).toBe(false);
  });
  it('gives the same statement the same id, and another event another id', () => {
    const a = st({ value: rate(6.25), validFrom: '2026-11-05' });
    const b = st({ value: rate(6.25), validFrom: '2026-11-05' });
    expect(a.id).toBe(b.id);
    expect(a.id).toMatch(/^st-[0-9a-f]{12}$/);
    expect(st({ value: rate(6.25), validFrom: '2026-11-05', sources: [src('other')] }).id).not.toBe(a.id);
  });
});

describe('reduceStatements', () => {
  it('closes the previous holder on the successor\'s validFrom (Netanyahu → Eisenkot)', () => {
    const r = reduceStatements([
      st({ value: person('Gadi Eisenkot', 'Q796885'), validFrom: '2026-12-10' }),
      st({ value: person('Benjamin Netanyahu', 'Q43723'), validFrom: '2022-12-29' }),
    ]);
    const sp = r.get(keyOf('Q801', 'headOfGovernment'))!;
    expect(sp.periods.map((p) => [p.value.type === 'item' && p.value.label, p.validFrom, p.validTo])).toEqual([
      ['Benjamin Netanyahu', '2022-12-29', '2026-12-10'],
      ['Gadi Eisenkot', '2026-12-10', undefined],
    ]);
    expect(currentPeriod(sp)!.value).toMatchObject({ label: 'Gadi Eisenkot' });
    expect(currentPeriod(sp, '2025-06-01')!.value).toMatchObject({ label: 'Benjamin Netanyahu' });
  });
  it('a hold confirms the period: sources join, confirmedAt moves, validFrom stays', () => {
    const r = reduceStatements([
      st({ property: 'policyRate', subject: 'local:boe', value: rate(3.75), validFrom: '2026-04-30' }),
      st({ property: 'policyRate', subject: 'local:boe', value: rate(3.75), validFrom: '2026-06-17' }),
      st({ property: 'policyRate', subject: 'local:boe', value: rate(4), validFrom: '2026-11-05' }),
      st({ property: 'policyRate', subject: 'local:boe', value: rate(4), validFrom: '2026-12-17' }),
    ]);
    const sp = r.get(keyOf('local:boe', 'policyRate'))!;
    expect(sp.periods).toHaveLength(2);
    expect(sp.periods[0]).toMatchObject({ validFrom: '2026-04-30', confirmedAt: '2026-06-17', validTo: '2026-11-05' });
    expect(sp.periods[1]).toMatchObject({ validFrom: '2026-11-05', confirmedAt: '2026-12-17' });
    expect(sp.periods[1].sources).toHaveLength(2);
  });
  it('a later-recorded statement with the same validFrom and another value is a correction', () => {
    const wrong = st({ property: 'policyRate', subject: 'local:x', value: rate(6), validFrom: '2026-11-05', recordedAt: '2026-11-05T10:00:00Z' });
    const right = st({ property: 'policyRate', subject: 'local:x', value: rate(6.25), validFrom: '2026-11-05', recordedAt: '2026-11-06T10:00:00Z', sources: [src('fix')] });
    const sp = reduceStatements([right, wrong]).get(keyOf('local:x', 'policyRate'))!;
    expect(sp.periods).toHaveLength(1);
    expect(sp.periods[0].value).toEqual(rate(6.25));
  });
  it('a retracted statement is ignored; validTo ends a period with no successor', () => {
    const bad = st({ value: person('Nobody Real'), validFrom: '2026-12-15' });
    const retract = st({ value: person('Gadi Eisenkot'), validFrom: '2026-12-10', retracts: [bad.id] });
    const sp = reduceStatements([bad, retract]).get(keyOf('Q801', 'headOfGovernment'))!;
    expect(sp.periods.map((p) => p.validFrom)).toEqual(['2026-12-10']);
    const ended = reduceStatements([st({ value: person('Gadi Eisenkot'), validFrom: '2026-12-10', validTo: '2026-12-30' })]).get(keyOf('Q801', 'headOfGovernment'))!;
    expect(currentPeriod(ended)).toBeNull();
    expect(currentPeriod(ended, '2026-12-20')).not.toBeNull();
  });
  it('prefers the QID-bearing form of the same person', () => {
    const sp = reduceStatements([
      st({ value: person('Gadi Eisenkot'), validFrom: '2026-12-10' }),
      st({ value: person('Gadi Eisenkot', 'Q796885'), validFrom: '2026-12-12', sources: [src('later')] }),
    ]).get(keyOf('Q801', 'headOfGovernment'))!;
    expect(sp.periods).toHaveLength(1);
    expect(sp.periods[0].value).toEqual(person('Gadi Eisenkot', 'Q796885'));
  });
});

describe('people, figures, sources', () => {
  it('samePerson: QIDs decide; else names, folded, one contained in the other', () => {
    expect(samePerson({ label: 'Péter Magyar' }, { label: 'Peter Magyar' })).toBe(true);
    expect(samePerson({ label: 'De la Espriella' }, { label: 'Abelardo de la Espriella' })).toBe(true);
    expect(samePerson({ label: 'Benjamin Netanyahu' }, { label: 'Gadi Eisenkot' })).toBe(false);
    expect(samePerson({ id: 'Q1', label: 'Same Name' }, { id: 'Q2', label: 'Same Name' })).toBe(false);
    expect(samePerson({ label: 'Viktor Orbán' }, { label: 'Anita Orbán' })).toBe(false);
  });
  it('formats and compares rates as the KPIs write them', () => {
    expect(formatQuantity({ type: 'quantity', amount: 6.25, unit: 'percent' })).toBe('6.25%');
    expect(formatQuantity({ type: 'quantity', amount: 3.75, upper: 4, unit: 'percent' })).toBe('3.75–4.00%');
    expect(percentOf('3.75–4.00% (first hike since July 2023, Sept 16)')).toEqual({ amount: 3.75, upper: 4 });
    expect(kpiAgrees('6.50%', { type: 'quantity', amount: 6.25, unit: 'percent' })).toBe(false);
    expect(kpiAgrees('6.25%', { type: 'quantity', amount: 6.25, unit: 'percent' })).toBe(true);
    expect(kpiAgrees('3.75–4.00% (Sept 16)', { type: 'quantity', amount: 3.75, upper: 4, unit: 'percent' })).toBe(true);
    expect(kpiAgrees('3.75%', { type: 'quantity', amount: 3.75, upper: 4, unit: 'percent' })).toBe(false);
  });
  it('sources meet the event bar: one tier ≤ 2, or two independent tier ≤ 3', () => {
    expect(sourcesQualify([{ name: 'Reuters', url: 'https://www.reuters.com/a', tier: 2 }]).ok).toBe(true);
    expect(sourcesQualify([{ name: 'X', url: 'https://x.com/a/status/1', tier: 2 }]).ok).toBe(false);
    expect(sourcesQualify([
      { name: 'Nation Thailand', url: 'https://www.nationthailand.com/a', tier: 3 },
      { name: 'RTTNews', url: 'https://www.rttnews.com/b', tier: 3 },
    ]).ok).toBe(true);
    expect(sourcesQualify([
      { name: 'A', url: 'https://www.nationthailand.com/a', tier: 3 },
      { name: 'A', url: 'https://www.nationthailand.com/b', tier: 3 },
    ]).ok).toBe(false);
  });
});
