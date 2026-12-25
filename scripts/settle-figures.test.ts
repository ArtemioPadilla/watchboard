import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadFigures, settle } from './settle-figures';
import { figureIssues } from './lib/figure-check';
import { FIGURE_FILES, jumps, newest, parseMember } from './lib/shared-figures';
import { FIGURE_LABEL_MAX, FIGURE_VALUE_MAX } from '../src/lib/figures';

let root: string;
const put = (rel: string, v: unknown) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), JSON.stringify(v, null, 2) + '\n'); };
const get = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
const git = (...a: string[]) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
const kpi = (id: string, label: string, value: string, lastUpdated: string, extra = {}) => ({ id, label, value, color: 'red', source: 'Reuters', contested: false, lastUpdated, ...extra });
const econ = (id: string, label: string, value: string, lastUpdated: string) => ({ id, label, value, change: 'c', direction: 'up', color: 'red', source: 'AP', lastUpdated });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'figures-'));
  put('ontology/figures.json', { figures: [
    { id: 'brent', what: 'Brent crude price', members: ['a/kpis/brent', 'b/econ/oil'] },
    { id: 'dead', what: 'People killed in Gaza', members: ['a/kpis/dead', 'b/casualties/gaza', 'b/kpis/dead'] },
  ] });
  put('trackers/a/data/kpis.json', [kpi('brent', 'Brent Crude', '$92.06/bbl', '2026-12-23'), kpi('dead', 'Killed in Gaza', '74,944', '2026-12-20')]);
  put('trackers/a/data/econ.json', []);
  put('trackers/a/data/casualties.json', []);
  put('trackers/b/data/kpis.json', [kpi('dead', 'Killed', '74,947', '2026-12-21'), kpi('rate', 'Fed Funds Rate', '4.00–4.25%', '2026-12-10')]);
  put('trackers/b/data/econ.json', [econ('oil', 'Oil Benchmark', '$103/bbl', '2026-04-01'), econ('fed', 'Fed Funds Rate (Sep)', '3.50–3.75%', '2026-09-20')]);
  put('trackers/b/data/casualties.json', [{ id: 'gaza', category: 'Gaza', killed: '73,928+', injured: '1', source: 'Wikipedia', tier: 2, contested: 'yes', note: '73,928 dead by May. Counts bodies identified.', lastUpdated: '2026-05-01' }]);
  git('init', '-q'); git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const corpus = (dir = root) => new Map(readdirSync(join(dir, 'trackers')).map((t) => [t, Object.fromEntries(FIGURE_FILES.flatMap((f) => {
  const p = join(dir, `trackers/${t}/data/${f}.json`);
  return existsSync(p) ? [[f, JSON.parse(readFileSync(p, 'utf8'))]] : [];
}))]));

