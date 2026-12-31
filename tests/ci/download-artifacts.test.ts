import { describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const WORKFLOWS = '.github/workflows';

/** Runs the script with a `gh` of our own on the PATH. */
function run(gh: string) {
  const dir = mkdtempSync(join(tmpdir(), 'artifacts-'));
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env bash\n${gh}\n`);
  writeFileSync(join(dir, 'sleep'), '#!/usr/bin/env bash\n');
  for (const f of ['gh', 'sleep']) chmodSync(join(dir, f), 0o755);
  const out = join(dir, 'out');
  const r = spawnSync('bash', [resolve('scripts/ci/download-artifacts.sh'), 'tracker-*', out], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_RUN_ID: '1', GITHUB_REPOSITORY: 'a/b', CALLS: join(dir, 'calls') } });
  return { r, out };
}

describe('download-artifacts.sh', () => {
  it('leaves each artifact in the folder of its name, one alone too', () => {
    const { r, out } = run('mkdir -p "${@: -1}/tracker-mozambique-insurgency"; echo "{}" > "${@: -1}/tracker-mozambique-insurgency/kpis.json"');
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(existsSync(join(out, 'tracker-mozambique-insurgency/kpis.json'))).toBe(true);
  });
  it('none that matches is a warning; a download that keeps failing is an error', () => {
    expect(run('echo "no artifact matches any of the names or patterns provided" >&2; exit 1').r).toMatchObject({ status: 0, stdout: expect.stringContaining('::warning::') });
    expect(run('echo "HTTP 503" >&2; exit 1').r).toMatchObject({ status: 1, stdout: expect.stringContaining('::error::') });
  });
  it('a failed try is made again', () => {
    const { r } = run('echo x >> "$CALLS"; [ "$(wc -l < "$CALLS")" -ge 2 ] || { echo "HTTP 502" >&2; exit 1; }; mkdir -p "${@: -1}/tracker-a"');
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });
});

it('no workflow finds artifacts by pattern with the action, unless it merges them: with one match it makes no folder', () => {
  for (const f of readdirSync(WORKFLOWS)) {
    const text = readFileSync(join(WORKFLOWS, f), 'utf8');
    for (const [step] of text.matchAll(/uses: actions\/download-artifact@[\s\S]*?(?=\n {6}- |\n {2}\S|$)/g)) {
      if (/^\s*pattern:/m.test(step)) expect(step, f).toMatch(/merge-multiple: true/);
    }
  }
});
