import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { topicOpen } from '../page-frame';
import { disagreements, fitNote, followStatements, NOTE_MAX, officeRegister, officeRole, onePerPerson, parseOfficeRole, personKey, ROLE_MAX, splitRole, whoProblems, type OfficeEntry, type WhoRow } from './offices';
import { officeRoleEs, readOffices } from './offices-node';
import type { Period } from './statements';

const source = { name: 'X', url: 'https://example.com/a' };
const netanyahu: OfficeEntry = {
  name: 'Benjamin Netanyahu', office: 'Prime Minister of Israel', officeEs: 'Primer ministro de Israel',
  terms: [{ from: '2022-12-29' }], seat: { subject: 'Q801', property: 'headOfGovernment' }, source, checked: '2026-12-01',
};

describe('personKey', () => {
  it('one person under the names the topics wrote', () => {
    expect(personKey('Dr. Tedros Adhanom Ghebreyesus')).toBe(personKey('Tedros Adhanom Ghebreyesus'));
    expect(personKey('Mahmoud Abbas (Abu Mazen)')).toBe(personKey('Mahmoud Abbas'));
    expect(personKey("Nemesio 'El Mencho' Oseguera Cervantes")).toBe(personKey('Nemesio Oseguera Cervantes'));
    expect(personKey('Gilberto Teodoro Jr.')).toBe(personKey('Gilberto Teodoro'));
    expect(personKey('Donald Trump (on Canada-EU associate membership)')).toBe(personKey('President Donald Trump'));
  });
  it('and two people stay two', () => {
    expect(personKey('Pervez Musharraf')).not.toBe(personKey('Nawaz Sharif'));
    expect(personKey('Robert F. Kennedy (1925–1968)')).not.toBe(personKey('Robert F. Kennedy Jr.'));
    expect(personKey('Shehbaz Sharif')).not.toBe(personKey('Nawaz Sharif'));
  });
});

describe('officeRole', () => {
  const e = (terms: OfficeEntry['terms'], more: Partial<OfficeEntry> = {}) => ({ ...netanyahu, terms, ...more });
  it('says since when, and until when', () => {
    expect(officeRole(e([{ from: '2026-12-10' }]))).toBe('Prime Minister of Israel (since Dec 2026)');
    expect(officeRole(e([{ from: '2022-12-29', to: '2026-12-10' }]))).toBe('Former Prime Minister of Israel (2022–Dec 2026)');
    expect(officeRole(e([{ from: '2017-01-20', to: '2021-01-20' }, { from: '2025-01-20' }]))).toBe('Prime Minister of Israel (2017–2021 and since Jan 2025)');
    expect(officeRole(e([{ from: '1989', to: '2026-02-28' }], { end: 'killed' }))).toBe('Prime Minister of Israel (1989–Feb 2026, killed)');
    expect(officeRole(e([{ from: '2026-05-18', to: '2026-05-26' }], { end: 'killed' }))).toBe('Prime Minister of Israel (May 2026, killed)');
  });
  it('in Spanish without a gendered prefix', () => {
    expect(officeRole(e([{ from: '2026-12-10' }]), 'es')).toBe('Primer ministro de Israel (desde dic 2026)');
    expect(officeRole(e([{ from: '2022-12-29', to: '2026-12-10' }]), 'es')).toBe('Primer ministro de Israel (2022–dic 2026)');
  });
  it('reads back what it writes', () => {
    expect(parseOfficeRole('Unification Minister of South Korea (since Dec 21, 2026)')).toEqual({ office: 'Unification Minister of South Korea', from: '2026-12-21' });
    expect(parseOfficeRole('Former Foreign Minister of Sweden (2024–Dec 2026)')).toEqual({ office: 'Foreign Minister of Sweden', from: '2024', to: '2026-12' });
    expect(parseOfficeRole('US President — Day 16 (Rejects Ceasefire)')).toBeNull();
  });
});

describe('followStatements', () => {
  const period = (label: string, validFrom: string): Period => ({
    subject: 'Q801', property: 'headOfGovernment', value: { type: 'item', label }, validFrom, confirmedAt: validFrom, statementIds: ['st-000000000000'],
    sources: [{ ...source, tier: 2, tracker: 'israel-palestine', eventId: 'e' }],
  });
  it('ends the term and gives the new holder an entry', () => {
    const r = followStatements([netanyahu], () => period('Gadi Eisenkot', '2026-12-10'), '2026-12-24');
    expect(r.people.map((p) => officeRole(p))).toEqual(['Former Prime Minister of Israel (2022–Dec 2026)', 'Prime Minister of Israel (since Dec 2026)']);
    expect(r.people[1].name).toBe('Gadi Eisenkot');
    expect(followStatements(r.people, () => period('Gadi Eisenkot', '2026-12-10'), '2026-12-25').changed).toEqual([]);
  });
  it('leaves alone the same person, a date ahead and an older statement', () => {
    for (const p of [period('Benjamin Netanyahu', '2026-12-10'), period('Gadi Eisenkot', '2027-01-10'), period('Naftali Bennett', '2021-06-13')]) {
      expect(followStatements([netanyahu], () => p, '2026-12-24').changed).toEqual([]);
    }
  });
});

