/**
 * claude-code-action points git at its own app token and revokes the token
 * when the step ends. A later step of the same job that pushes with the
 * checkout's remote then fails with "could not read Password": on 2026-12-17
 * video-formats.yml posted the brief and lost its post record and daily log.
 * Every job that runs the action and pushes afterwards must set the remote
 * to GITHUB_TOKEN (`git remote set-url origin …`) before that push, in the
 * pushing step or in a step between the action and it.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const PUSH = /\bgit push\b|push-state\.sh|hourly-push\.sh|state-branch\.ts push/;
const SET_URL = /git remote set-url origin\s+"?https:\/\/x-access-token:\$\{\{?\s*(?:secrets\.)?(?:GITHUB_TOKEN|GH_TOKEN)/;

type Step = { uses?: string; run?: string; name?: string };
type Job = { steps?: Step[] };

describe('pushes after claude-code-action restore git auth first', () => {
  const files = readdirSync(WF).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  const cases: { file: string; job: string; step: string; ok: boolean }[] = [];
  for (const f of files) {
    const wf = parse(readFileSync(join(WF, f), 'utf8')) as { jobs?: Record<string, Job> };
    for (const [jobId, job] of Object.entries(wf.jobs ?? {})) {
      const steps = job.steps ?? [];
      let afterAction = false;
      let restored = false;
      for (const s of steps) {
        if (s.uses?.startsWith('anthropics/claude-code-action')) { afterAction = true; restored = false; continue; }
        if (!afterAction) continue;
        const run = s.run ?? '';
        if (SET_URL.test(run)) restored = true;
        // set-url before the push inside the same script also counts
        if (PUSH.test(run)) {
          const pushAt = run.search(PUSH);
          const setAt = run.search(SET_URL);
          cases.push({ file: f, job: jobId, step: s.name ?? '(unnamed)', ok: restored || (setAt >= 0 && setAt < pushAt) });
        }
      }
    }
  }

  it('finds the jobs it is about', () => {
    expect(cases.some((c) => c.file === 'video-formats.yml')).toBe(true);
    // ADR-0005's state-branch push after the heavy scan's AI triage (2026-12-18)
    expect(cases.some((c) => c.file === 'hourly-scan.yml' && c.step === 'Commit state')).toBe(true);
  });

  it('every such push is preceded by git remote set-url with GITHUB_TOKEN', () => {
    expect(cases.filter((c) => !c.ok).map((c) => `${c.file} ${c.job}: ${c.step}`)).toEqual([]);
  });
});

describe('daily-video.yml: the progress brief does not depend on the legacy brief running', () => {
  it('video-progress runs when the video job was skipped', () => {
    const wf = parse(readFileSync(join(WF, 'daily-video.yml'), 'utf8')) as { jobs: Record<string, { needs?: string; if?: string }> };
    const job = wf.jobs['video-progress'];
    expect(job.needs).toBe('video');
    expect(job.if).toMatch(/!cancelled\(\)/);
    expect(job.if).toMatch(/needs\.video\.result == 'skipped'/);
  });
});
