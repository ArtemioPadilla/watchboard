/**
 * A validation that fails, crashes or does not report must fail the step that
 * runs it, never read as a pass (#391, #384; docs/silent-failure-patterns.md).
 *
 * - seed-tracker.yml (#391): invalid JSON or a Zod failure wrote valid=false,
 *   skipped the commit and the job still went green, leaving the tracker empty
 *   on main. An empty count file made `[ "" -gt 0 ]` error out into the
 *   valid=true branch.
 * - update-data.yml (#384): the post-fix revalidation read a missing count
 *   file as `echo 0`, and the first validation set ERROR_COUNT=0 when the file
 *   was missing, so a validator that crashed (failed import, a throw inside the
 *   loop) produced valid=true and the data went on to the build gate and the
 *   commit. A night whose data was held back still ended green.
 * - init-tracker.yml / batch-init-trackers.yml: the same green-on-invalid
 *   pattern (JSON gates, a `| tail` that hid the build's exit code, a schema
 *   failure printed as WARNING and pushed anyway).
 *
 * Each step's own `run:` block is taken from the workflow YAML and executed
 * with `bash -e` (GitHub's default shell), in a sandbox directory, with `/tmp/`
 * pointed at the sandbox. `npx` / `npm` are faked on PATH where the outcome of
 * the validator is what is being varied; the crash cases also run the real
 * `npx tsx` validator against a sandbox whose schema import cannot resolve.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, chmodSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REAL_TSX_TIMEOUT = 90_000;

type Step = { name?: string; if?: string; run?: string; env?: Record<string, string> };

function steps(workflow: string, job: string): Step[] {
  const wf = parse(readFileSync(join(ROOT, '.github/workflows', workflow), 'utf8'));
  const s = wf?.jobs?.[job]?.steps as Step[] | undefined;
  expect(s, `${workflow} has a job "${job}" with steps`).toBeDefined();
  return s!;
}

function stepRun(workflow: string, job: string, name: string): string {
  const step = steps(workflow, job).find((s) => s.name === name);
  expect(step?.run, `${workflow} job ${job} has a "${name}" step with run:`).toBeTypeOf('string');
  return step!.run!;
}

let box: string;
let bin: string;

beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'validation-gates-'));
  bin = join(box, '.bin');
  mkdirSync(bin);
  // The steps call `bash scripts/ci/zod-count.sh` relative to the checkout.
  symlinkSync(join(ROOT, 'scripts'), join(box, 'scripts'));
});

afterEach(() => {
  rmSync(box, { recursive: true, force: true });
});

function write(rel: string, content: string) {
  const p = join(box, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, content);
}

/**
 * Fake `npx`: stands in for the inline `npx tsx -e "..."` validator.
 * FAKE_ZOD: crash (no count file, exit 1) | pass (0, exit 0) | fail:N (N,
 * exit 1) | empty (empty file, exit 0) | zero-exit1 (0, exit 1).
 */
function fakeNpx() {
  writeFileSync(
    join(bin, 'npx'),
    `#!/usr/bin/env bash
case "$FAKE_ZOD" in
  crash) echo "SyntaxError: The requested module './src/lib/schemas.js' does not provide an export" >&2; exit 1 ;;
  pass) echo 0 > "$FAKE_COUNT_FILE"; exit 0 ;;
  fail:*) echo "\${FAKE_ZOD#fail:}" > "$FAKE_COUNT_FILE"; exit 1 ;;
  empty) : > "$FAKE_COUNT_FILE"; exit 0 ;;
  zero-exit1) echo 0 > "$FAKE_COUNT_FILE"; exit 1 ;;
  *) echo "fake npx: unknown FAKE_ZOD=$FAKE_ZOD" >&2; exit 99 ;;
esac
`,
  );
  chmodSync(join(bin, 'npx'), 0o755);
}

