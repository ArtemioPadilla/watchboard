import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { SITE_VIDEO_ARTIFACTS } from '../../src/lib/site-videos';
import { goodStems, install, pickArtifacts, type Artifact } from './fetch-site-videos';

const artifact = (id: number, over: Partial<Artifact> = {}): Artifact => ({
  id, name: 'site-video-brief', expired: false, created_at: `2026-12-2${id}T03:00:00Z`, size_in_bytes: 1,
  workflow_run: { head_branch: 'main', head_repository_id: 7, repository_id: 7 }, ...over,
});

describe('pickArtifacts', () => {
  it('takes ours from main, newest first, and nobody else’s', () => {
    expect(pickArtifacts([
      artifact(1), artifact(4, { name: 'site-video-deepdive' }), artifact(3, { expired: true }), artifact(5, { name: 'site-video' }),
      artifact(6, { workflow_run: { head_branch: 'main', head_repository_id: 99, repository_id: 7 } }), // a fork's own main
      artifact(7, { workflow_run: { head_branch: 'claude/x', head_repository_id: 7, repository_id: 7 } }),
      artifact(8, { workflow_run: null }),
    ]).map((a) => a.id)).toEqual([4, 1]);
  });

  it('asks for the names the video workflow uploads', () => {
    const wf = parse(readFileSync('.github/workflows/video-formats.yml', 'utf8'));
    const upload = wf.jobs.video.steps.find((s: { name?: string }) => s.name === 'Hand them to the next deploy');
    const names = ['brief', 'progress', 'deepdive'].map((f) => upload.with.name.replace('${{ matrix.format }}', f));
    expect(names).toEqual([...SITE_VIDEO_ARTIFACTS]);
  });
});

describe('install', () => {
  let from = '', to = '';
  beforeEach(() => { from = mkdtempSync(join(tmpdir(), 'from-')); to = join(mkdtempSync(join(tmpdir(), 'to-')), 'videos'); });
  afterEach(() => { for (const d of [from, to]) rmSync(d, { recursive: true, force: true }); });
  const put = (stem: string, mp4 = '\0\0\0\x20ftypisom', date = stem.slice(6, 16)) => {
    writeFileSync(join(from, `${stem}.mp4`), mp4, 'latin1');
    writeFileSync(join(from, `${stem}.jpg`), '\xff\xd8\xff\xe0', 'latin1');
    writeFileSync(join(from, `${stem}.json`), JSON.stringify({ version: 1, format: 'brief', date, lang: 'en', seconds: 50, stories: [{ slug: 'mexico', name: 'Mexico', headline: 'x' }], script: ['x'] }));
  };

  it('copies only files that are what their names say', () => {
    put('brief-2026-12-24.en');
    put('brief-2026-12-23.en', '<html>not a film');
    put('brief-2026-12-22.en', undefined, '2026-12-21');
    writeFileSync(join(from, 'evil.html'), '<script>');
    expect(goodStems(from)).toEqual(['brief-2026-12-24.en']);
    expect(install(from, to, 1e6)).toBeGreaterThan(0);
    expect(existsSync(join(to, 'brief-2026-12-24.en.mp4'))).toBe(true);
    expect(existsSync(join(to, 'evil.html'))).toBe(false);
  });

  it('keeps what is there (it is newer) and stops at the room left', () => {
    put('brief-2026-12-24.en');
    expect(install(from, to, 10)).toBe(0);
    expect(install(from, to, 1e6)).toBeGreaterThan(0);
    expect(install(from, to, 1e6)).toBe(0);
  });
});
