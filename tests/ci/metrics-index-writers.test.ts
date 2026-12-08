/**
 * H-05: one writer of public/_metrics/index.json per workflow, and never a
 * matrix job. Every hourly act job used to rewrite the index, which caused
 * ~70% of the matrix's push conflicts (audits/codigo-ci.md §3).
 *
 * Also pins scripts/local-hourly.ts to the public/_hourly files the heavy
 * scan owns (ADR-0004), like hourly-scan.yml.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const ROOT = join(__dirname, '..', '..');
const WF_DIR = join(ROOT, '.github/workflows');

interface Step { name?: string; run?: string }
interface Job { needs?: string | string[]; if?: string; strategy?: unknown; steps?: Step[] }
interface Workflow { jobs: Record<string, Job> }
const wf = (name: string) => parse(readFileSync(join(WF_DIR, name), 'utf8')) as Workflow;
const needsOf = (j: Job) => (Array.isArray(j.needs) ? j.needs : j.needs ? [j.needs] : []);
const uncommented = (script: string) => script.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

/** pathspecs under public/_metrics that a script stages with git add. */
function stagedMetricsSpecs(script: string): string[] {
  return uncommented(script)
    .split('\n')
    .filter((l) => /\bgit\s+add\b/.test(l))
    .flatMap((l) => l.match(/public\/_metrics(?:\/[^\s"';)|&]*)?/g) ?? []);
}

describe('public/_metrics/index.json writers', () => {
  const workflows = readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f));

  it('no workflow edits the index inline; only scripts/metrics/metrics-index.ts does', () => {
    const inline: string[] = [];
    for (const name of workflows) {
      for (const [jobId, job] of Object.entries(wf(name).jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (step.run && /index\.json/.test(uncommented(step.run)) && /_metrics/.test(step.run)
              && /writeFileSync|indexPath/.test(step.run)) {
            inline.push(`${name}#${jobId}: ${step.name}`);
          }
        }
      }
    }
    expect(inline).toEqual([]);
  });

  it('the hourly act matrix writes and stages only its own run file', () => {
    const act = wf('hourly-scan.yml').jobs.act;
    expect(act.strategy).toBeDefined();
    const scripts = (act.steps ?? []).map((s) => s.run ?? '');
    expect(scripts.some((s) => /metrics-index\.ts/.test(s))).toBe(false);
    const staged = scripts.flatMap(stagedMetricsSpecs);
    expect(staged).toEqual(['public/_metrics/runs/']);
    // Two jobs finishing in the same second must not write the same file.
    const collect = (act.steps ?? []).find((s) => s.name === 'Collect metrics')!;
    expect(collect.run).toMatch(/public\/_metrics\/runs\/\$\{FILENAME\}-' \+ process\.env\.TRACKER \+ '\.json'/);
  });

  it('hourly-scan.yml folds the run files into the index once, after the matrix', () => {
    const jobs = wf('hourly-scan.yml').jobs;
    const indexJobs = Object.entries(jobs).filter(([, j]) => (j.steps ?? []).some((s) => /metrics-index\.ts/.test(s.run ?? '')));
    expect(indexJobs.map(([id]) => id)).toEqual(['metrics-index']);
    const job = jobs['metrics-index'];
    expect(job.strategy).toBeUndefined();
    expect(needsOf(job)).toContain('act');
    expect(needsOf(job)).toContain('trigger-deploy');
    expect(job.if).toMatch(/always\(\)/);
    const script = (job.steps ?? []).map((s) => s.run ?? '').join('\n');
    expect(stagedMetricsSpecs(script)).toEqual(['public/_metrics/index.json']);
    expect(script).toMatch(/git ls-files -z --deleted -- 'public\/_metrics\/runs\/\*\.json'/);
    expect(script).toMatch(/push-state\.sh hourly-metrics-index \d+ --resolve/);
    expect(needsOf(jobs['notify-failure'])).toContain('metrics-index');
  });

  it('the nightly finalize writes its run file, then rebuilds the index', () => {
    const steps = wf('update-data.yml').jobs.finalize.steps ?? [];
    const collect = steps.find((s) => /_metrics\/runs\//.test(s.run ?? '') && /writeFileSync/.test(s.run ?? ''))!;
    expect(collect).toBeDefined();
    const run = collect.run!;
    expect(run.indexOf('npx tsx scripts/metrics/metrics-index.ts')).toBeGreaterThan(run.indexOf("console.log('Wrote metrics run file')"));
    // The orphan sweep is the script's now: an inline one would delete the
    // hourly run files the index has not picked up yet.
    expect(run).not.toMatch(/unlinkSync/);
  });
});

describe('scripts/local-hourly.ts stages only the heavy scan\'s public/_hourly files', () => {
  const src = readFileSync(join(ROOT, 'scripts/local-hourly.ts'), 'utf8');
  const heavyStaged = (wf('hourly-scan.yml').jobs.scan.steps ?? [])
    .flatMap((s) => uncommented(s.run ?? '').split('\n'))
    .filter((l) => /\bgit\s+add\b/.test(l))
    .flatMap((l) => l.match(/public\/_hourly\/[^\s"';)|&]+/g) ?? []);

  it('never adds the whole public/_hourly/ directory', () => {
    const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
    const adds = code.match(/git add[^'"`]*/g) ?? [];
    expect(adds.length).toBeGreaterThan(0);
    expect(adds.filter((a) => /public\/_hourly\/?(\s|$)/.test(a))).toEqual([]);
  });

  it('its list is exactly what hourly-scan.yml stages under public/_hourly', () => {
    const m = src.match(/const HEAVY_SCAN_HOURLY_FILES = \[([\s\S]*?)\]/);
    expect(m).not.toBeNull();
    const listed = [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    expect(listed).toEqual([...new Set(heavyStaged)].sort());
    expect(listed).toEqual(['public/_hourly/heavy-state.json', 'public/_hourly/heavy-triage.json']);
  });
});
