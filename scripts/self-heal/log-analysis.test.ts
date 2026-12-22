import { describe, it, expect } from 'vitest';
import { failingStepExcerpt, firstErrorLine, isTransient, normaliseError, saysDoNotRerun } from './log-analysis';
import { analyseFailure, jobKey, pickFailedJob } from './github';
import type { RunInfo } from './watchdog';

const ts = (n: number) => `2026-12-15T18:00:${String(n).padStart(2, '0')}.1234567Z `;
const log = (lines: string[]) => lines.map((l, i) => ts(i % 60) + l).join('\n');

// The heavy-scan outage, 2026-12-15 → 12-18 (job 152764019645), abridged.
const OUTAGE = log([
  '##[group]Run npx tsx scripts/hourly-scan.ts',
  'hourly-scan: source x failed: ECONNRESET',
  '##[endgroup]',
  '##[group]Run checks=()',
  '\u001b[36;1mnpx tsx scripts/ci/state-branch.ts push hourly-scan "${checks[@]}"\u001b[0m',
  'shell: /usr/bin/bash -e {0}',
  '##[endgroup]',
  "state-branch: attempt 1 failed: git push rejected (network or auth): fatal: could not read Password for 'https://x-access-token@github.com': No such device or address",
  "##[error]state-branch: failed to push state/hourly-scan after 5 attempts: git push rejected (network or auth): fatal: could not read Password for 'https://x-access-token@github.com': No such device or address",
  '##[error]Process completed with exit code 1.',
  '##[group]Run actions/upload-artifact@v4',
  'with:',
]);

describe('failingStepExcerpt / firstErrorLine', () => {
  it('cuts the step that failed, without timestamps or colours', () => {
    const ex = failingStepExcerpt(OUTAGE);
    expect(ex[0]).toBe('##[group]Run checks=()');
    expect(ex.at(-1)).toBe('##[error]Process completed with exit code 1.');
    expect(ex.join('\n')).not.toMatch(/ECONNRESET|\u001b|2026-12-15T/);
  });

  it('takes the first ::error:: of the step, not the exit-code marker', () => {
    expect(firstErrorLine(failingStepExcerpt(OUTAGE))).toMatch(/^state-branch: failed to push state\/hourly-scan after 5 attempts/);
  });

  it('without an ::error::, takes the last line that reads like an error rather than the last line', () => {
    const ex = failingStepExcerpt(log(['##[group]Run npx tsx scripts/validate.ts', 'Schema validation failed for tracker data files', '  ✓ digests.json', '##[error]Process completed with exit code 1.']));
    expect(firstErrorLine(ex)).toBe('Schema validation failed for tracker data files');
  });

  // Run 50818801661, 2026-12-21, abridged: the linter is continue-on-error, so
  // its exit marker is in the log although the job did not fail there.
  it('looks only in the seconds of the step that failed, not at an earlier step that may fail', () => {
    const night = [
      '2026-12-21T14:37:15.0000000Z ##[group]Run npx tsx scripts/lint-new-events.ts',
      '2026-12-21T14:37:16.0000000Z ##[error]trackers/haiti-collapse: duplicate',
      '2026-12-21T14:37:16.7169608Z ##[error]Process completed with exit code 1.',
      '2026-12-21T14:38:21.2410561Z ##[group]Run if [ "$PUSH_OUTCOME" = "success" ]; then',
      '2026-12-21T14:38:21.2536085Z ##[error]Nightly data not committed: trackers/nato-us-tensions/data/meta.json:6 (invalid JSON)',
      '2026-12-21T14:38:21.2540961Z ##[error]Process completed with exit code 1.',
    ].join('\n');
    const step = { started_at: '2026-12-21T14:38:21Z', completed_at: '2026-12-21T14:38:21Z' };
    expect(firstErrorLine(failingStepExcerpt(night, 150, step))).toContain('nato-us-tensions/data/meta.json:6');
    // Without the times, the old behaviour.
    expect(firstErrorLine(failingStepExcerpt(night))).toContain('haiti-collapse');
  });

  it('returns nothing for a log with no error', () => {
    expect(failingStepExcerpt(log(['##[group]Run echo ok', 'ok']))).toEqual([]);
  });
});

describe('normaliseError', () => {
  it('gives two runs that failed the same way the same text', () => {
    const a = normaliseError('data committed 5.5 h ago is not live: last successful deploy started 2026-12-15T16:33:01Z (run 49606484665, sha 3fa9c2e1b7)');
    const b = normaliseError('data committed 3.8 h ago is not live: last successful deploy started 2026-12-16T19:33:59Z (run 49686142261, sha 0be4d77ac1)');
    expect(a).toBe(b);
  });
});

