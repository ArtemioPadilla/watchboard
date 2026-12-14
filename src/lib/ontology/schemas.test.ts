import { describe, expect, it } from 'vitest';
import { EntityFileSchema, EntitySchema, catalogProblems } from './schemas';

const state = { id: 'Q794', kind: 'state', labels: { en: 'Iran', es: 'Irán' }, aliases: { en: ['Islamic Republic of Iran'] }, iso2: 'IR' };
const person = { id: 'Q22686', kind: 'person', labels: { en: 'Donald Trump' }, countries: ['Q30'] };
const file = (kind: string, entities: unknown[]) => ({
  version: 1,
  kind,
  provenance: { method: 'wikidata-sparql', source: 'https://query.wikidata.org/sparql', selection: 'test', fetchedAt: '2026-12-14T00:00:00.000Z', script: 'test' },
  entities,
});

describe('EntitySchema', () => {
  it('accepts a QID entity and a local x_ id', () => {
    expect(EntitySchema.safeParse(state).success).toBe(true);
    expect(EntitySchema.safeParse({ ...person, id: 'x_board-of-peace', kind: 'organization', countries: undefined }).success).toBe(true);
  });
  it('rejects ids that are neither a QID nor x_{slug}', () => {
    for (const id of ['794', 'q794', 'Q0', 'x_Bad Slug', 'iran']) expect(EntitySchema.safeParse({ ...state, id }).success, id).toBe(false);
  });
  it('requires iso2 on states and forbids it elsewhere', () => {
    expect(EntitySchema.safeParse({ ...state, iso2: undefined }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...person, iso2: 'US' }).success).toBe(false);
  });
  it('requires an English label', () => {
    expect(EntitySchema.safeParse({ ...person, labels: { es: 'Donald Trump' } }).success).toBe(false);
  });
});

describe('EntityFileSchema / catalogProblems', () => {
  it('rejects a duplicate id and a kind that does not match the file', () => {
    expect(EntityFileSchema.safeParse(file('state', [state, state])).success).toBe(false);
    expect(EntityFileSchema.safeParse(file('state', [person])).success).toBe(false);
    expect(EntityFileSchema.safeParse(file('person', [person])).success).toBe(true);
  });
  it('reports an id present in two files and an ISO code used twice', () => {
    expect(catalogProblems([file('state', [state]), file('person', [person])])).toEqual([]);
    expect(catalogProblems([file('state', [state]), file('person', [{ ...person, id: 'Q794' }])])[0]).toMatch(/Q794 is in both state and person/);
    expect(catalogProblems([file('state', [state, { ...state, id: 'Q1' }])])[0]).toMatch(/ISO IR/);
  });
});
