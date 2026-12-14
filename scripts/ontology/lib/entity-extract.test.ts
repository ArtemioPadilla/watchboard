import { describe, expect, it } from 'vitest';
import type { Entity } from '../../../src/lib/ontology/schemas';
import { buildMatcher, extractEntities, lowercaseDominant, tokenize } from './entity-extract';

const e = (id: string, kind: Entity['kind'], en: string, extra: Partial<Entity> = {}): Entity =>
  ({ id, kind, labels: { en }, aliases: {}, ...(kind === 'state' ? { iso2: extra.iso2 ?? 'XX' } : {}), ...extra }) as Entity;

const catalog: Entity[] = [
  e('Q30', 'state', 'United States', { iso2: 'US', aliases: { en: ['US', 'USA', 'America', 'us'] }, demonyms: { en: ['American'] } }),
  e('Q96', 'state', 'Mexico', { iso2: 'MX', labels: { en: 'Mexico', es: 'México' }, demonyms: { es: ['mexicano'] } }),
  e('Q230', 'state', 'Georgia', { iso2: 'GE', demonyms: { en: ['Georgian'] } }),
  e('Q810', 'state', 'Jordan', { iso2: 'JO', demonyms: { en: ['Jordanian'] } }),
  e('Q1009', 'state', 'Mauritius', { iso2: 'MU', labels: { en: 'Mauritius', es: 'Mauricio' } }),
  e('Q22686', 'person', 'Donald Trump'),
  e('Q324546', 'person', 'Marco Rubio'),
  e('Q57336', 'person', 'Ali Khamenei'),
  e('Q1', 'person', 'Mojtaba Khamenei'),
  e('Q7817', 'organization', 'World Health Organization', { aliases: { en: ['WHO'] } }),
  e('Q42970', 'organization', 'Amnesty International', { aliases: { en: ['AI'] } }),
  e('Q2', 'organization', 'Alliance Corp', { aliases: { en: ['Alliance'] } }),
  e('Q7959', 'place', 'Middle East'),
  e('Q1371', 'place', 'Virginia'),
];
const m = buildMatcher({
  entities: catalog,
  terms: [{ term: 'Trump', id: 'Q22686' }],
  commonWords: new Set(['alliance']),
});
const ids = (title: string, detail = '', country?: string) => extractEntities(m, { title, detail }, country).entities;

describe('tokenize', () => {
  it('folds diacritics and splits on punctuation', () => {
    expect(tokenize('México, U.S.').map((t) => t.norm)).toEqual(['mexico', 'u', 's']);
  });
});

describe('extractEntities', () => {
  it('matches labels, aliases and demonyms with diacritics folded', () => {
    expect(ids('Mexico and the US talk', 'An American envoy flew to México.')).toEqual(['Q96', 'Q30']);
  });
  it('matches an all-caps alias only in capitals', () => {
    expect(ids('Report', 'They told us WHO staff left.')).toEqual(['Q7817']);
    expect(ids('Report', 'Who knows.')).toEqual([]);
  });
  it('drops two-letter acronyms of organisations and one-word aliases the corpus writes in lowercase', () => {
    expect(ids('AI Rules Tightened', 'The alliance met. Alliance members agreed.')).toEqual([]);
    expect(ids('Amnesty International Reports')).toEqual(['Q42970']);
  });
  it('needs the full name for a surname, unless the surname is a validated corpus term', () => {
    expect(ids('Rubio Visits Mexico')).toEqual(['Q96']);
    expect(ids('Rubio Visits Mexico', 'Secretary Marco Rubio arrived.')).toEqual(['Q324546', 'Q96']);
    expect(ids('Trump Visits Mexico')).toEqual(['Q22686', 'Q96']);
  });
  it('drops a surname two catalog people share', () => {
    expect(ids('Khamenei Speaks')).toEqual([]);
    expect(m.dropped.map((d) => d.surface)).toContain('Khamenei');
  });
  it('treats a different first name as a different person', () => {
    expect(ids('Crew Named', 'Astronauts Frank Rubio and Marco Rubio flew.')).toEqual(['Q324546']);
    expect(ids('Visit', 'Melania Trump visited.')).toEqual([]);
  });
  it('corroborates weak state names', () => {
    expect(ids('Protests in Georgia')).toEqual([]);
    expect(ids('Protests in Georgia', '', 'GE')).toEqual(['Q230']);
    expect(ids('Protests in Georgia', 'Georgian police responded.')).toEqual(['Q230']);
    expect(ids('Talks', 'Michael Jordan Jordanian jordan.', 'JO')).toEqual(['Q810']);
  });
  it('skips a state right after New, a place named after an outlet and a submarine class', () => {
    expect(ids('Fires in New Mexico')).toEqual([]);
    expect(ids('Report', 'According to Middle East Eye, the Middle East braces.')).toEqual(['Q7959']);
    expect(ids('Subs', 'Three Virginia-class boats.')).toEqual([]);
  });
  it('skips another language’s state name followed by a person name', () => {
    expect(ids('Friendly', 'Coach Mauricio Pochettino watched.')).toEqual([]);
  });
  it('reads the entity opening the title as the agent', () => {
    expect(extractEntities(m, { title: 'Mexico Sues the US', detail: '' }).agent).toBe('Q96');
    expect(extractEntities(m, { title: 'Talks: Mexico and US', detail: '' }).agent).toBeUndefined();
  });
});

describe('lowercaseDominant', () => {
  it('lists words written in lowercase more often than capitalised mid-sentence', () => {
    const s = lowercaseDominant(['The guard said the guard and the Guard met Jordan.', 'A guard saw Jordan.']);
    expect(s.has('guard')).toBe(true);
    expect(s.has('jordan')).toBe(false);
  });
});