function run(script: string, env: Record<string, string> = {}, opts: { fakePath?: boolean } = {}) {
  const output = join(box, 'github-output');
  writeFileSync(output, '');
  const summary = join(box, 'step-summary');
  writeFileSync(summary, '');
  const file = join(box, 'step.sh');
  writeFileSync(file, script.replaceAll('/tmp/', `${box}/`));
  const res = spawnSync('bash', ['-e', file], {
    cwd: box,
    env: {
      ...process.env,
      PATH: opts.fakePath === false ? process.env.PATH : `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      ...env,
    },
    encoding: 'utf8',
    timeout: REAL_TSX_TIMEOUT - 5_000,
  });
  const outputs: Record<string, string> = {};
  for (const line of readFileSync(output, 'utf8').split('\n')) {
    const m = line.match(/^([a-z_]+)=(.*)$/);
    if (m) outputs[m[1]] = m[2];
  }
  return { status: res.status, outputs, log: `${res.stdout}${res.stderr}` };
}

/** A sandbox that runs the real inline validator: node_modules, optionally src. */
function realValidatorSandbox({ withSrc }: { withSrc: boolean }) {
  symlinkSync(join(ROOT, 'node_modules'), join(box, 'node_modules'));
  // `"type": "module"` decides how tsx evaluates `-e`, as in the checkout.
  for (const f of ['package.json', 'tsconfig.json']) symlinkSync(join(ROOT, f), join(box, f));
  if (withSrc) symlinkSync(join(ROOT, 'src'), join(box, 'src'));
  write('trackers/demo/data/kpis.json', '[]\n');
  write('trackers/demo/data/events/2026-12-01.json', '[]\n');
}

describe('scripts/ci/zod-count.sh', () => {
  const count = (content: string | null, exit: string) => {
    const f = join(box, 'count.txt');
    if (content !== null) writeFileSync(f, content);
    const r = spawnSync('bash', [join(ROOT, 'scripts/ci/zod-count.sh'), f, exit], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    return { value: r.stdout.trim(), stderr: r.stderr };
  };

  it('passes the count through when the validator reported one consistently', () => {
    expect(count('0\n', '0').value).toBe('0');
    expect(count('3\n', '1').value).toBe('3');
    expect(count('08', '1').value).toBe('8');
  });

  it('reads a missing, empty or non-numeric count as one failure, with an ::error::', () => {
    for (const [content, exit] of [[null, '1'], [null, '0'], ['', '0'], ['  \n', '0'], ['NaN', '0']] as const) {
      const r = count(content, exit);
      expect(r.value, `content=${JSON.stringify(content)} exit=${exit}`).toBe('1');
      expect(r.stderr).toContain('::error::');
    }
  });

  it('reads a zero count with a non-zero exit (crash after reporting) as a failure', () => {
    expect(count('0', '1').value).toBe('1');
    expect(count('0', 'x').value).toBe('1');
  });
});

describe('update-data.yml first Zod validation', () => {
  const script = () => stepRun('update-data.yml', 'finalize', 'Validate Zod schemas');
  const env = () => ({ FAKE_COUNT_FILE: join(box, 'zod-error-count.txt') });

  beforeEach(fakeNpx);

  it('a validator that crashes before writing its count is valid=false, and the fix agent is told why', () => {
    const r = run(script(), { ...env(), FAKE_ZOD: 'crash' });
    expect(r.status).toBe(0);
    expect(r.outputs.valid).toBe('false');
    expect(r.log).toContain('::error::');
    const errors = JSON.parse(readFileSync(join(box, 'zod-errors.json'), 'utf8'));
    expect(errors[0].message).toMatch(/crash/);
  });

  it('a count file left by an earlier run does not speak for a crashed one', () => {
    writeFileSync(join(box, 'zod-error-count.txt'), '0');
    expect(run(script(), { ...env(), FAKE_ZOD: 'crash' }).outputs.valid).toBe('false');
  });

  it('an empty count file is valid=false', () => {
    expect(run(script(), { ...env(), FAKE_ZOD: 'empty' }).outputs.valid).toBe('false');
  });

  it('reported failures stay valid=false with their count; a clean pass stays valid=true', () => {
    writeFileSync(join(box, 'zod-errors.json'), '[]');
    const failing = run(script(), { ...env(), FAKE_ZOD: 'fail:2' });
    expect(failing.outputs).toMatchObject({ valid: 'false', error_count: '2' });
    const passing = run(script(), { ...env(), FAKE_ZOD: 'pass' });
    expect(passing.status).toBe(0);
    expect(passing.outputs).toMatchObject({ valid: 'true', error_count: '0' });
  });

  it('the real validator, throwing on an unparsable event file inside its loop, is valid=false', () => {
    realValidatorSandbox({ withSrc: true });
    write('trackers/demo/data/events/2026-12-02.json', '[{');
    const r = run(script(), {}, { fakePath: false });
    expect(r.status).toBe(0);
    expect(existsSync(join(box, 'zod-error-count.txt'))).toBe(false); // it really crashed
    expect(r.outputs.valid).toBe('false');
  }, REAL_TSX_TIMEOUT);

  it('the real validator on clean data is valid=true (control: the sandbox does run it)', () => {
    realValidatorSandbox({ withSrc: true });
    const r = run(script(), {}, { fakePath: false });
    expect(r.log).toContain('All files pass Zod schema validation');
    expect(r.outputs).toMatchObject({ valid: 'true', error_count: '0' });
  }, REAL_TSX_TIMEOUT);
});

describe('update-data.yml post-fix Zod revalidation (#384)', () => {
  const script = () => stepRun('update-data.yml', 'finalize', 'Re-validate after fix');
  const env = () => ({ FAKE_COUNT_FILE: join(box, 'zod-error-count-after-fix.txt') });
  const gitInit = () => spawnSync('git', ['init', '-q'], { cwd: box });

  beforeEach(() => {
    fakeNpx();
    gitInit();
    write('trackers/demo/data/kpis.json', '[]\n');
  });

  it('a validator that crashes before writing its count is valid=false', () => {
    const r = run(script(), { ...env(), FAKE_ZOD: 'crash' });
    expect(r.status).toBe(0);
    expect(r.outputs.valid).toBe('false');
    expect(r.outputs.error_count).toBe('1');
  });

  it('a stale count of 0 from an earlier run does not turn a crash into a pass', () => {
    writeFileSync(join(box, 'zod-error-count-after-fix.txt'), '0');
    expect(run(script(), { ...env(), FAKE_ZOD: 'crash' }).outputs.valid).toBe('false');
  });

  it('a zero count with a failing exit is valid=false', () => {
    expect(run(script(), { ...env(), FAKE_ZOD: 'zero-exit1' }).outputs.valid).toBe('false');
  });

  it('a clean pass is valid=true; reported failures are valid=false', () => {
    expect(run(script(), { ...env(), FAKE_ZOD: 'pass' }).outputs.valid).toBe('true');
    expect(run(script(), { ...env(), FAKE_ZOD: 'fail:4' }).outputs).toMatchObject({ valid: 'false', error_count: '4' });
  });

  it('the real validator with a schema import that cannot resolve is valid=false', () => {
    realValidatorSandbox({ withSrc: false });
    const r = run(script(), {}, { fakePath: false });
    expect(r.status).toBe(0);
    expect(existsSync(join(box, 'zod-error-count-after-fix.txt'))).toBe(false); // it really crashed
    expect(r.outputs.valid).toBe('false');
  }, REAL_TSX_TIMEOUT);
});

describe('update-data.yml: one broken file does not hold back the night (#761)', () => {
  const all = () => steps('update-data.yml', 'finalize');
  const at = (name: string) => {
    const i = all().findIndex((s) => s.name === name);
    expect(i, `finalize has a "${name}" step`).toBeGreaterThanOrEqual(0);
    return i;
  };

  it('checks the JSON right after the artifacts are merged, before anything reads them, on every run', () => {
    expect(at('Validate JSON syntax')).toBe(at('Apply tracker changes') + 1);
    const gate = all()[at('Validate JSON syntax')];
    expect(gate.if).toBeUndefined();
    expect(gate.run).toContain('hold-broken-trackers.ts json');
  });

  it('holds back what still fails Zod after the fix agent, and the build gate takes the rest', () => {
    const hold = all()[at('Hold back the trackers that still fail')];
    expect(at('Hold back the trackers that still fail')).toBeGreaterThan(at('Re-validate after fix'));
    expect(hold.run).toContain('hold-broken-trackers.ts schema');
    // Also when the fix agent never ran (no quota): its re-validation is skipped, not "false".
    expect(hold.if).toContain("steps.revalidate.outputs.valid != 'true'");
    expect(all()[at('Build gate (catch runtime errors Zod misses)')].if).toContain("steps.hold_schema.outputs.valid == 'true'");
  });

  it('tells the ops chat which trackers and why, and keeps their data', () => {
    const alert = all()[at('Alert about held trackers')];
    expect(alert.env?.CAUSE_JSON).toBe('${{ steps.json_check.outputs.cause }}');
    expect(alert.run).toContain('ops-alert.sh');
    at('Keep what was held back');
  });

  it('a night that commits nothing names its cause first, for the watchdog and the alert', () => {
    const script = all()[at("Fail when the night's data was held back")].run!;
    const r = run(script, { PUSH_OUTCOME: 'skipped', CAUSE: 'trackers/x/data/meta.json:6 (invalid JSON)' });
    expect(r.status).toBe(1);
    expect(r.outputs.cause).toBe('trackers/x/data/meta.json:6 (invalid JSON)');
    expect(r.log.split('\n').find((l) => l.startsWith('::error::'))).toContain('trackers/x/data/meta.json:6');
    const build = run(script, { PUSH_OUTCOME: 'skipped', CAUSE: '', BUILD_OK: 'false' });
    expect(build.outputs.cause).toContain('build gate');
  });
});

describe('update-data.yml finalize ends red when the data commit did not happen', () => {
  const finalize = () => steps('update-data.yml', 'finalize');
  const gate = () => finalize().find((s) => s.name === "Fail when the night's data was held back");

  it('is the last step of finalize, runs always() and only when there were changes', () => {
    const all = finalize();
    expect(all[all.length - 1]?.name).toBe("Fail when the night's data was held back");
    expect(gate()!.if).toMatch(/always\(\)/);
    expect(gate()!.if).toContain("steps.changes.outputs.changed == 'true'");
    expect(gate()!.env?.PUSH_OUTCOME).toBe('${{ steps.push_data.outcome }}');
  });

  it('fails unless the data push succeeded', () => {
    const script = gate()!.run!;
    expect(run(script, { PUSH_OUTCOME: 'success' }).status).toBe(0);
    for (const outcome of ['skipped', 'failure', '']) {
      const r = run(script, { PUSH_OUTCOME: outcome, SCHEMA_VALID: 'false', REVALIDATE_VALID: 'false' });
      expect(r.status, `push outcome "${outcome}"`).toBe(1);
      expect(r.log).toContain('::error::');
    }
  });
});

describe('seed-tracker.yml (#391)', () => {
  it('invalid seeded JSON fails the job instead of skipping the commit green', () => {
    write('trackers/demo/data/kpis.json', '[1,');
    const r = run(stepRun('seed-tracker.yml', 'seed', 'Validate JSON syntax'), { TRACKER_SLUG: 'demo' });
    expect(r.status).toBe(1);
    expect(r.outputs.valid).toBe('false');
    expect(r.log).toContain('::error::');
  });

  it('valid seeded JSON passes', () => {
    write('trackers/demo/data/kpis.json', '[]');
    const r = run(stepRun('seed-tracker.yml', 'seed', 'Validate JSON syntax'), { TRACKER_SLUG: 'demo' });
    expect(r.status).toBe(0);
    expect(r.outputs.valid).toBe('true');
  });

  describe('Zod step', () => {
    const script = () => stepRun('seed-tracker.yml', 'seed', 'Validate Zod schemas');
    const env = () => ({ FAKE_COUNT_FILE: join(box, 'zod-failure-count.txt') });
    beforeEach(fakeNpx);

    it('reported failures fail the job', () => {
      const r = run(script(), { ...env(), FAKE_ZOD: 'fail:1' });
      expect(r.status).toBe(1);
      expect(r.outputs.valid).toBe('false');
    });

    it('an empty count file fails (it used to fall through to valid=true)', () => {
      const r = run(script(), { ...env(), FAKE_ZOD: 'empty' });
      expect(r.status).toBe(1);
      expect(r.outputs.valid).toBe('false');
    });

    it('a crash, even over a stale count of 0, fails', () => {
      writeFileSync(join(box, 'zod-failure-count.txt'), '0');
      const r = run(script(), { ...env(), FAKE_ZOD: 'crash' });
      expect(r.status).toBe(1);
      expect(r.outputs.valid).toBe('false');
    });

    it('a clean pass is valid=true', () => {
      const r = run(script(), { ...env(), FAKE_ZOD: 'pass' });
      expect(r.status).toBe(0);
      expect(r.outputs.valid).toBe('true');
    });

    it('the real validator with a schema import that cannot resolve fails', () => {
      realValidatorSandbox({ withSrc: false });
      const r = run(script(), {}, { fakePath: false });
      expect(r.status).toBe(1);
      expect(r.outputs.valid).toBe('false');
    }, REAL_TSX_TIMEOUT);
  });

  it('the commit stays gated on both validity outputs', () => {
    const commit = steps('seed-tracker.yml', 'seed').find((s) => s.name === 'Commit and push');
    expect(commit!.if).toContain("steps.json_check.outputs.valid == 'true'");
    expect(commit!.if).toContain("steps.validate_schemas.outputs.valid == 'true'");
  });
});

describe('init-tracker.yml', () => {
  it('invalid JSON from the init agent fails the init job', () => {
    write('trackers/demo/tracker.json', '{');
    const r = run(stepRun('init-tracker.yml', 'init', 'Validate JSON syntax'), { TRACKER_SLUG: 'demo' });
    expect(r.status).toBe(1);
    expect(r.outputs.valid).toBe('false');
  });

  it('invalid seeded JSON fails the seed job', () => {
    write('trackers/demo/data/kpis.json', '{');
    const r = run(stepRun('init-tracker.yml', 'seed', 'Validate JSON syntax'), { TRACKER_SLUG: 'demo' });
    expect(r.status).toBe(1);
    expect(r.outputs.valid).toBe('false');
  });

  it('a failed build is not hidden by `| tail` and never sets build=true', () => {
    writeFileSync(join(bin, 'npm'), '#!/usr/bin/env bash\necho "build exploded"\nexit 1\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const r = run(stepRun('init-tracker.yml', 'init', 'Build test'));
    expect(r.status).not.toBe(0);
    expect(r.outputs.build).toBeUndefined();
  });

  it('a passing build sets build=true', () => {
    writeFileSync(join(bin, 'npm'), '#!/usr/bin/env bash\necho ok\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const r = run(stepRun('init-tracker.yml', 'init', 'Build test'));
    expect(r.status).toBe(0);
    expect(r.outputs.build).toBe('true');
  });
});

describe('batch-init-trackers.yml', () => {
  const script = () => stepRun('batch-init-trackers.yml', 'init-all', 'Validate all tracker configs');

  beforeEach(() => {
    write('trackers/good/tracker.json', '{}');
    write('trackers/bad/tracker.json', '{}');
  });

  it('an invalid tracker config fails the step, so "Push all commits" does not run', () => {
    // Fake tsx: the validator for "bad" exits 1, every other passes.
    writeFileSync(join(bin, 'npx'), '#!/usr/bin/env bash\ncase "$*" in *trackers/bad/*) exit 1 ;; esac\nexit 0\n');
    chmodSync(join(bin, 'npx'), 0o755);
    const r = run(script());
    expect(r.status).toBe(1);
    expect(r.log).toContain('bad/tracker.json failed');
  });

  it('passes when every config validates', () => {
    writeFileSync(join(bin, 'npx'), '#!/usr/bin/env bash\nexit 0\n');
    chmodSync(join(bin, 'npx'), 0o755);
    expect(run(script()).status).toBe(0);
  });
});
