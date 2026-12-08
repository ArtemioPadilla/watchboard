/**
 * B-03: a seed push dispatches deploy.yml. S-03: dispatch inputs reach shell
 * only through env, and the tracker slug is validated before it is used.
 *
 * GitHub never starts a workflow for a push made with GITHUB_TOKEN, and
 * deploy.yml's push trigger ignores trackers/** besides, so before this the
 * seeded data waited for whichever deploy ran next: paraguay-pena-impeachment
 * was live but empty for 8.5 h because its seed landed two minutes after the
 * only deploy had started.
 *
 * Where it matters, the step's own `run:` block is extracted from the workflow
 * and executed with bash -e (the runner's default) and a fake `gh` on PATH, so
 * this tests the shell the runner will run, not a copy of it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync, chmodSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TRACKER_SLUG_RE } from '../../scripts/lib/triage-plan';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');

/** The text of one job: from `  <job>:` to the next top-level job key. */
function jobText(src: string, job: string): string {
  const start = src.indexOf(`\n  ${job}:\n`);
  expect(start, `job ${job} exists`).toBeGreaterThan(0);
  const rest = src.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9_-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** Steps of a job, each starting with its name. */
function steps(job: string): string[] {
  return job.split(/\n\s+- name: /).slice(1);
}

function step(job: string, name: string): string {
  const s = steps(job).find((x) => x.startsWith(`${name}\n`));
  expect(s, `step "${name}" exists`).toBeDefined();
  return s!;
}

/** The dedented body of a step's block-scalar `run: |`. */
function runBlock(stepText: string): string {
  const m = stepText.match(/\n(\s+)run: \|\n([\s\S]*)$/);
  expect(m, 'step uses a block-scalar run:').not.toBeNull();
  const indent = m![1].length + 2;
  const lines: string[] = [];
  for (const line of m![2].split('\n')) {
    if (line.trim() === '') { lines.push(''); continue; }
    if (line.length - line.trimStart().length < indent) break;
    lines.push(line.slice(indent));
  }
  return lines.join('\n');
}

/** Every `run:` body in a workflow file, block-scalar or single-line. */
function allRunBlocks(src: string): string[] {
  const out: string[] = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) continue;
    if (m[2] !== '|' && m[2] !== '>') { out.push(m[2]); continue; }
    const keyIndent = m[1].length;
    const body: string[] = [];
    for (i++; i < lines.length; i++) {
      const l = lines[i];
      if (l.trim() !== '' && l.length - l.trimStart().length <= keyIndent) { i--; break; }
      body.push(l);
    }
    out.push(body.join('\n'));
  }
  return out;
}

