import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { officeRegister, type OfficeEntry } from '../src/lib/ontology/offices';
import { pageNames, settle, settleRows, writeOffices } from './settle-political';

const chung: OfficeEntry = { name: 'Chung Dong-young', office: 'Unification Minister of South Korea', terms: [{ from: '2025-07' }], source: { name: 'X', url: 'https://example.com' }, checked: '2026-11-01' };
const reuters = (date: string) => ({ name: 'Reuters', url: 'https://www.reuters.com/world/korea-minister', date });
const row = (id: string, name: string, role: string, more = {}) => ({ id, name, role, ...more });
const opts = (more = {}) => ({ base: new Map(), open: true, register: officeRegister([chung]), keepClaims: false, ...more });

describe('settleRows', () => {
  it('cuts a news log to its office', () => {
    const log = `Foreign Minister of Israel. Sep 8, 2026: announced retaliatory measures ${'and more measures '.repeat(10)}`;
    expect(settleRows([row('a', 'A B', log)], opts()).rows).toEqual([row('a', 'A B', 'Foreign Minister of Israel')]);
  });
  it('puts back a role that cannot be cut, and leaves out a new row', () => {
    const log = `Sep 8, 2026: announced ${'a measure '.repeat(20)}`;
    const base = new Map([['a', row('a', 'A B', 'Foreign Minister of X')]]);
    expect(settleRows([row('a', 'A B', log), row('n', 'C D', log)], opts({ base })).rows.map((r) => r.role)).toEqual(['Foreign Minister of X']);
  });
  it('gives a registered person the same office in every open topic, and leaves a closed one', () => {
    const rows = [row('c', 'Chung Dong-young', 'Unification Minister under President Lee (2025–present)')];
    expect(settleRows(rows, opts()).rows[0].role).toBe('Unification Minister of South Korea (since Jul 2025)');
    expect(settleRows(rows, opts({ open: false })).rows).toEqual(rows);
  });
  it('a sourced change waits for the nightly in a parallel job', () => {
    const claim = [row('c', 'Chung Dong-young', 'Former Unification Minister of South Korea (2025–Dec 2026)', { roleSource: reuters('2026-12-21') })];
    expect(settleRows(claim, opts({ keepClaims: true })).rows).toEqual(claim);
    expect(settleRows([{ ...claim[0], roleSource: reuters('2026-10-01') }], opts({ keepClaims: true })).rows[0].role).toMatch(/since Jul 2025/);
  });
});

it('pageNames asks for the person and the office', () => {
  expect(pageNames('Hong replaces Chung Dong-young as unification minister, Seoul said, in South Korea', 'Chung Dong-young', 'Unification Minister of South Korea')).toBe(true);
  expect(pageNames('The weather in Seoul', 'Chung Dong-young', 'Unification Minister of South Korea')).toBe(false);
});

describe('settle', () => {
  const root = mkdtempSync(join(tmpdir(), 'who-'));
  const put = (rel: string, v: unknown) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
  const roleIn = (slug: string) => JSON.parse(readFileSync(join(root, `trackers/${slug}/data/political.json`), 'utf8'))[0].role;
  const seed = () => {
    put('ontology/statements/offices.json', writeOffices([chung]));
    for (const slug of ['korea', 'north']) put(`trackers/${slug}/tracker.json`, { slug, status: 'active', temporal: 'live', domain: 'conflict' });
    put('trackers/korea/data/political.json', [row('c', 'Chung Dong-young', 'Former Unification Minister of South Korea (2025–Dec 2026)', { roleSource: reuters('2026-12-21') })]);
    put('trackers/north/data/political.json', [row('x', 'Chung Dong-young', 'Unification Minister of South Korea (since Jul 2025)')]);
  };
  const page = (text: string) => async () => ({ status: 200, text });

  it('a change one topic reports with a page that says so reaches them all', async () => {
    seed();
    await settle(root, { base: 'HEAD', today: '2026-12-24', read: page('Unification minister Chung Dong-young left office in South Korea') });
    expect([roleIn('korea'), roleIn('north')]).toEqual(Array(2).fill('Former Unification Minister of South Korea (2025–Dec 2026)'));
    expect(readFileSync(join(root, 'trackers/korea/data/political.json'), 'utf8')).not.toContain('roleSource');
    expect(await settle(root, { base: 'HEAD', today: '2026-12-25' })).toEqual([]);
  });
  it('and one the page does not support goes back', async () => {
    seed();
    await settle(root, { base: 'HEAD', today: '2026-12-24', read: page('Weather') });
    expect(roleIn('korea')).toBe('Unification Minister of South Korea (since Jul 2025)');
  });
  it('a broken file is left to the schema', async () => {
    seed();
    put('trackers/north/data/political.json', '[{"id": 1');
    await settle(root, { base: 'HEAD', today: '2026-12-24', read: page('') });
    expect(readFileSync(join(root, 'trackers/north/data/political.json'), 'utf8')).toBe('[{"id": 1');
  });
});
