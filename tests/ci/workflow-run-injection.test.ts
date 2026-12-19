// S-03 regression guards: untrusted values never reach a `run:` script as a
// `${{ }}` expression.
//
// GitHub expands `${{ }}` inside `run:` by pasting the value into the script
// text before bash parses it, so a dispatch input such as `a";id;"` becomes
// code. The safe shape is `env: { X: ${{ inputs.x }} }` plus `"$X"` in the
// script, and a validation of the value before it is used as a path or slug.
// zizmor (lint-workflows.yml) reports the same class as `template-injection`;
// this test keeps the rule enforced on every PR without a network install.
import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WF_DIR = join(ROOT, '.github/workflows');

/** `run:` bodies of a workflow, block scalars included (same shapes as workflow-prompts.test.ts). */
export function runBodies(yaml: string): { line: number; value: string }[] {
  const lines = yaml.split('\n');
  const out: { line: number; value: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:-\s+)?run:(?:\s+(.*))?$/);
    if (!m) continue;
    const indent = m[1].length;
    const body: string[] = [];
    const inline = (m[2] ?? '').trim();
    if (inline && !/^[|>][-+]?\d*(\s+#.*)?$/.test(inline)) body.push(inline);
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === '') { body.push(''); continue; }
      if (l.length - l.trimStart().length <= indent) break;
      body.push(l);
    }
    out.push({ line: i + 1, value: body.join('\n') });
    i = j - 1;
  }
  return out;
}

/** Contexts a person outside the workflow (or a dispatch form) controls. */
const UNTRUSTED =
  /\b(?:github\.event\.inputs\.[\w-]+|inputs\.[\w-]+|github\.event\.(?:issue|pull_request|comment|review|review_comment|discussion|discussion_comment|head_commit|commits|pages|workflow_run)\b[\w.-]*|github\.head_ref)\b/g;

/**
 * Untrusted references in an expression that are used as a value. A pure
 * comparison (`inputs.x == 'true' && '--flag' || ''`) only ever yields one of
 * the literals written in the workflow, so it is not an injection.
 */
export function untrustedRefs(expr: string): string[] {
  const withoutComparisons = expr.replace(
    new RegExp(`(?:${UNTRUSTED.source})\\s*[!=]=\\s*'[^']*'`, 'g'),
    '',
  );
  return [...withoutComparisons.matchAll(UNTRUSTED)].map(m => m[0]);
}

describe('untrustedRefs', () => {
  it('flags values and ignores comparisons', () => {
    expect(untrustedRefs(" inputs.spec ")).toEqual(['inputs.spec']);
    expect(untrustedRefs(" github.event.inputs.tracker_slug || 'all' ")).toEqual(['github.event.inputs.tracker_slug']);
    expect(untrustedRefs(" github.event.issue.title ")).toEqual(['github.event.issue.title']);
    expect(untrustedRefs(" github.event.inputs.dry_run == 'true' && '--dry-run' || '' ")).toEqual([]);
    expect(untrustedRefs(' steps.resolve.outputs.locale ')).toEqual([]);
    expect(untrustedRefs(' secrets.X_API_KEY ')).toEqual([]);
  });
});

const workflows = readdirSync(WF_DIR)
  .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))
  .map(f => ({ name: f, src: readFileSync(join(WF_DIR, f), 'utf8') }));

