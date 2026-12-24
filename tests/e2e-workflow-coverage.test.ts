// tests/e2e-workflow-coverage.test.ts
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parse } from 'yaml';

// A Playwright spec no workflow runs is a green check that proves nothing
// (docs/silent-failure-patterns.md: "225 tests no workflow ran").
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const E2E_DIR = join(ROOT, 'e2e');
const WORKFLOW = join(ROOT, '.github/workflows/e2e.yml');

/** Specs deliberately not run in CI, with the reason. Keep this short. */
// Empty, and worth keeping that way: a spec parked here is a spec nobody runs.
// command-center.spec.ts sat in it from before the E1 work until 2026-10-19,
// when the rewrite it was waiting for turned out to be a rename
// (`.cc-tracker-row` → `.cc-feed-row`) plus two assertions pinned to things
// the site no longer does.
const EXCLUDED: Record<string, string> = {};

interface Job { strategy?: { matrix?: { include?: { specs?: string }[] } }; steps?: { run?: string; env?: Record<string, string> }[] }

const named = (text: string) => [...text.matchAll(/e2e\/([\w.-]+\.spec\.ts)/g)].map((m) => m[1]);

/**
 * Spec files on a command line that invokes `npx playwright test`, and those of
 * a job's matrix when that command takes them (`SPECS: ${{ matrix.specs }}` and
 * `"${specs[@]}"`). A spec mentioned only in a comment does not count as run.
 */
export function specsRunBy(workflowYaml: string): Set<string> {
  const run = new Set<string>();
  for (const job of Object.values((parse(workflowYaml) as { jobs?: Record<string, Job> })?.jobs ?? {})) {
    for (const step of job.steps ?? []) {
      for (const raw of (step.run ?? '').split('\n')) {
        const line = raw.trim();
        if (line.startsWith('#') || !line.includes('npx playwright test')) continue;
        for (const spec of named(line.split(' #')[0])) run.add(spec); // without a trailing comment
        if (line.includes('"${specs[@]}"') && step.env?.SPECS === '${{ matrix.specs }}') {
          for (const half of job.strategy?.matrix?.include ?? []) for (const spec of named(half.specs ?? '')) run.add(spec);
        }
      }
    }
  }
  return run;
}

describe('specsRunBy', () => {
  it('ignores comments and lines that do not run playwright', () => {
    const yaml = [
      'jobs:',
      '  one:',
      '    steps:',
      '      # run: npx playwright test e2e/commented.spec.ts',
      '      - run: npx playwright test e2e/a.spec.ts e2e/b.spec.ts --reporter=list  # e2e/trailing.spec.ts',
      '      - run: echo e2e/echoed.spec.ts',
    ].join('\n');
    expect([...specsRunBy(yaml)].sort()).toEqual(['a.spec.ts', 'b.spec.ts']);
  });

  it('reads the halves of a matrix only when the command runs them', () => {
    const yaml = (command: string) => [
      'jobs:',
      '  one:',
      '    strategy: { matrix: { include: [{ specs: "e2e/a.spec.ts e2e/b.spec.ts" }, { specs: "e2e/c.spec.ts" }] } }',
      '    steps:',
      '      - env: { SPECS: "${{ matrix.specs }}" }',
      `        run: ${command}`,
    ].join('\n');
    expect([...specsRunBy(yaml('npx playwright test "${specs[@]}" --reporter=list'))].sort()).toEqual(['a.spec.ts', 'b.spec.ts', 'c.spec.ts']);
    expect([...specsRunBy(yaml('echo "${specs[@]}"'))]).toEqual([]);
  });
});

describe('e2e workflow coverage', () => {
  const specs = readdirSync(E2E_DIR).filter(f => f.endsWith('.spec.ts')).sort();
  const workflow = readFileSync(WORKFLOW, 'utf8');
  const run = specsRunBy(workflow);

  it('finds the spec directory and the workflow', () => {
    expect(specs.length).toBeGreaterThan(5);
    expect(run.size).toBeGreaterThan(5);
  });

  it('has no disabled step (`if: false` would make every spec a silent green)', () => {
    expect(workflow).not.toMatch(/^\s*if:\s*(false|\$\{\{\s*false\s*\}\})\s*$/m);
  });

  it('runs every spec that is not explicitly excluded', () => {
    const missing = specs.filter(f => !EXCLUDED[f] && !run.has(f));
    expect(missing, `add these to .github/workflows/e2e.yml or to EXCLUDED with a reason`).toEqual([]);
  });

  it('runs each spec in one half only', () => {
    const halves = (parse(workflow) as { jobs: Record<string, Job> }).jobs.playwright.strategy!.matrix!.include!.map((h) => named(h.specs ?? ''));
    expect(halves.every((h) => h.length > 5)).toBe(true);
    const all = halves.flat();
    expect(all.filter((spec, i) => all.indexOf(spec) !== i)).toEqual([]);
  });

  it('has no stale exclusions', () => {
    for (const f of Object.keys(EXCLUDED)) {
      expect(existsSync(join(E2E_DIR, f)), `${f} is excluded but no longer exists`).toBe(true);
      expect(run.has(f), `${f} is excluded but the workflow runs it`).toBe(false);
    }
  });
});