describe('settle', () => {
  it('gives every topic the newest value, with its date and source, and leaves nothing for the validator', () => {
    expect(figureIssues(corpus(), loadFigures(root)).errors.map((e) => e.ref)).toEqual(['b/casualties/gaza', 'b/econ/fed', 'b/econ/oil', 'b/casualties/gaza']);
    settle(root, { base: 'HEAD' });
    expect(get('trackers/b/data/econ.json')).toEqual([expect.objectContaining({ id: 'oil', value: '$92.06/bbl', lastUpdated: '2026-12-23', source: 'Reuters' })]);
    expect(get('trackers/a/data/kpis.json')[1]).toMatchObject({ value: '74,947', lastUpdated: '2026-12-21' });
    // The sentence that quoted the old toll goes with it.
    expect(get('trackers/b/data/casualties.json')[0]).toMatchObject({ killed: '74,947', source: 'Reuters', tier: 2, note: 'Counts bodies identified.' });
    expect(figureIssues(corpus(), loadFigures(root)).errors).toEqual([]);
    expect(settle(root, { base: 'HEAD' }).files).toEqual([]);
  });
  it('a feed gives its figure and never takes one: behind the others, it stands aside', () => {
    put('ontology/figures.json', { figures: [{ id: 'brent', what: 'Brent crude price', members: ['a/kpis/brent', 'b/econ/oil'], feed: 'b/econ/oil' }] });
    expect(figureIssues(corpus(), loadFigures(root)).errors.filter((e) => e.ref.endsWith('oil'))).toEqual([]);
    settle(root, { base: 'HEAD' });
    expect(get('trackers/b/data/econ.json')[0].value).toBe('$103/bbl');
    put('trackers/b/data/econ.json', [econ('oil', 'Oil Benchmark', '$95.10', '2026-12-24')]);
    settle(root, { base: 'HEAD' });
    expect(get('trackers/a/data/kpis.json')[0].value).toBe('$95.10');
  });
  it('a status goes back to the figure it replaced; a new one is left out', () => {
    const rows = get('trackers/b/data/kpis.json');
    put('trackers/b/data/kpis.json', [rows[0], { ...rows[1], value: 'Raised on Dec 10' }, kpi('new', 'Talks', 'Suspended', '2026-12-24')]);
    const { outcomes } = settle(root, { base: 'HEAD' });
    expect(get('trackers/b/data/kpis.json').map((k: { value: string }) => k.value)).toEqual(['74,947', '4.00–4.25%']);
    expect(outcomes.filter((o) => o.what !== 'shared').map((o) => o.what)).toEqual(['restored', 'left-out', 'one-per-page']);
  });
  it('does not spread a figure that jumped fivefold', () => {
    const rows = get('trackers/a/data/kpis.json');
    put('trackers/a/data/kpis.json', [{ ...rows[0], value: '$9,206/bbl', lastUpdated: '2026-12-24' }, rows[1]]);
    settle(root, { base: 'HEAD' });
    expect(get('trackers/b/data/econ.json')[0].value).toBe('$92.06/bbl');
  });
  it("an act job writes its own topic's files only; the build leaves a bad row out instead of stopping", () => {
    expect(settle(root, { base: 'HEAD', tracker: 'a' }).files).toEqual(['trackers/a/data/kpis.json']);
    put('trackers/a/data/kpis.json', [...get('trackers/a/data/kpis.json'), kpi('bad', 'Talks', 'Suspended', '2026-12-24')]);
    git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'y');
    settle(root, { base: null });
    expect(get('trackers/a/data/kpis.json')).toHaveLength(2);
    expect(figureIssues(corpus(), loadFigures(root)).errors).toEqual([]);
  });
});

it('newest: the day, then the better source; an injured cell only when it is alone', () => {
  const m = (ref: string, lastUpdated: string, source: string) => ({ member: parseMember(ref), row: { id: 'x', lastUpdated, source } });
  expect(newest([m('a/kpis/x', '2026-12-20', 'Unknown Blog'), m('b/kpis/x', '2026-12-20', 'Reuters')]).member.tracker).toBe('b');
  expect(newest([m('a/kpis/x', '2026-12-20', 'Reuters'), m('b/casualties/x/injured', '2026-12-22', 'Reuters')]).member.tracker).toBe('a');
});

it('jumps reads the scale', () => {
  expect(jumps('~1.699M', '~1,698,574')).toBe(false);
  expect(jumps('$7.16/bu', '$716.00/bu')).toBe(true);
});

describe('the pipeline', () => {
  const wf = (n: string) => readFileSync(`.github/workflows/${n}.yml`, 'utf8');
  it('every writer of figures runs it, and the build before it validates', () => {
    for (const n of ['update-data', 'hourly-scan', 'kpi-refresh', 'seed-tracker', 'init-tracker']) expect(wf(n), n).toContain('scripts/settle-figures.ts --base HEAD');
    const deploy = wf('deploy');
    expect(deploy.indexOf('settle-figures.ts --build')).toBeGreaterThan(0);
    expect(deploy.indexOf('settle-figures.ts --build')).toBeLessThan(deploy.indexOf('npm run validate-data'));
  });
  it('the prompts ask for what the rules keep', () => {
    for (const n of ['update-data', 'kpi-refresh', 'seed-tracker', 'init-tracker']) {
      expect(wf(n), n).toMatch(new RegExp(`at most ${FIGURE_VALUE_MAX}\\s+characters`));
      expect(wf(n), n).toContain(`at most ${FIGURE_LABEL_MAX}`);
    }
    expect(wf('hourly-scan')).toContain(`at most ${FIGURE_VALUE_MAX} characters`);
  });
});

it('the figures on disk: each one a figure, one per page, and the same in every topic', () => {
  expect(figureIssues(corpus(process.cwd()), loadFigures(process.cwd())).errors).toEqual([]);
});