describe('splitRole', () => {
  it('keeps the office and stops at the first dated news', () => {
    expect(splitRole("Foreign Minister of Israel. Sep 8, 2026: announced retaliatory measures after the UK sanctioned goods. Likes tea.")).toEqual({ role: 'Foreign Minister of Israel' });
    expect(splitRole('President (1964–1970); ordered the military crackdown at Tlatelolco; nephew of nobody')).toEqual({ role: 'President (1964–1970)', note: 'Ordered the military crackdown at Tlatelolco; nephew of nobody' });
  });
  it('does not cut inside parentheses or after an abbreviation', () => {
    expect(splitRole('Tsar of Russia (1682–1725; Peter I); founded St. Petersburg')).toEqual({ role: 'Tsar of Russia (1682–1725; Peter I)', note: 'Founded St. Petersburg' });
  });
  it('gives no role when the text only tells news', () => {
    expect(splitRole('Sep 20, 2026: demanded the suspect be executed. National Security Minister')).toBeNull();
    expect(splitRole(`Issued ${'a long account of what happened '.repeat(4)}`)).toBeNull();
  });
  it('a note is whole clauses', () => {
    const long = fitNote(`${'One clause that is rather long to read here. '.repeat(9)}`)!;
    expect(long.length).toBeLessThanOrEqual(NOTE_MAX);
    expect(long.endsWith('here.')).toBe(true);
  });
});

describe('onePerPerson', () => {
  it('keeps the first place, the newest sourced quotation and a note', () => {
    const r = onePerPerson<WhoRow>([
      { id: 'a', name: 'Donald Trump', role: 'US President', quote: 'old', quoteSource: { date: '2026-03-01' } },
      { id: 'b', name: 'Xi Jinping', role: 'President of China' },
      { id: 'c', name: 'Donald Trump', role: 'US President — Day 17', note: 'Leads the talks', quote: 'new', quoteSource: { date: '2026-04-01' } },
      { id: 'd', name: 'Donald Trump', role: 'US President — Day 18', quote: 'nobody knows where' },
    ]);
    expect(r.rows.map((x) => x.id)).toEqual(['a', 'b']);
    expect(r.rows[0]).toMatchObject({ role: 'US President', note: 'Leads the talks', quote: 'new' });
    expect(r.merged).toEqual(['c', 'd']);
  });
});

describe('disagreements', () => {
  it('holds an office on one topic, left it on the other', () => {
    const rows = [
      { topic: 'a', name: 'Ann Lee', role: 'Finance Minister of X' }, { topic: 'b', name: 'Ann Lee', role: 'Former Finance Minister of X (2020–2026)' },
      { topic: 'a', name: 'Helmut Kohl', role: 'Chancellor of Germany' }, { topic: 'b', name: 'Helmut Kohl', role: 'Chancellor (1982–1998)' },
    ];
    expect(disagreements(rows, new Map()).map((d) => d.name)).toEqual(['Ann Lee']);
  });
});

// The corpus as committed. The nightly settles it (scripts/settle-political.ts);
// between topics a heavy-scan run may leave a difference until then, so that is
// not asserted here.
describe('every topic', () => {
  const register = officeRegister(readOffices());
  const today = new Date().toISOString().slice(0, 10);
  const topics = readdirSync('trackers').filter((s) => existsSync(join('trackers', s, 'data', 'political.json')));
  it('has one row per person and a role that is an office', () => {
    const bad = topics.flatMap((s) => {
      const rows = JSON.parse(readFileSync(join('trackers', s, 'data', 'political.json'), 'utf8')) as WhoRow[];
      const cfg = JSON.parse(readFileSync(join('trackers', s, 'tracker.json'), 'utf8'));
      return whoProblems(rows, { open: topicOpen(cfg, today), register }).filter((p) => p.level === 'error').map((p) => `${s}/${p.id}: ${p.message}`);
    });
    expect(bad).toEqual([]);
  });
  it('the register fits in a role, in both languages, and names nobody twice', () => {
    const people = readOffices();
    for (const p of people) for (const l of ['en', 'es'] as const) expect(officeRole(p, l).length, `${p.name} ${l}`).toBeLessThanOrEqual(l === 'en' ? ROLE_MAX : ROLE_MAX + 20);
    const keys = people.flatMap((p) => [...new Set([p.name, ...(p.aliases ?? [])].map(personKey))]);
    expect(new Set(keys).size).toBe(keys.length);
    expect(officeRoleEs('Benjamin Netanyahu', officeRole(register.get('benjamin netanyahu')!))).toMatch(/^Primer ministro de Israel \(/);
  });
});
