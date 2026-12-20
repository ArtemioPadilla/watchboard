/**
 * Token permissions of the heavy scan, per job (security audit round 3, N5).
 *
 * hourly-scan.yml used to grant `contents`, `actions` and `issues: write` to
 * the whole workflow, so the `scan` job, which runs the triage agent on raw
 * headlines, held a token that could dispatch workflows and file issues it
 * never needs. The workflow default is now read-only and each job asks for
 * what its steps do.
 *
 * The second half is what keeps that from breaking silently: a step that
 * pushes, dispatches a workflow or files an issue in a job without the
 * permission gets a 403 at run time, and with `|| true` or
 * `continue-on-error` nobody sees it. Add the permission to the job that
 * gets the new step.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

type Perms = Record<string, string>;
interface Step { run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Job { permissions?: Perms; steps?: Step[] }

const wf = parse(readFileSync('.github/workflows/hourly-scan.yml', 'utf8')) as { permissions?: Perms; jobs: Record<string, Job> };

/** What a job's steps need, read from their scripts (the patterns this repo uses). */
function needs(job: Job): string[] {
  const text = (job.steps ?? []).map((s) => `${s.run ?? ''}\n${JSON.stringify(s.with ?? {})}`).join('\n');
  const out: string[] = [];
  if (/git push|push-state\.sh|hourly-push\.sh|state-branch\.ts push|gh release (create|upload)/.test(text)) out.push('contents');
  if (/gh workflow run|actions\/workflows\/[^\s"']*\/dispatches|gh run rerun|rerun-failed-jobs/.test(text)) out.push('actions');
  if (/gh issue (create|edit|close|comment)|draft-tracker\.ts issue/.test(text)) out.push('issues');
  if (/gh pr (create|comment|merge|edit)/.test(text)) out.push('pull-requests');
  return out;
}

describe('hourly-scan.yml token permissions (N5)', () => {
  it('is read-only unless a job says otherwise', () => {
    expect(wf.permissions).toEqual({ contents: 'read' });
  });

  it('the scan job (triage agent on raw headlines) can push its state branch and nothing else', () => {
    expect(wf.jobs.scan.permissions).toEqual({ contents: 'write' });
  });

  it('every job states its permissions, and none is wider than the workflow had', () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      expect(job.permissions, `${name}: add a permissions: block`).toBeDefined();
      for (const [scope, level] of Object.entries(job.permissions ?? {})) {
        expect(['contents', 'actions', 'issues'], `${name}: ${scope}`).toContain(scope);
        expect(['read', 'write'], `${name}: ${scope}`).toContain(level);
      }
    }
    expect(wf.jobs.guard.permissions).toEqual({ contents: 'read' });
    expect(wf.jobs['notify-failure'].permissions).toEqual({ contents: 'read', actions: 'write' });
    expect(wf.jobs['trigger-deploy'].permissions?.contents).toBe('read');
  });

  it('a job that pushes, dispatches or files an issue has the permission for it', () => {
    const missing: string[] = [];
    let found = 0;
    for (const [name, job] of Object.entries(wf.jobs)) {
      for (const scope of needs(job)) {
        found++;
        if ((job.permissions ?? wf.permissions ?? {})[scope] !== 'write') missing.push(`${name}: ${scope}: write`);
      }
    }
    expect(missing).toEqual([]);
    // The patterns still see the pushes and dispatches that are there today.
    expect(found).toBeGreaterThanOrEqual(5);
    expect(needs(wf.jobs.scan)).toEqual(['contents']);
    expect(needs(wf.jobs['trigger-deploy'])).toEqual(['actions']);
    expect(needs(wf.jobs.act)).toEqual(expect.arrayContaining(['contents', 'actions']));
  });

  it('no job holds a write permission none of its steps uses', () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      const need = needs(job);
      // The act job's approval issue is filed by draft-tracker.ts through the API.
      const granted = Object.entries(job.permissions ?? {}).filter(([, l]) => l === 'write').map(([s]) => s);
      expect(granted.filter((s) => !need.includes(s)), name).toEqual([]);
    }
  });
});
