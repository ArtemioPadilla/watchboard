import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { stripPrivateFiles, PRIVATE_DIST_FILES } from './strip-private-files';

let dist: string;
beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'strip-dist-'));
  mkdirSync(join(dist, '_hourly'), { recursive: true });
});
afterEach(() => { rmSync(dist, { recursive: true, force: true }); });

describe('strip-private-files', () => {
  it('lists the light-scan state file', () => {
    expect(PRIVATE_DIST_FILES).toContain('_hourly/state.json');
  });

  it('lists the heavy-scan state and the light → heavy queue (#376)', () => {
    expect(PRIVATE_DIST_FILES).toContain('_hourly/heavy-state.json');
    expect(PRIVATE_DIST_FILES).toContain('_hourly/pending-candidates.json');
  });

  it('removes the scan state files and leaves the files the site fetches', () => {
    for (const f of ['state.json', 'heavy-state.json', 'pending-candidates.json', 'alerts.json', 'gdacs.json', 'triage-log.json', 'triage-log-2026-W48.json']) {
      writeFileSync(join(dist, '_hourly', f), '{}');
    }
    expect(stripPrivateFiles(dist)).toEqual(['_hourly/state.json', '_hourly/heavy-state.json', '_hourly/pending-candidates.json']);
    for (const f of ['state.json', 'heavy-state.json', 'pending-candidates.json']) {
      expect(existsSync(join(dist, '_hourly', f))).toBe(false);
    }
    for (const f of ['alerts.json', 'gdacs.json', 'triage-log.json', 'triage-log-2026-W48.json']) {
      expect(existsSync(join(dist, '_hourly', f))).toBe(true);
    }
  });

  it('is a no-op when the file is absent', () => {
    expect(stripPrivateFiles(dist)).toEqual([]);
  });

  it('is wired into postbuild, so both Pages and the Docker image run it', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    expect(pkg.scripts.postbuild).toContain('scripts/strip-private-files.ts');
  });

  it('CLI exits non-zero when dist is missing', () => {
    expect(() =>
      execFileSync('npx', ['tsx', join(__dirname, 'strip-private-files.ts'), join(dist, 'nope')], { stdio: 'pipe' }),
    ).toThrow();
  });
});
