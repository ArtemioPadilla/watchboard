import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkData, checkJson, checkSchema, main } from './hold-broken-trackers';

const NATO = join(__dirname, '../../tests/fixtures/broken-json/nato-meta-2026-12-21.json.txt');
const META = { operationName: 'Op', dayCount: 1, dateline: 'x', heroHeadline: 'h', heroSubtitle: 's', footerNote: '', lastUpdated: '2026-12-20T00:00:00Z' };

let root: string;
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
const put = (rel: string, content: unknown) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
};
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hold-'));
  git('init', '-q');
  put('.gitignore', 'trackers/*/data/review-manifest.json\n');
  for (const slug of ['nato-us-tensions', 'good', 'other']) {
    put(`trackers/${slug}/tracker.json`, { slug });
    put(`trackers/${slug}/data/meta.json`, META);
    put(`trackers/${slug}/data/update-log.json`, { lastNightlyRun: '2026-12-20T14:00:00Z' });
  }
  git('add', '-A');
  git('commit', '-qm', 'base');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('json', () => {
  it('the night of 2026-12-21: the quote is repaired and no tracker is held', () => {
    cpSync(NATO, join(root, 'trackers/nato-us-tensions/data/meta.json'));
    put('trackers/good/data/meta.json', { ...META, heroHeadline: 'new' });
    const r = checkJson(root, { base: 'HEAD' });
    expect(r).toMatchObject({ valid: true, held: [], problems: [] });
    expect(r.repaired.map((x) => x.file)).toEqual(['trackers/nato-us-tensions/data/meta.json']);
    expect(JSON.parse(read('trackers/good/data/meta.json')).heroHeadline).toBe('new');
  });

  it('a file with no single reading holds its tracker, whole, and nobody else', () => {
    const held = join(root, '..', `held-${Date.now()}`);
    put('trackers/other/data/meta.json', '{\n  "heroHeadline": "The army said the,\n  "x": 1\n}');
    put('trackers/other/data/events/2026-12-21.json', [{ id: 'new' }]);
    put('trackers/other/data/update-log.json', { lastNightlyRun: '2026-12-21T14:20:00Z' });
    put('trackers/other/data/review-manifest.json', { ignored: true });
    put('trackers/good/data/events/2026-12-21.json', [{ id: 'kept' }]);
    git('add', 'trackers/');
    const r = checkJson(root, { base: 'HEAD', heldDir: held });
    expect(r).toMatchObject({ valid: true, held: ['other'] });
    expect(r.cause).toBe('trackers/other/data/meta.json:2 (invalid JSON)');
    // Back to main, events and nightly clock included: due again tomorrow.
    expect(JSON.parse(read('trackers/other/data/meta.json'))).toEqual(META);
    expect(existsSync(join(root, 'trackers/other/data/events/2026-12-21.json'))).toBe(false);
    expect(read('trackers/other/data/update-log.json')).toContain('2026-12-20T14');
    expect(existsSync(join(root, 'trackers/other/data/review-manifest.json'))).toBe(true);
    expect(read('trackers/good/data/events/2026-12-21.json')).toContain('kept');
    // What it wrote is kept for the artifact.
    expect(existsSync(join(held, 'trackers/other/data/events/2026-12-21.json'))).toBe(true);
    rmSync(held, { recursive: true, force: true });
  });

  it('a tracker that is new in this run is removed, not left half written', () => {
    put('trackers/brand-new/tracker.json', '{');
    const r = checkJson(root, { base: 'HEAD' });
    expect(r).toMatchObject({ valid: true, held: ['brand-new'] });
    expect(existsSync(join(root, 'trackers/brand-new'))).toBe(false);
  });

  it('a file broken on the base itself is reported: going back repairs nothing', () => {
    put('trackers/good/data/kpis.json', '[{');
    git('add', '-A');
    git('commit', '-qm', 'broken base');
    const r = checkJson(root, { base: 'HEAD' });
    expect(r).toMatchObject({ valid: false, held: [] });
    expect(r.cause).toContain('trackers/good/data/kpis.json');
  });

  it('--repair-only never restores anything and fails when something is left', async () => {
    const broken = '{\n  "heroHeadline": "The army said the,\n  "x": 1\n}';
    put('trackers/other/data/meta.json', broken);
    const out = join(root, 'out');
    expect(await main(['json', '--tracker', 'other', '--repair-only', '--output', out, '--summary', join(root, 'sum')], root)).toBe(1);
    expect(read('trackers/other/data/meta.json')).toBe(broken);
    expect(read('out')).toMatch(/^valid=false\nheld=\n/);
    expect(await main(['json', '--tracker', 'good', '--repair-only', '--output', out, '--summary', join(root, 'sum')], root)).toBe(0);
  });

  it('refuses a tracker name that is not a slug', async () => {
    expect(await main(['json', '--tracker', '../..'], root)).toBe(2);
  });
});

describe('schema', () => {
  it('holds only the trackers that fail Zod and names the field, never the value', async () => {
    put('trackers/other/data/kpis.json', [{ id: 'k', label: 'SECRET VALUE', value: 7 }]);
    put('trackers/good/data/meta.json', { ...META, heroHeadline: 'new' });
    const r = await checkSchema(root, { base: 'HEAD' });
    expect(r).toMatchObject({ valid: true, held: ['other'] });
    expect(r.cause).toMatch(/^trackers\/other\/data\/kpis\.json \(fails its schema at 0\./);
    expect(r.cause).not.toContain('SECRET');
    expect(existsSync(join(root, 'trackers/other/data/kpis.json'))).toBe(false);
    expect(JSON.parse(read('trackers/good/data/meta.json')).heroHeadline).toBe('new');
  });
});

describe('data', () => {
  const issue = (tracker: string, message = 'x') => ({ tracker, file: `trackers/${tracker}/data/kpis.json`, kind: 'duplicate', message });

  it('holds the tracker the deploy would refuse, and only that one', () => {
    put('trackers/good/data/meta.json', { ...META, heroHeadline: 'new' });
    put('trackers/other/data/kpis.json', [{ id: 'a' }, { id: 'a' }]);
    const r = checkData(root, { base: 'HEAD' }, (at) => (existsSync(join(at, 'trackers/other/data/kpis.json')) ? [issue('other')] : []));
    expect(r).toMatchObject({ valid: true, held: ['other'] });
    expect(r.cause).toBe('trackers/other/data/kpis.json (fails the duplicate check of the deploy)');
    expect(JSON.parse(read('trackers/good/data/meta.json')).heroHeadline).toBe('new');
  });

  it('a figure two trackers share is put right by holding the one that changed', () => {
    put('trackers/good/data/econ.json', [{ id: 'oil', value: '9' }]);
    const r = checkData(root, { base: 'HEAD' }, (at) => (existsSync(join(at, 'trackers/good/data/econ.json')) ? [issue('other', 'other/econ/oil says 8 and good/econ/oil says 9')] : []));
    expect(r).toMatchObject({ valid: true, held: ['good'] });
  });

  it('what was wrong before the run is reported and holds nobody', () => {
    put('trackers/good/data/meta.json', { ...META, heroHeadline: 'new' });
    const r = checkData(root, { base: 'HEAD' }, () => [issue('other')]);
    expect(r).toMatchObject({ valid: false, held: [] });
    expect(r.cause).toContain('did before this run');
  });

  it('a validator that did not finish is not a pass', () => {
    expect(() => checkData(root, { base: 'HEAD' })).toThrow('did not finish');
  });
});
