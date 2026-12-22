/**
 * An office written by name only (statements.ts keeps the name when the
 * catalog has no such person) is read as the person's once the daily
 * discovery adds them, and until then they are first in its queue.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unidentifiedHolders } from '../scripts/ontology/discover-entities';
import { currentRolesById, officesHeld } from '../src/lib/ontology/statements-node';

const source = { url: 'https://example.org/a', name: 'Example', tier: 2, tracker: 'uk', eventId: 'e1' };
const statement = (id: string, subject: string, property: string, value: object, validFrom: string) => ({ id, subject, property, value, validFrom, sources: [source], recordedAt: '2026-12-20T00:00:00Z', recordedBy: 'seed' });

function root(discovered: { id: string; en: string; kind?: string }[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'holders-'));
  mkdirSync(join(dir, 'ontology', 'statements'), { recursive: true });
  mkdirSync(join(dir, 'ontology', 'entities'), { recursive: true });
  const write = (file: string, data: unknown) => writeFileSync(join(dir, 'ontology', file), JSON.stringify(data));
  write('entities/states.json', { version: 1, entities: [{ id: 'Q145', kind: 'state', labels: { en: 'United Kingdom', es: 'Reino Unido' }, aliases: {} }, { id: 'Q28', kind: 'state', labels: { en: 'Hungary', es: 'Hungría' }, aliases: {} }] });
  write('entities/persons.json', { version: 1, entities: [{ id: 'Q1', kind: 'person', labels: { en: 'Known Person' }, aliases: {} }] });
  write('entities/discovered.json', { version: 1, entities: discovered.map((d) => ({ id: d.id, kind: d.kind ?? 'person', labels: { en: d.en }, aliases: {} })) });
  write('statements/2026-07.json', {
    version: 1,
    statements: [
      statement('st-000000000001', 'Q145', 'headOfGovernment', { type: 'item', label: 'Andy Burnham' }, '2026-07-10'),
      statement('st-000000000002', 'Q28', 'headOfState', { type: 'item', id: 'Q1', label: 'Known Person' }, '2026-07-01'),
    ],
  });
  return dir;
}

describe('people an office names before the catalog holds them', () => {
  it('are asked for by name, and only while nobody answers to it', () => {
    expect(unidentifiedHolders(root([]))).toEqual(['Andy Burnham']);
    expect(unidentifiedHolders(root([{ id: 'Q2', en: 'Andy Burnham' }]))).toEqual([]);
  });

  it('hold the office once discovered', () => {
    const before = root([]);
    expect(officesHeld('Q2', '2026-12-01', 'en', before)).toEqual([]);
    const after = root([{ id: 'Q2', en: 'Andy Burnham' }]);
    expect(officesHeld('Q2', '2026-12-01', 'en', after)).toHaveLength(1);
    expect(officesHeld('Q2', '2026-07-01', 'en', after)).toEqual([]);
    expect([...currentRolesById(after, '2026-12-01').keys()].sort()).toEqual(['Q1', 'Q2']);
  });

  it('are nobody when two people, or something that is not a person, carry the name', () => {
    expect(officesHeld('Q2', '2026-12-01', 'en', root([{ id: 'Q2', en: 'Andy Burnham' }, { id: 'Q3', en: 'Andy Burnham' }]))).toEqual([]);
    expect(officesHeld('Q2', '2026-12-01', 'en', root([{ id: 'Q2', en: 'Andy Burnham', kind: 'organisation' }]))).toEqual([]);
  });
});
