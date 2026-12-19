import { describe, it, expect } from 'vitest';
import { branchName, changedFiles, chooseOutcome, issueBody, issueTitle, parseDiagnosis, prBody, type RepairMeta } from './repair-publish';

const meta: RepairMeta = {
  workflow: 'hourly-scan.yml',
  signature: 'hourly-scan.yml|scan|Commit state|state-branch: failed to push',
  sigId: 'a1b2c3d4e5',
  runIds: [49631247490, 49616347358, 49606484665],
  reason: '3 failed runs in a row at "Commit state"',
};

describe('parseDiagnosis', () => {
  it('reads the FIXED line and keeps the rest', () => {
    expect(parseDiagnosis('FIXED: yes\nThe token was revoked by the action.')).toEqual({ fixed: true, text: 'The token was revoked by the action.' });
    expect(parseDiagnosis('FIXED: no\nSecret expired.').fixed).toBe(false);
  });
  it('treats a missing diagnosis as not fixed, and says so', () => {
    expect(parseDiagnosis(null)).toMatchObject({ fixed: false, text: expect.stringMatching(/wrote no diagnosis/) });
    expect(parseDiagnosis('I changed things').fixed).toBe(false);
  });
});

describe('changedFiles / chooseOutcome', () => {
  const porcelain = [' M scripts/ci/state-branch.ts', '?? .self-heal/diagnosis.md', '?? .claude/settings.json', ' M public/_hourly/state.json', '?? scripts/ci/state-branch.test.ts'].join('\n');

  it('drops the diagnosis and what the session leaves behind', () => {
    expect(changedFiles(porcelain)).toEqual(['scripts/ci/state-branch.ts', 'scripts/ci/state-branch.test.ts']);
  });

  it('opens a PR only for a fix outside .github/workflows/ that the session calls fixed', () => {
    expect(chooseOutcome({ fixed: true, text: '' }, ['scripts/ci/state-branch.ts'])).toBe('pr');
    expect(chooseOutcome({ fixed: false, text: '' }, ['scripts/ci/state-branch.ts'])).toBe('issue-no-fix');
    expect(chooseOutcome({ fixed: true, text: '' }, [])).toBe('issue-no-fix');
    // GITHUB_TOKEN cannot push workflow files: the patch goes into an issue.
    expect(chooseOutcome({ fixed: true, text: '' }, ['.github/workflows/hourly-scan.yml', 'scripts/x.ts'])).toBe('issue-workflow-change');
  });
});

describe('what gets published', () => {
  it('names the branch after the workflow, the day and the signature', () => {
    expect(branchName(meta, '2026-12-15')).toBe('self-heal/hourly-scan-20261215-a1b2c3d4e5');
    expect(issueTitle(meta)).toContain('(a1b2c3d4e5)');
  });

  it('the PR body says it is not merged automatically and how its checks start', () => {
    const body = prBody(meta, { fixed: true, text: 'Restored the remote.' }, ['scripts/ci/state-branch.ts'], 'https://run', 'https://github.com', 'o/r', 'self-heal/x', ['test.yml', 'e2e.yml']);
    expect(body).toMatch(/No se fusiona automáticamente/);
    expect(body).toMatch(/GITHUB_TOKEN` no dispara ningún workflow/);
    expect(body).toMatch(/gh workflow run test\.yml --ref self-heal\/x/);
    expect(body).toContain('https://github.com/o/r/actions/runs/49606484665');
    expect(body).toContain('Restored the remote.');
  });

  it('the issue carries the patch when the change touches a workflow', () => {
    const body = issueBody(meta, { fixed: true, text: 'x' }, 'issue-workflow-change', 'diff --git a/.github/workflows/x.yml', 'https://run', 'https://github.com', 'o/r');
    expect(body).toMatch(/permiso `workflows`/);
    expect(body).toMatch(/```diff\ndiff --git/);
  });
});
