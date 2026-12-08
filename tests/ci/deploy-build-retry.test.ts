/**
 * deploy.yml's "Build Astro site" step retries `npm run build` once when it
 * aborts with exit 134 (glibc heap corruption, B-04) or crashes with 139
 * (SIGSEGV), and only then.
 *
 * The step's own `run:` block is extracted from the workflow and executed with
 * a fake `npm` on PATH that replays a scripted sequence of exit codes, so this
 * tests the shell the runner will actually run, not a copy of it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync, chmodSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function buildStepScript(): string {
  const src = readFileSync('.github/workflows/deploy.yml', 'utf8');
  const step = src.split(/\n\s+- name: /).find((s) => s.startsWith('Build Astro site\n'));
  expect(step, 'deploy.yml has a "Build Astro site" step').toBeDefined();
  const m = step!.match(/\n(\s+)run: \|\n([\s\S]*)$/);
  expect(m, 'the build step uses a block-scalar run:').not.toBeNull();
  const indent = m![1].length + 2;
  const lines: string[] = [];
  for (const line of m![2].split('\n')) {
    if (line.trim() === '') { lines.push(''); continue; }
    if (line.length - line.trimStart().length < indent) break; // next key
    lines.push(line.slice(indent));
  }
  return lines.join('\n');
}

function run(exitCodes: number[]) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-retry-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const counter = join(dir, 'calls');
  writeFileSync(counter, '0');
  // Fake npm: the Nth call exits with exitCodes[N-1] and leaves a dist/ behind.
  writeFileSync(
    join(bin, 'npm'),
    `#!/usr/bin/env bash
n=$(( $(cat "${counter}") + 1 )); echo "$n" > "${counter}"
codes=(${exitCodes.join(' ')})
mkdir -p dist && touch "dist/from-call-$n"
exit "\${codes[$((n-1))]}"
`,
  );
  chmodSync(join(bin, 'npm'), 0o755);
  const summary = join(dir, 'summary.md');
  writeFileSync(summary, '');
  // GitHub's default shell for run: is `bash -e {0}`; -e is what makes the
  // `set +e` in the step necessary.
  const script = join(dir, 'step.sh');
  writeFileSync(script, buildStepScript());
  const res = spawnSync('bash', ['-e', script], {
    cwd: dir,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_STEP_SUMMARY: summary },
    encoding: 'utf8',
  });
  return {
    status: res.status,
    stdout: res.stdout,
    calls: Number(readFileSync(counter, 'utf8').trim()),
    summary: readFileSync(summary, 'utf8'),
    distHas: (f: string) => existsSync(join(dir, 'dist', f)),
  };
}

describe('deploy.yml build retry on exit 134 / 139', () => {
  it('builds once and succeeds without any warning', () => {
    const r = run([0]);
    expect(r.status).toBe(0);
    expect(r.calls).toBe(1);
    expect(r.stdout).not.toContain('::warning');
  });

  it('retries once after exit 134 from a clean dist/, and says so', () => {
    const r = run([134, 0]);
    expect(r.status).toBe(0);
    expect(r.calls).toBe(2);
    expect(r.stdout).toMatch(/::warning title=Build retried after exit 134::/);
    expect(r.stdout).toMatch(/::warning title=Build retry succeeded::/);
    expect(r.summary).toContain('retried once');
    // The first attempt's partial output was removed before the retry.
    expect(r.distHas('from-call-1')).toBe(false);
    expect(r.distHas('from-call-2')).toBe(true);
  });

  it('retries once after exit 139 (SIGSEGV) too, and names the code', () => {
    const r = run([139, 0]);
    expect(r.status).toBe(0);
    expect(r.calls).toBe(2);
    expect(r.stdout).toMatch(/::warning title=Build retried after exit 139::.*SIGSEGV/);
    expect(r.stdout).toMatch(/::warning title=Build retry succeeded::The retry after exit 139/);
    expect(r.summary).toContain('exit 139 and was retried once');
    expect(r.distHas('from-call-1')).toBe(false);
  });

  it('does not retry a second time after 139 then 134', () => {
    const r = run([139, 134, 0]);
    expect(r.status).toBe(134);
    expect(r.calls).toBe(2);
  });

  it('fails with the retry\'s exit code when the retry fails too, and does not retry again', () => {
    const r = run([134, 134, 0]);
    expect(r.status).toBe(134);
    expect(r.calls).toBe(2);
    expect(r.summary).toContain('Retry failed with exit 134');
  });

  it('does not retry any other failure', () => {
    const r = run([1, 0]);
    expect(r.status).toBe(1);
    expect(r.calls).toBe(1);
    expect(r.stdout).not.toContain('::warning');
  });
});
