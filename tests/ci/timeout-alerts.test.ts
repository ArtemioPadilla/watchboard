/**
 * An alert that a job running out of time cannot silence.
 *
 * GitHub reports a job cut at its `timeout-minutes` as `cancelled`. In another
 * job's `if:`, `failure()` does not see that, and neither does `cancelled()`,
 * which is true only when the whole run was cancelled: on 2026-12-23 the
 * nightly's finalize and the daily browser tests ran out of time and both
 * `notify` jobs, written `failure() || cancelled()` for exactly that case,
 * were skipped. The result of the needed job says it. Inside the job itself
 * the word is `cancelled()`.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const ALERTS = /ops-alert\.sh|api\.telegram\.org/;
const SEES_FAILURE = /(?<!!)\bfailure\(\)/;

interface Step { name?: string; if?: string; run?: string }
interface Job { if?: string | boolean; needs?: string | string[]; steps?: Step[] }

export function silentOnTimeout(file: string, yaml: string): string[] {
  const out: string[] = [];
  for (const [id, job] of Object.entries((parse(yaml) as { jobs?: Record<string, Job> }).jobs ?? {})) {
    const cond = String(job.if ?? '');
    if (job.needs && SEES_FAILURE.test(cond) && !/contains\(needs\.\*\.result, 'cancelled'\)/.test(cond)) out.push(`${file}: job ${id}: if: ${cond}`);
    for (const step of job.steps ?? []) {
      const own = String(step.if ?? '');
      if (ALERTS.test(step.run ?? '') && SEES_FAILURE.test(own) && !/(?<!!)\bcancelled\(\)/.test(own)) out.push(`${file}: step "${step.name}": if: ${own}`);
    }
  }
  return out;
}

describe('alerts and time limits', () => {
  it('every failure alert also fires when a job ran out of time', () => {
    const silent = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).flatMap((f) => silentOnTimeout(f, readFileSync(join(WF, f), 'utf8')));
    expect(silent, "job: add || contains(needs.*.result, 'cancelled'); step: add || cancelled()").toEqual([]);
  });

  it('knows the two shapes that were silent', () => {
    const yaml = (jobIf: string, stepIf: string) => `jobs:\n  a:\n    steps:\n      - name: Alert\n        if: ${stepIf}\n        run: bash scripts/ci/ops-alert.sh x\n  notify:\n    needs: [a]\n    if: ${jobIf}\n    steps: []\n`;
    expect(silentOnTimeout('x.yml', yaml('failure() || cancelled()', 'failure()'))).toHaveLength(2);
    expect(silentOnTimeout('x.yml', yaml("failure() || cancelled() || contains(needs.*.result, 'cancelled')", 'failure() || cancelled()'))).toEqual([]);
    expect(silentOnTimeout('x.yml', yaml('always()', '${{ !cancelled() }}'))).toEqual([]);
  });
});

describe('nightly finalize: what matters is on main before what only prints', () => {
  const nightly = parse(readFileSync(join(WF, 'update-data.yml'), 'utf8')) as { jobs: Record<string, { steps: (Step & { 'timeout-minutes'?: number; 'continue-on-error'?: boolean; uses?: string })[] }> };
  const steps = nightly.jobs.finalize.steps;
  const at = (name: string) => {
    const i = steps.findIndex((s) => s.name === name);
    expect(i, name).toBeGreaterThanOrEqual(0);
    return i;
  };

  it('commits data and metrics first; the media audit comes after both, with a limit of its own', () => {
    expect(at('Commit and push data')).toBeLessThan(at('Collect metrics'));
    expect(at('Collect metrics')).toBeLessThan(at('Commit and push metrics'));
    expect(at('Commit and push metrics')).toBeLessThan(at('Audit media and source URLs'));
    expect(steps[at('Audit media and source URLs')]).toMatchObject({ 'continue-on-error': true, 'timeout-minutes': 7 });
  });

  it('nothing between the data commit and the metrics commit can take the whole job', () => {
    const between = steps.slice(at('Commit and push data') + 1, at('Commit and push metrics'));
    const agents = between.filter((s) => s.uses?.startsWith('anthropics/'));
    expect(agents).toHaveLength(1);
    for (const s of agents) expect(s['timeout-minutes'], s.name).toBeLessThanOrEqual(10);
  });
});