describe('run: scripts in .github/workflows', () => {
  it('finds the scripts (an extractor that finds nothing would pass everything)', () => {
    const total = workflows.reduce((n, w) => n + runBodies(w.src).length, 0);
    expect(total).toBeGreaterThan(200);
  });

  it('never interpolate dispatch inputs or event payload fields', () => {
    const offenders: string[] = [];
    for (const w of workflows) {
      for (const r of runBodies(w.src)) {
        for (const m of r.value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
          const refs = untrustedRefs(m[1]);
          if (refs.length) offenders.push(`${w.name}:${r.line} ${refs.join(', ')}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('pass matrix.slug through env in the nightly (it comes from the dispatch input)', () => {
    const src = workflows.find(w => w.name === 'update-data.yml')!.src;
    const offenders = runBodies(src).filter(r => /\$\{\{\s*matrix\.slug/.test(r.value));
    expect(offenders.map(r => `update-data.yml:${r.line}`)).toEqual([]);
  });
});

// ── Behaviour: the validation each dispatch-driven step now does ──────────

/** The `run:` body and `env:` names of the step called `name`. */
function step(file: string, name: string): { script: string; env: Record<string, string> } {
  const src = readFileSync(join(WF_DIR, file), 'utf8');
  const start = src.indexOf(`- name: ${name}\n`);
  expect(start, `${file}: step "${name}"`).toBeGreaterThan(-1);
  const indent = src.lastIndexOf('\n', start);
  const prefix = src.slice(indent + 1, start);
  const rest = src.slice(start + 1);
  const end = rest.search(new RegExp(`\\n${prefix}- `));
  const block = end === -1 ? rest : rest.slice(0, end);
  const [run] = runBodies(block);
  const lines = run.value.split('\n');
  const pad = Math.min(...lines.filter(l => l.trim()).map(l => l.length - l.trimStart().length));
  const env: Record<string, string> = {};
  const envBlock = block.match(/\n(\s+)env:\n((?:\1\s+.*\n)+)/);
  for (const l of envBlock?.[2].split('\n') ?? []) {
    const m = l.match(/^\s+([A-Z_][A-Z0-9_]*):\s*(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return { script: lines.map(l => l.slice(pad)).join('\n'), env };
}

/** Runs a step's script in bash -e at the repo root with `npx` stubbed to echo its args. */
// runStep spawns bash (and the step may list trackers): 5.8 s was seen on a
// loaded CI runner against vitest's default 5 s.
vi.setConfig({ testTimeout: 30_000 });

function runStep(script: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'wf-step-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npx'), '#!/bin/sh\necho "NPX $*"\n');
  chmodSync(join(bin, 'npx'), 0o755);
  const out = join(dir, 'gh-output');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-e', '-c', script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out, HOME: dir, ...env },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, output: readFileSync(out, 'utf8') };
}

const HOSTILE = ['a";id;"', '$(id)', '`id`', 'iran-conflict; id', '../../etc', 'a\nb'];

describe('e2e-diagnostic.yml spec input', () => {
  const s = step('e2e-diagnostic.yml', 'Run one spec, no retries, full reporter');

  it('reads the spec from env', () => {
    expect(s.env.SPEC).toBe('${{ inputs.spec }}');
    expect(s.script).not.toContain('${{');
  });

  it('runs an existing spec', () => {
    const spec = `e2e/${readdirSync(join(ROOT, 'e2e')).find(f => f.endsWith('.spec.ts'))}`;
    const r = runStep(s.script, { SPEC: spec });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`NPX playwright test ${spec} --retries=0`);
  });

  it.each([...HOSTILE, 'e2e/x.spec.ts"; id; "', 'e2e/../e2e/a.spec.ts', 'e2e/missing.spec.ts'])('rejects %j', spec => {
    const r = runStep(s.script, { SPEC: spec });
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain('NPX');
    expect(r.stdout + r.stderr).not.toMatch(/uid=\d+/);
  });
});

describe('x-api-check.yml mode input', () => {
  const s = step('x-api-check.yml', 'Run check');

  it.each(['verify', 'post-test'])('accepts %s', mode => {
    const r = runStep(s.script, { X_MODE: mode });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`NPX tsx scripts/x-check.ts ${mode}`);
  });

  it.each(HOSTILE)('rejects %j', mode => {
    const r = runStep(s.script, { X_MODE: mode });
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain('NPX');
  });
});

describe('translate-data.yml resolve step', () => {
  const s = step('translate-data.yml', 'Resolve target trackers');

  it('translates one existing tracker', () => {
    const r = runStep(s.script, { REQ_SLUG: 'iran-conflict', REQ_LOCALE: 'fr', EVENT_NAME: 'workflow_dispatch' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.output).toBe('optional=false\nmode=full\nslugs=iran-conflict\nlocale=fr\n');
  });

  it('maps the cron to its locale when no input is given', () => {
    const r = runStep(s.script, { REQ_SLUG: 'iran-conflict', REQ_LOCALE: '', SCHEDULE: '0 22 * * 4' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.output).toContain('locale=pt\n');
    expect(r.output).toContain('optional=false\n');
  });

  // Decision TR: the Wednesday cron is an extra Spanish run that must pass the quota gate.
  it('marks the Wednesday cron as an optional Spanish run', () => {
    const r = runStep(s.script, { REQ_SLUG: 'iran-conflict', REQ_LOCALE: '', SCHEDULE: '0 22 * * 3' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.output).toBe('optional=true\nmode=extra\nslugs=iran-conflict\nlocale=es\n');
    const sunday = runStep(s.script, { REQ_SLUG: 'iran-conflict', REQ_LOCALE: '', SCHEDULE: '0 22 * * 0' });
    expect(sunday.output).toBe('optional=false\nmode=full\nslugs=iran-conflict\nlocale=es\n');
  });

  // Wave 2: Monday, Friday and Saturday run a small Spanish batch behind the same gate.
  it('marks the Mon/Fri/Sat cron as a small optional Spanish run', () => {
    const r = runStep(s.script, { REQ_SLUG: 'iran-conflict', REQ_LOCALE: '', SCHEDULE: '0 22 * * 1,5,6' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.output).toBe('optional=true\nmode=small\nslugs=iran-conflict\nlocale=es\n');
  });

  // The Worker scheduler dispatches with scheduler_slot; the form's locale
  // default (es) and any slug must not override what the cron decides.
  it('a Worker dispatch follows its slot, not the dispatch inputs', () => {
    const r = runStep(s.script, { REQ_SLUG: 'all', REQ_LOCALE: 'es', SCHEDULER_SLOT: '0 22 * * 2', EVENT_NAME: 'workflow_dispatch' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.output).toMatch(/^optional=false\nmode=full\nslugs=.+\nlocale=fr\n$/);
    const bad = runStep(s.script, { REQ_SLUG: 'all', REQ_LOCALE: '', SCHEDULER_SLOT: '1 2 * * *', EVENT_NAME: 'workflow_dispatch' });
    expect(bad.status).toBe(1);
  });

  it.each(HOSTILE)('rejects tracker_slug %j', slug => {
    const r = runStep(s.script, { REQ_SLUG: slug, REQ_LOCALE: 'es' });
    expect(r.status).toBe(1);
    expect(r.output).toBe('');
  });

  it.each(['es"; id; "', '$(id)', 'spanish'])('rejects locale %j', locale => {
    const r = runStep(s.script, { REQ_SLUG: 'iran-conflict', REQ_LOCALE: locale });
    expect(r.status).toBe(1);
    expect(r.output).toBe('');
  });
});

describe('update-data.yml manual tracker_slug', () => {
  const s = step('update-data.yml', 'Resolve eligible trackers');

  it('accepts a comma-separated list of existing trackers', () => {
    const r = runStep(s.script, { MANUAL_SLUG: 'iran-conflict,gaza-war' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.output).toContain('slugs=iran-conflict gaza-war\n');
    expect(r.output).toContain('slugs_json=["iran-conflict","gaza-war"]\n');
  });

  it.each([...HOSTILE, 'iran-conflict,a";id;"', 'no-such-tracker', 't*'])('rejects %j', slug => {
    const r = runStep(s.script, { MANUAL_SLUG: slug });
    expect(r.status).not.toBe(0);
    expect(r.output).toBe('');
    expect(r.stdout + r.stderr).not.toMatch(/uid=\d+/);
  });
});

describe('kpi-refresh.yml manual tracker_slug', () => {
  const s = step('kpi-refresh.yml', 'Pick the trackers with the stalest KPIs');

  it('reads the input and the tracker count from env', () => {
    expect(s.env.MANUAL_SLUG).toBe('${{ github.event.inputs.tracker_slug }}');
    expect(s.env.KPI_REFRESH_TRACKERS).toBe('${{ vars.KPI_REFRESH_TRACKERS }}');
    expect(s.script).not.toContain('${{');
  });

  it('passes a blank input as no --slug, and any other value as one quoted argument', () => {
    const blank = runStep(s.script, { MANUAL_SLUG: '', RUNNER_TEMP: '/tmp/x' });
    expect(blank.status, blank.stderr).toBe(0);
    expect(blank.stdout).toBe('NPX tsx scripts/kpi-refresh-pick.ts pick --out /tmp/x/kpi-refresh/plan.json --contradictions /tmp/x/kpi-contradictions.json\n');
    for (const slug of HOSTILE.filter((h) => !h.includes('\n'))) {
      const r = runStep(s.script, { MANUAL_SLUG: slug, RUNNER_TEMP: '/tmp/x' });
      expect(r.stdout).toBe(`NPX tsx scripts/kpi-refresh-pick.ts pick --out /tmp/x/kpi-refresh/plan.json --contradictions /tmp/x/kpi-contradictions.json --slug ${slug}\n`);
      expect(r.stdout + r.stderr).not.toMatch(/uid=\d+/);
    }
  });

  // The script, not the shell, validates the slug: run the real one.
  it.each(['a";id;"', '../../etc', 'no-such-tracker'])('the picker rejects %j', (slug) => {
    const dir = mkdtempSync(join(tmpdir(), 'kpi-pick-'));
    const r = spawnSync('npx', ['tsx', 'scripts/kpi-refresh-pick.ts', 'pick', '--out', join(dir, 'plan.json'), '--slug', slug], {
      cwd: ROOT, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: join(dir, 'out') },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/tracker_slug must be an existing tracker slug/);
  });
});
