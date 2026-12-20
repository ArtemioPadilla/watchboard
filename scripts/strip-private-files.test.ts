import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { symlinkSync, readdirSync } from 'fs';
import { stripPrivateFiles, PRIVATE_DIST_FILES, stripUnexpectedSocialFiles, unexpectedSocialFiles, isExpectedSocialFile } from './strip-private-files';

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

  // Security audit round 3 (N7): public/_social/ is published whole, on the
  // origin of /social/, and nothing there is covered by a CSP.
  describe('dist/_social keeps only what the social pipeline writes', () => {
    const social = () => join(dist, '_social');
    const seed = () => {
      mkdirSync(join(social(), 'sub'), { recursive: true });
      for (const f of ['budget.json', 'history.json', 'notified-proposals.json', 'queue-2026-12-20.json', 'video-post-progress-2026-12-20.json', 'video-post-deepdive-2026-12-18.json', 'prompt-latest.txt']) {
        writeFileSync(join(social(), f), '[]');
      }
      for (const f of ['x.html', 'x.svg', 'notes.txt', 'run.js', 'queue.json.html', '.hidden.json', 'sub/y.json']) {
        writeFileSync(join(social(), f), '<script>alert(1)</script>');
      }
      symlinkSync(join(dist, '_hourly'), join(social(), 'link.json'));
    };

    it('removes pages, scripts, other text, hidden files, sub-directories and symlinks', () => {
      seed();
      expect(unexpectedSocialFiles(dist)).toEqual(['_social/.hidden.json', '_social/link.json', '_social/notes.txt', '_social/queue.json.html', '_social/run.js', '_social/sub', '_social/x.html', '_social/x.svg']);
      expect(stripUnexpectedSocialFiles(dist)).toEqual(['_social/.hidden.json', '_social/link.json', '_social/notes.txt', '_social/queue.json.html', '_social/run.js', '_social/sub', '_social/x.html', '_social/x.svg']);
      expect(readdirSync(social()).sort()).toEqual(['budget.json', 'history.json', 'notified-proposals.json', 'prompt-latest.txt', 'queue-2026-12-20.json', 'video-post-deepdive-2026-12-18.json', 'video-post-progress-2026-12-20.json']);
      expect(unexpectedSocialFiles(dist)).toEqual([]);
      // The symlink went, not what it pointed at.
      expect(existsSync(join(dist, '_hourly'))).toBe(true);
    });

    it('is a no-op without the directory', () => {
      expect(stripUnexpectedSocialFiles(dist)).toEqual([]);
    });

    it('accepts every file public/_social/ holds today (the site fetches budget, history and the queues)', () => {
      const names = readdirSync(join(__dirname, '..', 'public', '_social'));
      expect(names.length).toBeGreaterThan(100);
      expect(names.filter((n) => !isExpectedSocialFile(n))).toEqual([]);
    });

    it('CLI: strips them, warns, and leaves the expected files', () => {
      seed();
      const out = execFileSync('npx', ['tsx', join(__dirname, 'strip-private-files.ts'), dist], { encoding: 'utf8' });
      expect(out).toMatch(/::warning title=Unexpected files in public\/_social::not published: .*_social\/x\.html/);
      expect(existsSync(join(social(), 'x.html'))).toBe(false);
      expect(existsSync(join(social(), 'history.json'))).toBe(true);
    });
  });

  it('CLI exits non-zero when dist is missing', () => {
    expect(() =>
      execFileSync('npx', ['tsx', join(__dirname, 'strip-private-files.ts'), join(dist, 'nope')], { stdio: 'pipe' }),
    ).toThrow();
  });
});
