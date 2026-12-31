import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { serializeMemory } from '../../scripts/translate/string-table';

const SCRIPT = resolve('scripts/ci/resolve-rebase-conflicts.sh');
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const put = (dir: string, f: string, s: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); };
const J = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const read = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const idx = (file: string, ts: string) => ({ file, timestamp: ts, status: 'success', trackerCount: 1, errorCount: 0, pipeline: 'hourly' });
const RECENT = new Date(Date.now() - 3600_000).toISOString();
const RECENT2 = new Date(Date.now() - 1800_000).toISOString();

/** base → main commits `mainFiles`, job commits `jobFiles`, then the job runs `git pull --rebase` and stops on conflicts. */
function conflicted(mainFiles: Record<string, string>, jobFiles: Record<string, string>, baseFiles: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rrc-'));
  const origin = join(root, 'o.git'); git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  const a = join(root, 'a'); git(root, 'clone', '-q', origin, a);
  git(a, 'config', 'user.email', 'a@b'); git(a, 'config', 'user.name', 't');
  for (const f of new Set([...Object.keys(mainFiles), ...Object.keys(jobFiles)])) put(a, f, baseFiles[f] ?? 'base\n');
  git(a, 'add', '.'); git(a, 'commit', '-qm', 'base'); git(a, 'push', '-q', 'origin', 'main');
  const job = join(root, 'job'); git(root, 'clone', '-q', origin, job);
  git(job, 'config', 'user.email', 'a@b'); git(job, 'config', 'user.name', 't');
  for (const [f, s] of Object.entries(mainFiles)) put(a, f, s);
  git(a, 'commit', '-qam', 'main'); git(a, 'push', '-q', 'origin', 'main');
  for (const [f, s] of Object.entries(jobFiles)) put(job, f, s);
  git(job, 'commit', '-qam', 'job');
  expect(spawnSync('git', ['pull', '--rebase', 'origin', 'main'], { cwd: job }).status).not.toBe(0);
  return job;
}

