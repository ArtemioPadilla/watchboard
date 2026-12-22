import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { rowProblem } from './death-rows';
import { settle } from '../settle-casualty-rows';

// ukraine-war, casualties.json `civilian-killed-un`, as published from May to December 2026.
const UKRAINE_OLD = {
  id: 'civilian-killed-un',
  category: 'Civilians — Killed (UN verified)',
  killed: '58,930+',
  injured: 'Unknown (cumulative)',
  source: 'UN OHCHR (through March 31, 2026); ongoing documentation',
  tier: 1,
  contested: 'partial',
  note: 'UN OHCHR verified 58,930 civilian casualties through March 31, 2026. UN emphasizes real figures are significantly higher.',
  lastUpdated: '2026-05-12T15:44:35Z',
};
const UKRAINE_KPI = { id: 'civilian-casualties-un', label: 'Verified Civilian Deaths (UN)', value: '17,994+', lastUpdated: '2026-12-21' };
const UKRAINE_NEW = { ...UKRAINE_OLD, killed: '17,994+', injured: 'almost 58,000', note: 'Verified by the UN since February 24, 2022.', lastUpdated: '2026-12-22T00:00:00Z' };

describe('rowProblem', () => {
  it('ukraine-war: fails with the old figure, by its own note and by the KPI, and passes with the new one', () => {
    expect(rowProblem('ukraine-war', UKRAINE_OLD, [])).toMatchObject({ kind: 'casualties-as-deaths', killed: '58,930+' });
    expect(rowProblem('ukraine-war', { ...UKRAINE_OLD, note: '' }, [UKRAINE_KPI])).toMatchObject({ kind: 'kpi-disagrees' });
    expect(rowProblem('ukraine-war', UKRAINE_NEW, [UKRAINE_KPI])).toBeNull();
  });

  it('a row a little behind its KPI is old, not wrong', () => {
    const row = { id: 'a', category: 'Palestinian Killed (Gaza)', killed: '73,928+ (~4,000-5,000 est. missing)', note: '', lastUpdated: '2026-09-25' };
    expect(rowProblem('gaza-war', row, [{ label: 'Palestinians Killed (Gaza)', value: '74,944', lastUpdated: '2026-12-20' }])).toBeNull();
  });

  it('compares only the same people and the same period', () => {
    const row = { id: 'a', category: 'Palestinian Children Killed (Gaza)', killed: '20,179+', note: '', lastUpdated: '2026-03-27' };
    expect(rowProblem('g', row, [{ label: 'Palestinians Killed (Gaza)', value: '74,944', lastUpdated: '2026-12-20' }])).toBeNull();
    const y = { id: 'b', category: 'Killed by Gang Violence (2023)', killed: '4,789', note: '', lastUpdated: '2026-03-20' };
    expect(rowProblem('h', y, [{ label: 'Killed by Gang Violence (2021)', value: '2,700', lastUpdated: '2026-12-01' }])).toBeNull();
  });

  it('leaves alone a row that says it is a combined count, and a KPI older than the row', () => {
    const dprk = { id: 'c', category: 'DPRK Troops — Killed', killed: '7,000+ (killed or wounded combined, per HUR)', note: 'over 7,000 casualties in Kursk', lastUpdated: '2026-06-29' };
    expect(rowProblem('north-korea', dprk, [])).toBeNull();
    const row = { id: 'd', category: 'Civilians Killed', killed: '900', note: '', lastUpdated: '2026-12-20' };
    expect(rowProblem('x', row, [{ label: 'Civilian Deaths', value: '300', lastUpdated: '2026-11-01' }])).toBeNull();
    expect(rowProblem('x', { ...row, lastUpdated: '2026-10-01' }, [{ label: 'Civilian Deaths', value: '300', lastUpdated: '2026-11-01' }])).toMatchObject({ kind: 'kpi-disagrees' });
  });
});

describe('settle', () => {
  it('puts a changed row back, leaves a new wrong one out, and only reports one already published', () => {
    const root = mkdtempSync(join(tmpdir(), 'casualty-rows-'));
    try {
      const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root });
      const rel = 'trackers/ukraine-war/data/casualties.json';
      const put = (p: string, v: unknown) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), JSON.stringify(v, null, 2) + '\n'); };
      const rows = () => JSON.parse(readFileSync(join(root, rel), 'utf8'));
      put(rel, [UKRAINE_NEW]);
      put('trackers/ukraine-war/data/kpis.json', [UKRAINE_KPI]);
      git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
      put(rel, [{ ...UKRAINE_OLD, lastUpdated: '2026-12-22' }, { ...UKRAINE_OLD, id: 'brand-new' }]);
      expect(settle(root, { base: 'HEAD' }).setAside.map((p) => p.rowId)).toEqual(['civilian-killed-un', 'brand-new']);
      expect(rows()).toEqual([UKRAINE_NEW]);

      put(rel, [UKRAINE_OLD]);
      git('add', '-A'); git('commit', '-qm', 'published');
      const r = settle(root, { base: 'HEAD' });
      expect(r.setAside).toEqual([]);
      expect(r.standing.map((p) => p.rowId)).toEqual(['civilian-killed-un']);
      expect(rows()).toEqual([UKRAINE_OLD]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
