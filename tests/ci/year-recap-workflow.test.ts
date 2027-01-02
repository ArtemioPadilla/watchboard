/**
 * year-recap.yml runs on three days of the year, so what is wrong in it is
 * found a year late. What can be checked without waiting is checked here.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = { name?: string; id?: string; run?: string; if?: string; with?: Record<string, string>; env?: Record<string, string> };
const wf = parse(readFileSync('.github/workflows/year-recap.yml', 'utf8')) as {
  on: { schedule: { cron: string }[] };
  jobs: Record<string, { if?: string; steps: Step[]; concurrency?: { group: string } }>;
};
const at = (job: string, name: string) => wf.jobs[job].steps.findIndex((s) => s.name === name);

function setup(env: Record<string, string>): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'recap-'));
  const out = join(dir, 'out');
  writeFileSync(out, '');
  execFileSync('bash', ['-eo', 'pipefail', '-c', wf.jobs.setup.steps[0].run!], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(dir, 'sum'), CRON: '', REF: 'refs/heads/main', ...env }, stdio: 'pipe' });
  return Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

describe('year-recap.yml', () => {
  it('every cron has its mode', () => {
    const modes = wf.on.schedule.map(({ cron }) => setup({ CRON: cron }).mode);
    expect(modes).toEqual(['rehearsal', 'draft', 'draft', 'remind', 'publish', 'publish', 'publish']);
    expect(wf.on.schedule.filter((_, i) => modes[i] === 'draft').every(({ cron }) => / 30 12 \*$/.test(cron))).toBe(true);
    expect(wf.on.schedule.filter((_, i) => modes[i] === 'publish').every(({ cron }) => / 31 12 \*$/.test(cron))).toBe(true);
  });
  it('by hand it rehearses unless told otherwise, and only main drafts or publishes', () => {
    expect(setup({ INPUT_YEAR: '2026' })).toMatchObject({ mode: 'rehearsal', year: '2026', editions: '["year","good"]' });
    expect(setup({ INPUT_YEAR: '2026', INPUT_EDITION: 'good' }).editions).toBe('["good"]');
    expect(setup({ INPUT_YEAR: '2026' }).until).toMatch(/^2026-/);
    expect(() => setup({ INPUT_MODE: 'publish', REF: 'refs/heads/claude/x' })).toThrow();
    expect(() => setup({ INPUT_YEAR: '2026; rm' })).toThrow();
    expect(() => setup({ CRON: '0 0 1 1 *' })).toThrow();
  });
  it('the draft is kept only after its owner was sent it, and the issue that stops it was opened before', () => {
    expect(at('make', 'Open the issue that stops it')).toBeGreaterThan(at('make', 'Voices, render and check'));
    expect(at('make', 'Send both videos to the private chat')).toBeGreaterThan(at('make', 'Open the issue that stops it'));
    expect(at('make', 'Keep the videos')).toBeGreaterThan(at('make', 'Send both videos to the private chat'));
    expect(wf.jobs.make.steps.some((s) => s.run?.includes('year-recap-post.ts post'))).toBe(false);
  });
  it('nothing is posted without the check that it may go out', () => {
    const go = at('publish', 'May it go out');
    const posts = wf.jobs.publish.steps.map((s, i) => ({ s, i })).filter(({ s }) => /year-recap-post\.ts post|telegram-video-post/.test(s.run ?? ''));
    expect(posts).toHaveLength(2);
    for (const { s, i } of posts) {
      expect(i).toBeGreaterThan(go);
      expect(s.if).toContain("steps.go.outputs.ok == 'true'");
    }
    expect(wf.jobs.publish.concurrency?.group).toBe('main-commits');
    expect(wf.jobs.make.concurrency).toBeUndefined();
  });
});

describe('recap-draft.sh', () => {
  const art = (o: object = {}, run: object = {}) => ({ expired: false, created_at: '2026-12-30T10:00:00Z', workflow_run: { id: 7, head_branch: 'main', repository_id: 1, head_repository_id: 1, ...run }, ...o });
  const runOf = (artifacts: object[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-'));
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\ncat <<'J'\n${JSON.stringify({ artifacts })}\nJ\n`);
    chmodSync(join(dir, 'gh'), 0o755);
    return execFileSync('bash', ['scripts/ci/recap-draft.sh', 'run', 'year', '2026'], { env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r' }, encoding: 'utf8' }).trim();
  };
  it('takes the last draft of this December, of a run on our own main', () => {
    expect(runOf([art(), art({ created_at: '2026-12-30T15:00:00Z' }, { id: 9 })])).toBe('9');
    expect(runOf([])).toBe('');
    expect(runOf([art({ expired: true }), art({ created_at: '2026-12-03T10:00:00Z' }), art({ created_at: '2025-12-30T10:00:00Z' })])).toBe('');
    expect(runOf([art({}, { head_branch: 'claude/x' }), art({}, { head_repository_id: 2 })])).toBe('');
  });
});
