import { describe, expect, it } from 'vitest';
import { countryResolver, officeClaim, roleStatus, type RoleContext } from './statements-roles';
import type { Period } from './statements';

const resolve = countryResolver([
  { id: 'Q801', labels: { en: 'Israel' }, demonyms: { en: ['Israeli'] } },
  { id: 'Q145', labels: { en: 'United Kingdom' }, aliases: { en: ['UK', 'Britain'] }, demonyms: { en: ['British'] } },
  { id: 'Q28', labels: { en: 'Hungary' }, demonyms: { en: ['Hungarian'] } },
  { id: 'Q419', labels: { en: 'Peru' }, demonyms: { en: ['Peruvian'] } },
  { id: 'Q258', labels: { en: 'South Africa' }, demonyms: { en: ['South African'] } },
  { id: 'Q252', labels: { en: 'Indonesia' } },
]);

describe('officeClaim — the roles of political.json on 2026-12-20', () => {
  const cases: Array<[string, Record<string, unknown> | null]> = [
    ['Prime Minister of Israel (2022–present)', { office: 'prime minister', property: 'headOfGovernment', country: 'Q801', claim: 'explicit', startYear: 2022 }],
    ['Israeli Prime Minister', { country: 'Q801', claim: 'implied' }],
    ['Israeli Prime Minister — Nowruz Message to Iranians', { country: 'Q801', claim: 'implied' }],
    ['Prime Minister, Israel', { country: 'Q801', claim: 'implied' }],
    ['Prime Minister of Israel; oversees policy on Syria and Golan Heights', { country: 'Q801', claim: 'implied' }],
    ['UK Prime Minister (2024–present)', { country: 'Q145', claim: 'explicit', startYear: 2024 }],
    ['UK Prime Minister (from Jul 2024)', { country: 'Q145', claim: 'explicit', startYear: 2024 }],
    ['Prime Minister (Labour, since 20 July 2026); former Mayor of Greater Manchester', { country: null, claim: 'explicit', startYear: 2026 }],
    ['8th President of Indonesia (2024–present)', { office: 'president', property: 'headOfState', country: 'Q252', claim: 'explicit' }],
    ['Prime Minister of Hungary from May 9, 2026; Leader of Tisza Party', { country: 'Q28', claim: 'explicit', startYear: 2026 }],
    ['South African President (ICJ case sponsor)', { country: 'Q258', claim: 'implied' }],
    [
      "Sep 24, 2026: addressed the UN General Assembly. Prime Minister of Israel (2022–present; also 1996–99, 2009–21); ICC arrest warrant active. Aug 29, 2026: broke his silence.",
      { country: 'Q801', claim: 'explicit', startYear: 2022 },
    ],
    ['UK Prime Minister (2017–2021, 2025–); reversed the deal', { country: 'Q145', claim: 'explicit', startYear: 2025 }],
    // Not claims.
    ['Former Prime Minister of Hungary (2010–2026); lost to Péter Magyar', null],
    ['Prime Minister of Hungary 2010–2026, Fidesz party founder', null],
    ['President of Hungary 2022–February 2024; resigned', null],
    ['President of Hungary March 2024–July 20, 2026; former Constitutional Court President', null],
    // Years after a slash or a spaced dash still say the term is over (Porfirio Díaz, Joe Biden).
    ['President / Dictator of Indonesia 1876–1911 (Porfiriato); modernizer', null],
    ['UK Prime Minister (Jan 2021 – Jan 2025)', null],
    ['Hungarian PM-designate / Tisza Party Leader (2026–present)', null],
    ['ANC President; President of South Africa (2018–present)', null],
    ['President, Peru National Fisheries Society (SNP)', null],
    ['Vice President of Indonesia', null],
    ['Deputy Prime Minister of Israel', null],
    ['Premier of Quebec (since October 2026)', null],
    ['Sep 24, 2026: President Trump (since 2025) said the deal was close.', null],
    ['Supreme Leader of Iran', null],
  ];
  for (const [role, want] of cases) {
    it(role.slice(0, 70), () => {
      const got = officeClaim(role, resolve);
      if (want === null) expect(got).toBeNull();
      else expect(got).toMatchObject(want);
    });
  }
});

describe('roleStatus', () => {
  const eisenkot: Period = {
    subject: 'Q801',
    property: 'headOfGovernment',
    value: { type: 'item', id: 'Q796885', label: 'Gadi Eisenkot' },
    validFrom: '2026-12-10',
    confirmedAt: '2026-12-10',
    statementIds: ['st-000000000001'],
    sources: [{ url: 'https://www.timesofisrael.com/x/', name: 'Times of Israel', tier: 2, tracker: 't', eventId: 'e' }],
  };
  const ctx = (over: Partial<RoleContext> = {}): RoleContext => ({
    resolveCountry: resolve,
    person: (n) => (n === 'Gadi Eisenkot' ? { id: 'Q796885', countries: ['Q801'] } : n === 'Benjamin Netanyahu' ? { id: 'Q43723', countries: ['Q801'] } : null),
    trackerCountry: null,
    live: true,
    current: (s, p) => (s === 'Q801' && p === 'headOfGovernment' ? eisenkot : null),
    today: '2026-12-20',
    ...over,
  });
  it('marks a stale "present" as former and the holder as current', () => {
    expect(roleStatus({ name: 'Benjamin Netanyahu', role: 'Prime Minister of Israel (2022–present)', lastUpdated: '2026-11-01' }, ctx()).kind).toBe('former');
    expect(roleStatus({ name: 'Gadi Eisenkot', role: 'Prime Minister of Israel (since December 2026)' }, ctx()).kind).toBe('current');
  });
  it('a bare title counts on live trackers only', () => {
    expect(roleStatus({ name: 'Benjamin Netanyahu', role: 'Israeli Prime Minister', lastUpdated: '2026-12-15' }, ctx()).kind).toBe('former');
    expect(roleStatus({ name: 'Benjamin Netanyahu', role: 'Israeli Prime Minister' }, ctx({ live: false })).kind).toBe('none');
  });
  it('the country comes from the role, else the person catalog, else the tracker', () => {
    expect(roleStatus({ name: 'Benjamin Netanyahu', role: 'Prime Minister (2022–present)' }, ctx()).kind).toBe('former');
    expect(roleStatus({ name: 'Someone Else', role: 'Prime Minister (2020–present)' }, ctx()).kind).toBe('none');
    expect(roleStatus({ name: 'Someone Else', role: 'Prime Minister (2020–present)' }, ctx({ trackerCountry: 'Q801' })).kind).toBe('former');
  });
  it('is a conflict when the role says the term began after the statement, or asserts "present" after it', () => {
    expect(roleStatus({ name: 'Naftali Bennett', role: 'Prime Minister of Israel (2027–present)' }, ctx())).toMatchObject({ kind: 'conflict' });
    expect(roleStatus({ name: 'Benjamin Netanyahu', role: 'Prime Minister of Israel (2022–present)', lastUpdated: '2026-12-15' }, ctx())).toMatchObject({ kind: 'conflict' });
  });
  it('ignores a statement that starts after today', () => {
    expect(roleStatus({ name: 'Benjamin Netanyahu', role: 'Prime Minister of Israel (2022–present)' }, ctx({ today: '2026-12-01' })).kind).toBe('none');
  });
});
