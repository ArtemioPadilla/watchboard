// AI-04 / E4-06: the nightly stamps meta.lastUpdated, and keeps the run's
// digest, only when the run changed real data. The rule is unit-tested in
// scripts/lib/run-meta.test.ts; this file pins the workflow wiring and runs
// the CLI against a real git repo, because the CLI's job is the git side.
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const SCRIPT = path.join(ROOT, 'scripts/settle-run-meta.ts');

describe('update-data.yml "Stamp update-log"', () => {
  const step = () => {
    const src = readFileSync(path.join(ROOT, '.github/workflows/update-data.yml'), 'utf8');
    const s = src.split(/\n\s+- name: /).find((x) => x.startsWith('Stamp update-log\n'));
    expect(s).toBeDefined();
    return s as string;
  };

  it('settles meta and digests through settle-run-meta.ts', () => {
    // The slug arrives through env (S-03), never pasted into the script.
    expect(step()).toContain('SLUG: ${{ matrix.slug }}');
    expect(step()).toContain('npx tsx scripts/settle-run-meta.ts --slug "$SLUG" --now "$NOW"');
  });

  it('no longer stamps meta.lastUpdated unconditionally', () => {
    expect(step()).not.toMatch(/meta\.lastUpdated\s*=/);
  });
});

describe('settle-run-meta.ts on a git checkout', () => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' });
  const put = (cwd: string, rel: string, content: string) => {
    mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true });
    writeFileSync(path.join(cwd, rel), content);
  };
  const read = (cwd: string, rel: string) => readFileSync(path.join(cwd, rel), 'utf8');

  const HEAD_META = '{\n  "lastUpdated": "2026-12-01T09:00:00Z",\n  "breaking": true\n}\n';
  const HEAD_DIGESTS = '[{"date":"2026-12-01","title":"a","summary":"news"}]\n';
  const T = 'trackers/demo/data';

  function repo(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'settle-run-meta-'));
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 't');
    put(dir, `${T}/meta.json`, HEAD_META);
    put(dir, `${T}/digests.json`, HEAD_DIGESTS);
    put(dir, `${T}/update-log.json`, '{}\n');
    put(dir, `${T}/kpis.json`, '[{"id":"k","value":"1"}]\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'init');
    return dir;
  }

  const run = (cwd: string) =>
    spawnSync(TSX, [SCRIPT, '--slug', 'demo', '--now', '2026-12-08T14:00:00.000Z'], { cwd, encoding: 'utf8' });

  it('a meta-only run leaves no digest and no new lastUpdated', () => {
    const dir = repo();
    try {
      put(dir, `${T}/meta.json`, '{\n  "lastUpdated": "2026-12-08T06:00:00Z",\n  "breaking": false\n}\n');
      put(dir, `${T}/digests.json`, '[{"date":"2026-12-08","title":"b","summary":"no new events"},{"date":"2026-12-01","title":"a","summary":"news"}]\n');
      put(dir, `${T}/update-log.json`, '{"lastRun":"2026-12-08T14:00:00.000Z"}\n');
      // Re-serialised, same data: not a change.
      put(dir, `${T}/kpis.json`, '[\n  {\n    "id": "k",\n    "value": "1"\n  }\n]\n');
      const r = run(dir);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain('real_changes=0');
      expect(read(dir, `${T}/digests.json`)).toBe(HEAD_DIGESTS);
      const meta = JSON.parse(read(dir, `${T}/meta.json`));
      expect(meta.lastUpdated).toBe('2026-12-01T09:00:00Z');
      expect(meta.breaking).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('a run with a new event partition stamps now and keeps its digest', () => {
    const dir = repo();
    try {
      const digests = '[{"date":"2026-12-08","title":"b","summary":"strike"},{"date":"2026-12-01","title":"a","summary":"news"}]\n';
      put(dir, `${T}/events/2026-12-08.json`, '[{"id":"e1"}]\n');
      put(dir, `${T}/digests.json`, digests);
      const r = run(dir);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain('real_changes=1');
      expect(read(dir, `${T}/digests.json`)).toBe(digests);
      expect(JSON.parse(read(dir, `${T}/meta.json`)).lastUpdated).toBe('2026-12-08T14:00:00.000Z');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('a run that touched nothing leaves the checkout clean', () => {
    const dir = repo();
    try {
      const r = run(dir);
      expect(r.status, r.stderr).toBe(0);
      expect(git(dir, 'status', '--porcelain')).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
