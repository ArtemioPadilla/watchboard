import { describe, expect, it } from 'vitest';
import { markTimeouts, type Gh } from './github';
import { evaluateWorkflow, WATCHED, type RunInfo } from './watchdog';

const NIGHTLY = WATCHED.find((w) => w.file === 'update-data.yml')!;

const run = (id: number, conclusion: string, createdAt: string, updatedAt: string): RunInfo => ({
  id, workflow: 'update-data.yml', event: 'schedule', status: 'completed', conclusion, createdAt, updatedAt, runAttempt: 1,
});
// Run 51352232950: finalize out of its 45 minutes, nobody told.
const cut = () => run(51352232950, 'cancelled', '2026-12-23T14:09:37Z', '2026-12-23T15:27:20Z');
const green = () => run(51078354011, 'success', '2026-12-22T14:10:11Z', '2026-12-22T14:45:28Z');

function gh(message: string): { gh: Gh; asked: string[] } {
  const asked: string[] = [];
  const answer = (path: string) => (path.includes('/annotations')
    ? [{ message: 'Node.js 20 actions are deprecated.' }, { message }]
    : { jobs: [
      { id: 1, name: 'update (iran-conflict)', conclusion: 'success', completed_at: null },
      { id: 2, name: 'finalize', conclusion: 'cancelled', completed_at: '2026-12-23T15:27:19Z', steps: [
        { name: 'Commit and push data', conclusion: 'success', number: 45, started_at: '2026-12-23T14:39:48Z' },
        { name: 'Validate media URLs', conclusion: null, number: 46, started_at: '2026-12-23T14:39:51Z' },
        { name: 'Collect metrics', conclusion: null, number: 48, started_at: null },
      ] },
      { id: 3, name: 'notify-failure', conclusion: 'skipped', completed_at: null },
    ] });
  return {
    asked,
    gh: { repo: 'o/r', api: 'https://api.test', log: () => {}, fetch: (async (url: string) => { asked.push(url); return new Response(JSON.stringify(answer(url))); }) as unknown as typeof fetch },
  };
}

describe('markTimeouts', () => {
  it('judges a run cut at its time limit as a failure, with the step it was in', async () => {
    const runs = { 'update-data.yml': [cut(), green()] };
    const failures = await markTimeouts(gh('The job has exceeded the maximum execution time of 45m0s').gh, runs, {});
    expect(failures['51352232950']).toMatchObject({ job: 'finalize', step: 'Validate media URLs', error: 'the job ran out of its time limit (45m0s)', transient: false, doNotRerun: true });
    const health = evaluateWorkflow(NIGHTLY, runs['update-data.yml'], failures, '2026-12-23T15:47:00Z');
    expect(health.state).toBe('failing');
    expect(health.detail).toContain('Validate media URLs');
  });

  it('leaves a run somebody cancelled, or a newer one replaced, alone', async () => {
    const runs = { 'update-data.yml': [cut(), green()] };
    expect(await markTimeouts(gh('Canceling since a higher priority waiting request for nightly exists').gh, runs, {})).toEqual({});
    expect(evaluateWorkflow(NIGHTLY, runs['update-data.yml'], {}, '2026-12-23T15:47:00Z').state).toBe('ok');
  });

  it('asks nothing for a run cancelled in seconds, one older than the last success, or one it already knows', async () => {
    const quick = gh('');
    await markTimeouts(quick.gh, { a: [run(1, 'cancelled', '2026-12-23T14:00:00Z', '2026-12-23T14:00:20Z')], b: [run(3, 'success', '2026-12-24T14:00:00Z', '2026-12-24T14:40:00Z'), cut()] }, {});
    const known = [cut()];
    const cached = { '51352232950': { runId: 51352232950, at: '2026-12-23T15:27:20Z', job: 'finalize', step: 'x', error: 'x', signature: 'x', transient: false, doNotRerun: true } };
    await markTimeouts(quick.gh, { 'update-data.yml': known }, cached);
    expect(quick.asked).toEqual([]);
    expect(known[0].conclusion).toBe('timed_out');
  });
});