function sh(script: string, env: Record<string, string>, opts: { gh?: string; cwd?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'seed-deploy-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const ghLog = join(dir, 'gh-calls');
  writeFileSync(join(bin, 'gh'), opts.gh ?? `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${ghLog}"\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const file = join(dir, 'step.sh');
  writeFileSync(file, script);
  const res = spawnSync('bash', ['-e', file], {
    cwd: opts.cwd ?? dir,
    env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env },
    encoding: 'utf8',
  });
  return {
    status: res.status,
    stdout: res.stdout,
    gh: existsSync(ghLog) ? readFileSync(ghLog, 'utf8').trim().split('\n') : [],
    output: readFileSync(output, 'utf8'),
  };
}

// Each workflow that pushes seeded data: [file, job, id of its push step].
const SEEDERS = [
  ['seed-tracker.yml', 'seed', 'push'],
  ['init-tracker.yml', 'seed', 'seed_push'],
] as const;

describe('B-03: seeding dispatches deploy.yml', () => {
  it('deploy.yml accepts workflow_dispatch and its build job runs for it', () => {
    const src = wf('deploy.yml');
    const on = src.slice(src.indexOf('\non:\n'), src.indexOf('\npermissions:'));
    expect(on).toMatch(/\n {2}workflow_dispatch:\n/);
    // Only workflow_run is gated on the upstream conclusion.
    expect(jobText(src, 'build')).toMatch(/github\.event_name != 'workflow_run' \|\|/);
  });

  for (const [file, jobName, pushId] of SEEDERS) {
    describe(`${file} (${jobName} job)`, () => {
      const job = () => jobText(wf(file), jobName);

      it('grants actions: write, which `gh workflow run` needs', () => {
        const src = wf(file);
        const perms = src.slice(src.indexOf('\npermissions:\n'), src.indexOf('\njobs:\n'));
        expect(perms).toMatch(/\n {2}actions: write\n/);
      });

      it('the push step records pushed=true only after a successful push', () => {
        const push = step(job(), 'Commit and push');
        expect(push).toMatch(new RegExp(`\\n\\s+id: ${pushId}\\n`));
        const body = runBlock(push).trimEnd().split('\n');
        // Last line, after the `exit 1` of the failure branch.
        expect(body[body.length - 1]).toBe('echo "pushed=true" >> "$GITHUB_OUTPUT"');
        expect(body.slice(0, -1).join('\n')).toMatch(/if \[ "\$pushed" != "true" \]; then[\s\S]*exit 1\n\s*fi$/);
      });

      it('the step right after the push dispatches deploy.yml, gated on that push', () => {
        const all = steps(job());
        const pushIdx = all.findIndex((s) => s.startsWith('Commit and push\n'));
        const deploy = all[pushIdx + 1];
        expect(deploy?.startsWith('Trigger deploy\n')).toBe(true);
        expect(deploy).toContain(`if: steps.${pushId}.outputs.pushed == 'true'`);
        expect(deploy).toContain('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}');
        expect(deploy).not.toMatch(/continue-on-error/);
      });

      it('the dispatch runs `gh workflow run deploy.yml --ref main` and fails loudly if gh does', () => {
        const body = runBlock(step(job(), 'Trigger deploy'));
        const env = { GH_TOKEN: 'x', REPO: 'owner/repo', TRACKER_SLUG: 'paraguay-pena-impeachment' };
        const ok = sh(body, env);
        expect(ok.status).toBe(0);
        expect(ok.gh).toEqual(['workflow run deploy.yml --repo owner/repo --ref main']);
        const failing = sh(body, env, { gh: '#!/usr/bin/env bash\nexit 1\n' });
        expect(failing.status).not.toBe(0);
      });
    });
  }
});

describe('S-03: dispatch inputs reach shell only through env', () => {
  for (const file of ['seed-tracker.yml', 'init-tracker.yml', 'batch-init-trackers.yml']) {
    it(`${file}: no run: block contains a \${{ }} expression`, () => {
      const offenders = allRunBlocks(wf(file))
        .flatMap((b) => b.split('\n'))
        .filter((l) => l.includes('${{'));
      expect(offenders).toEqual([]);
    });
  }

  it('the slug regex in every workflow is TRACKER_SLUG_RE', () => {
    for (const file of ['seed-tracker.yml', 'init-tracker.yml', 'batch-init-trackers.yml']) {
      const found = [...wf(file).matchAll(/SLUG_RE='([^']+)'/g)].map((m) => m[1]);
      expect(found.length, file).toBeGreaterThan(0);
      for (const re of found) expect(re, file).toBe(TRACKER_SLUG_RE.source);
    }
  });

  const HOSTILE = [
    'x"; touch pwned; echo "',
    '$(touch pwned)',
    'ok\n$(touch pwned)', // grep -E accepted this: its first line is valid
    'Paraguay',
    '-leading-hyphen',
    'a'.repeat(61),
    '',
  ];

  describe('seed-tracker.yml "Validate tracker exists"', () => {
    const body = () => runBlock(step(jobText(wf('seed-tracker.yml'), 'seed'), 'Validate tracker exists'));

    function inRepo(slug: string, existing: string[]) {
      const repo = mkdtempSync(join(tmpdir(), 'seed-validate-'));
      for (const s of existing) {
        mkdirSync(join(repo, 'trackers', s), { recursive: true });
        writeFileSync(join(repo, 'trackers', s, 'tracker.json'), '{}');
      }
      return { repo, res: sh(body(), { TRACKER_SLUG: slug }, { cwd: repo }) };
    }

    it('accepts an existing, well-formed slug and outputs it', () => {
      const { res } = inRepo('paraguay-pena-impeachment', ['paraguay-pena-impeachment']);
      expect(res.status).toBe(0);
      expect(res.output).toBe('slug=paraguay-pena-impeachment\n');
    });

    for (const slug of HOSTILE) {
      it(`rejects ${JSON.stringify(slug)} without running it`, () => {
        const { repo, res } = inRepo(slug, ['ok']);
        expect(res.status).not.toBe(0);
        expect(res.output).toBe('');
        expect(existsSync(join(repo, 'pwned'))).toBe(false);
      });
    }
  });

  describe('init-tracker.yml "Verify tracker does not already exist"', () => {
    const body = () => runBlock(step(jobText(wf('init-tracker.yml'), 'init'), 'Verify tracker does not already exist'));

    it('accepts a new, well-formed slug and outputs it', () => {
      const repo = mkdtempSync(join(tmpdir(), 'init-verify-'));
      const res = sh(body(), { TRACKER_SLUG: 'new-tracker-2026' }, { cwd: repo });
      expect(res.status).toBe(0);
      expect(res.output).toBe('slug=new-tracker-2026\n');
    });

    it('rejects a slug that already exists', () => {
      const repo = mkdtempSync(join(tmpdir(), 'init-verify-'));
      mkdirSync(join(repo, 'trackers', 'taken'), { recursive: true });
      const res = sh(body(), { TRACKER_SLUG: 'taken' }, { cwd: repo });
      expect(res.status).not.toBe(0);
    });

    for (const slug of HOSTILE) {
      it(`rejects ${JSON.stringify(slug)} without running it`, () => {
        const repo = mkdtempSync(join(tmpdir(), 'init-verify-'));
        const res = sh(body(), { TRACKER_SLUG: slug }, { cwd: repo });
        expect(res.status).not.toBe(0);
        expect(res.output).toBe('');
        expect(existsSync(join(repo, 'pwned'))).toBe(false);
      });
    }
  });

  it('the summary steps read the validated slug, not the raw input', () => {
    const seed = step(jobText(wf('seed-tracker.yml'), 'seed'), 'Job summary');
    expect(seed).toContain('SLUG: ${{ steps.validate.outputs.slug }}');
    const init = step(jobText(wf('init-tracker.yml'), 'init'), 'Job summary');
    expect(init).toContain('SLUG: ${{ steps.verify.outputs.slug }}');
  });
});