describe('isTransient', () => {
  it('is false for the outage: an auth failure worded "network or auth"', () => {
    expect(isTransient(failingStepExcerpt(OUTAGE))).toBe(false);
  });

  it('is true for resets, 5xx, rate limits, a lost runner, npm registry and artifact-service errors', () => {
    for (const line of [
      'Error: read ECONNRESET',
      'fatal: unable to access \'https://github.com/x/y/\': The requested URL returned error: 502',
      'GET /repos/x → HTTP 503',
      'API rate limit exceeded for installation',
      'The runner has received a shutdown signal.',
      'npm error code ECONNRESET',
      'npm ERR! network request to https://registry.npmjs.org/x failed',
      'Failed to FinalizeArtifact: Failed to make request after 5 attempts: Unexpected token \'<\'',
    ]) {
      expect(isTransient(['##[group]Run x', line, '##[error]Process completed with exit code 1.']), line).toBe(true);
    }
  });

  it('ignores an ECONNRESET the step survived long before it failed', () => {
    const ex = ['##[group]Run npx tsx scripts/hourly-light-scan.ts', 'feed x: ECONNRESET', ...Array.from({ length: 40 }, (_, i) => `line ${i}`), '##[error]TypeError: x is undefined', '##[error]Process completed with exit code 1.'];
    expect(isTransient(ex)).toBe(false);
  });

  it('is false for a Claude session cut off by the plan limit', () => {
    expect(isTransient(['##[group]Run x', 'HTTP 429 usage limit reached (out_of_credits)', '##[error]Process completed with exit code 1.'])).toBe(false);
  });
});

describe('saysDoNotRerun', () => {
  it('honours the marker daily-video and video-formats print', () => {
    expect(saysDoNotRerun(['##[error]DO NOT RE-RUN — the video is already public.'])).toBe(true);
    expect(saysDoNotRerun(['PUSH_STATE_HINT: do not re-run; push them by hand.'])).toBe(true);
    expect(saysDoNotRerun(['##[error]boom'])).toBe(false);
  });
});

describe('analyseFailure', () => {
  const run: RunInfo = { id: 1, workflow: 'hourly-scan.yml', event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', createdAt: '2026-12-15T17:46:02Z', updatedAt: '2026-12-15T18:00:49Z', runAttempt: 1 };
  const job = { id: 9, name: 'scan', conclusion: 'failure', completed_at: '2026-12-15T18:00:42Z', steps: [{ name: 'Poll news sources', conclusion: 'success', number: 4 }, { name: 'Commit state', conclusion: 'failure', number: 9 }] };

  it('signs a failure with workflow, job, step and the normalised first error', () => {
    const f = analyseFailure('hourly-scan.yml', run, job, OUTAGE);
    expect(f.step).toBe('Commit state');
    expect(f.signature).toMatch(/^hourly-scan\.yml\|scan\|Commit state\|state-branch: failed to push state\/hourly-scan after N attempts/);
    expect(f.transient).toBe(false);
    expect(f.doNotRerun).toBe(false);
  });

  it('gives the same signature to the next run of the outage', () => {
    const later = OUTAGE.replace(/after 5 attempts/, 'after 4 attempts');
    expect(analyseFailure('hourly-scan.yml', { ...run, id: 2 }, job, later).signature).toBe(analyseFailure('hourly-scan.yml', run, job, OUTAGE).signature);
  });

  it('signs a startup failure without a job', () => {
    expect(analyseFailure('deploy.yml', { ...run, conclusion: 'startup_failure' }, undefined, null).error).toMatch(/startup_failure/);
  });

  it('picks the job that failed first, notify jobs last, and drops matrix suffixes', () => {
    const jobs = [
      { id: 1, name: 'notify-failure', conclusion: 'failure', completed_at: '2026-12-15T18:00:01Z' },
      { id: 2, name: 'update (iran-conflict)', conclusion: 'failure', completed_at: '2026-12-15T18:05:00Z' },
    ];
    expect(pickFailedJob(jobs)?.id).toBe(2);
    expect(jobKey('update (iran-conflict)')).toBe('update');
  });
});

describe('a session refused for quota is not worth a re-run (plan T1)', () => {
  it.each([
    '##[error]Claude Max quota REJECTED: below the warning band (no figure reported) · window seven_day · resets 2026-12-21 02:00 UTC',
    '::error::AI triage produced no action plan for 75 candidate(s) (the quota window is spent until 2026-12-28T02:00:00.000Z: no plan was written); the scan state is not advanced',
  ])('%s', (line) => {
    expect(isTransient([line, 'ECONNRESET'])).toBe(false);
    expect(isTransient(['ECONNRESET'])).toBe(true);
  });
});