describe('resolve-rebase-conflicts.sh', () => {
  // 20 Dec 2026: a dispatched and a scheduled translation of one slot ended
  // seconds apart, and the second lost its two trackers to this conflict.
  it('merges two translation runs of the same tracker: both keep the files they recorded', () => {
    const F = 'trackers/serbia-explosives-factory-blast/translation-hashes.json';
    const hashes = (es: Record<string, string>, last: string, fr: Record<string, string> = { 'meta.json': 'f0' }) =>
      J({ version: 3, locales: { es: { lastTranslated: last, hashes: es }, fr: { lastTranslated: '2026-12-15T22:00:00Z', hashes: fr } } });
    const job = conflicted(
      { [F]: hashes({ 'kpis.json': 'k1', 'meta.json': 'm-main' }, '2026-12-20T22:11:06Z', { 'meta.json': 'f1' }) },
      { [F]: hashes({ 'digests.json': 'd-job', 'meta.json': 'm-job' }, '2026-12-20T22:20:56Z') },
      { [F]: hashes({ 'claims.json': 'c0', 'meta.json': 'm0' }, '2026-12-19T22:00:00Z') },
    );
    const r = spawnSync('bash', [SCRIPT, '--all-trackers'], { cwd: job, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const out = read(job, F) as { version: number; locales: Record<string, { lastTranslated: string; hashes: Record<string, string> }> };
    expect(out.version).toBe(3);
    // Both changed meta.json: the job's file wins, and so does its hash. Both dropped claims.json.
    expect(out.locales.es).toEqual({ lastTranslated: '2026-12-20T22:20:56Z', hashes: { 'digests.json': 'd-job', 'kpis.json': 'k1', 'meta.json': 'm-job' } });
    // The job did not touch French: main's newer record stays.
    expect(out.locales.fr.hashes).toEqual({ 'meta.json': 'f1' });
  });

  it('the translation memory keeps what both added, in the form its writer gives it, for a job that owns no tracker', () => {
    const F = 'i18n/memory/es.json';
    const memory = (entries: Record<string, string>) => serializeMemory({ version: 1, locale: 'es', entries: Object.fromEntries(Object.entries(entries).map(([k, t]) => [k, { t, d: '2026-12-31' }])) });
    const job = conflicted({ [F]: memory({ a: 'uno', b: 'dos (main)', m: 'de main' }) }, { [F]: memory({ a: 'uno', b: 'dos', j: 'del job', z: 'nuevo' }) }, { [F]: memory({ a: 'uno', b: 'dos', old: 'ido' }) });
    const r = spawnSync('bash', [SCRIPT, 'none'], { cwd: job, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(readFileSync(join(job, F), 'utf8')).toBe(memory({ a: 'uno', b: 'dos (main)', j: 'del job', m: 'de main', z: 'nuevo' }));
  });

  it('keeps BOTH sides of the metrics index, the events partition and the digests', () => {
    const EV = 'trackers/gaza-war/data/events/2026-09-24.json';
    const DG = 'trackers/gaza-war/data/digests.json';
    const job = conflicted(
      {
        'public/_metrics/index.json': J([idx('main-run.json', RECENT)]),
        [EV]: J([{ id: 'shared', title: 'old' }, { id: 'from-main' }]),
        [DG]: J([{ date: '2026-09-24', title: 'Nightly digest' }]),
        'public/_hourly/state.json': 'MAIN\n',
      },
      {
        'public/_metrics/index.json': J([idx('job-run.json', RECENT2)]),
        [EV]: J([{ id: 'shared', title: 'job re-verified' }, { id: 'from-job' }]),
        [DG]: J([{ date: '2026-09-24', title: 'Hourly digest' }]),
        'public/_hourly/state.json': 'JOB\n',
      },
    );
    const r = spawnSync('bash', [SCRIPT, 'gaza-war'], { cwd: job, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(read(job, 'public/_metrics/index.json').map((e: { file: string }) => e.file)).toEqual(['main-run.json', 'job-run.json']);
    expect(read(job, EV)).toEqual([{ id: 'shared', title: 'job re-verified' }, { id: 'from-main' }, { id: 'from-job' }]);
    expect(read(job, DG).map((d: { title: string }) => d.title).sort()).toEqual(['Hourly digest', 'Nightly digest']);
    expect(readFileSync(join(job, 'public/_hourly/state.json'), 'utf8')).toBe('MAIN\n');
    expect(git(job, 'status', '--porcelain')).toBe('');
    expect(git(job, 'log', '-1', '--format=%s').trim()).toBe('job');
  });

  it("takes the job's whole non-array tracker file, but says so", () => {
    const job = conflicted({ 'trackers/gaza-war/data/kpis.json': 'MAIN\n' }, { 'trackers/gaza-war/data/kpis.json': 'JOB\n' });
    const r = spawnSync('bash', [SCRIPT, 'gaza-war'], { cwd: job, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(readFileSync(join(job, 'trackers/gaza-war/data/kpis.json'), 'utf8')).toBe('JOB\n');
    expect(r.stdout).toContain("::warning::resolve-rebase-conflicts: took the job's whole trackers/gaza-war/data/kpis.json");
  });

  it('aborts on a conflict outside the policy and leaves the job commit intact', () => {
    const job = conflicted({ 'trackers/sudan-conflict/data/kpis.json': 'MAIN\n' }, { 'trackers/sudan-conflict/data/kpis.json': 'JOB\n' });
    const r = spawnSync('bash', [SCRIPT, 'gaza-war'], { cwd: job, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain('trackers/sudan-conflict/data/kpis.json');
    expect(readFileSync(join(job, 'trackers/sudan-conflict/data/kpis.json'), 'utf8')).toBe('JOB\n');
    expect(git(job, 'log', '-1', '--format=%s').trim()).toBe('job');
  });
});

describe('resolve-rebase-conflicts.sh: ontology files written at ingestion', () => {
  /** Like conflicted(), but with a JSON base so the three-way modes see what each side changed. */
  function conflicted3(base: Record<string, string>, mainFiles: Record<string, string>, jobFiles: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'rrc3-'));
    const origin = join(root, 'o.git'); git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    const a = join(root, 'a'); git(root, 'clone', '-q', origin, a);
    git(a, 'config', 'user.email', 'a@b'); git(a, 'config', 'user.name', 't');
    for (const [f, s] of Object.entries(base)) put(a, f, s);
    git(a, 'add', '.'); git(a, 'commit', '-qm', 'base'); git(a, 'push', '-q', 'origin', 'main');
    const job = join(root, 'job'); git(root, 'clone', '-q', origin, job);
    git(job, 'config', 'user.email', 'a@b'); git(job, 'config', 'user.name', 't');
    for (const [f, s] of Object.entries(mainFiles)) put(a, f, s);
    git(a, 'commit', '-qam', 'main'); git(a, 'push', '-q', 'origin', 'main');
    for (const [f, s] of Object.entries(jobFiles)) put(job, f, s);
    git(job, 'commit', '-qam', 'job');
    expect(spawnSync('git', ['pull', '--rebase', 'origin', 'main'], { cwd: job }).status).not.toBe(0);
    return job;
  }
  const ee = (events: Record<string, unknown>) => {
    const lines = Object.keys(events).sort().map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(events[id])}`);
    return `{\n  "version": 1,\n  "tracker": "yemen-conflict",\n  "catalog": "2026-12-14T00:00:00.000Z",\n  "events": {\n${lines.join(',\n')}\n  }\n}\n`;
  };
  const hp = (id: string, members: [string, string][]) => ({ id, date: '2026-12-10', title: 't', members: members.map(([tracker, event]) => ({ tracker, event, date: '2026-12-10', title: 't' })), sources: [], articles: [] });
  const month = (list: unknown[]) => `{\n  "version": 1,\n  "month": "2026-12",\n  "happenings": [\n${list.map((h) => `    ${JSON.stringify(h)}`).join(',\n')}\n  ]\n}\n`;

  it('merges event-entities lines by id, three-way, and happenings by id with main winning a shared member', () => {
    const EE = 'ontology/event-entities/yemen-conflict.json';
    const HP = 'ontology/happenings/2026-12.json';
    const A = { entities: ['Q805'] };
    const job = conflicted3(
      { [EE]: ee({ a: A, b: A, c: A }), [HP]: month([hp('hp_20261210_aaaaaa', [['x', '1'], ['y', '1']])]) },
      // main: the weekly rebuild re-extracted b (and c), and grouped y/2 with z/2
      { [EE]: ee({ a: A, b: { entities: ['Q805', 'Q1'] }, c: { entities: ['Q2'] } }), [HP]: month([hp('hp_20261210_aaaaaa', [['x', '1'], ['y', '1']]), hp('hp_20261210_bbbbbb', [['y', '2'], ['z', '2']])]) },
      // job: added d, removed c; grouped y/2 with w/2 (clashes with main) and q/3 with r/3
      { [EE]: ee({ a: A, b: A, d: { entities: ['Q3'] } }), [HP]: month([hp('hp_20261210_aaaaaa', [['x', '1'], ['y', '1']]), hp('hp_20261210_cccccc', [['y', '2'], ['w', '2']]), hp('hp_20261210_dddddd', [['q', '3'], ['r', '3']])]) },
    );
    const r = spawnSync('bash', [SCRIPT, 'yemen-conflict'], { cwd: job, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(readFileSync(join(job, EE), 'utf8')).toBe(ee({ a: A, b: { entities: ['Q805', 'Q1'] }, d: { entities: ['Q3'] } }));
    expect(read(job, HP).happenings.map((h: { id: string }) => h.id)).toEqual(['hp_20261210_aaaaaa', 'hp_20261210_bbbbbb', 'hp_20261210_dddddd']);
    expect(git(job, 'status', '--porcelain')).toBe('');
  });
});
