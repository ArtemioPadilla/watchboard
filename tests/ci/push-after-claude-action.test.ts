/**
 * claude-code-action points git at its own app token and revokes the token
 * when the step ends. A later step of the same job that pushes with the
 * checkout's remote then fails with "could not read Password": on 2026-12-17
 * video-formats.yml posted the brief and lost its post record and daily log.
 * Every job that runs the action and pushes afterwards must set the remote
 * to GITHUB_TOKEN (`git remote set-url origin …`) before that push, in the
 * pushing step or in a step between the action and it.
 *
 * A `uses:` step pushes too when the action commits for you (a git
 * auto-commit action, or a local composite action whose script pushes), so
 * those count. A `git fetch` / `git pull` after the action that is silenced
 * with `|| true` fails the same way without failing the step: the job then
 * works on a stale checkout. Those are listed as warnings.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const PUSH = /\bgit push\b|push-state\.sh|hourly-push\.sh|state-branch\.ts push/;
const SET_URL = /git remote set-url origin\s+"?https:\/\/x-access-token:\$\{\{?\s*(?:secrets\.)?(?:GITHUB_TOKEN|GH_TOKEN)/;
/** Marketplace actions that commit and push with the checkout's credentials. */
const PUSHING_ACTIONS = /^(stefanzweifel\/git-auto-commit-action|EndBug\/add-and-commit|ad-m\/github-push-action|actions-js\/push|github-actions-x\/commit|peter-evans\/create-pull-request)@/;
/** A fetch or pull whose failure is thrown away. */
const SILENCED_FETCH = /\bgit (?:fetch|pull)\b[^\n]*\|\|\s*(?:true|:)/;

type Step = { uses?: string; run?: string; name?: string };
type Job = { steps?: Step[] };
interface PushCase { job: string; step: string; ok: boolean; via: 'run' | 'uses' }

/** Does a `uses:` step push? Local composite actions are read from disk. */
function usesPushes(uses: string, readLocal: (dir: string) => string | null): boolean {
  if (PUSHING_ACTIONS.test(uses)) return true;
  if (uses.startsWith('./')) {
    const text = readLocal(uses);
    return text !== null && PUSH.test(text);
  }
  return false;
}

function readLocalAction(dir: string): string | null {
  for (const f of ['action.yml', 'action.yaml']) {
    const p = join(dir, f);
    if (existsSync(p)) {
      const extra = readdirSync(dir).filter((x) => x.endsWith('.sh')).map((x) => readFileSync(join(dir, x), 'utf8'));
      return [readFileSync(p, 'utf8'), ...extra].join('\n');
    }
  }
  return null;
}

/** Pushes and silenced fetches after claude-code-action in one workflow's jobs. */
function scanJobs(jobs: Record<string, Job>, readLocal: (dir: string) => string | null = readLocalAction) {
  const pushes: PushCase[] = [];
  const silenced: Array<{ job: string; step: string }> = [];
  for (const [jobId, job] of Object.entries(jobs)) {
    let afterAction = false;
    let restored = false;
    for (const s of job.steps ?? []) {
      if (s.uses?.startsWith('anthropics/claude-code-action')) { afterAction = true; restored = false; continue; }
      if (!afterAction) continue;
      const step = s.name ?? s.uses ?? '(unnamed)';
      if (s.uses) {
        if (usesPushes(s.uses, readLocal)) pushes.push({ job: jobId, step, ok: restored, via: 'uses' });
        continue;
      }
      const run = s.run ?? '';
      const setAt = run.search(SET_URL);
      const fetchAt = run.search(SILENCED_FETCH);
      if (fetchAt >= 0 && !restored && !(setAt >= 0 && setAt < fetchAt)) silenced.push({ job: jobId, step });
      if (setAt >= 0) restored = true;
      // set-url before the push inside the same script also counts
      if (PUSH.test(run)) {
        const pushAt = run.search(PUSH);
        pushes.push({ job: jobId, step, ok: restored || (setAt >= 0 && setAt < pushAt), via: 'run' });
      }
    }
  }
  return { pushes, silenced };
}

describe('pushes after claude-code-action restore git auth first', () => {
  const files = readdirSync(WF).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  const cases: { file: string; job: string; step: string; ok: boolean }[] = [];
  const silenced: string[] = [];
  for (const f of files) {
    const wf = parse(readFileSync(join(WF, f), 'utf8')) as { jobs?: Record<string, Job> };
    const r = scanJobs(wf.jobs ?? {});
    for (const c of r.pushes) cases.push({ file: f, ...c });
    for (const x of r.silenced) silenced.push(`${f} ${x.job}: ${x.step}`);
  }

  it('finds the jobs it is about', () => {
    expect(cases.some((c) => c.file === 'video-formats.yml')).toBe(true);
    // ADR-0005's state-branch push after the heavy scan's AI triage (2026-12-18)
    expect(cases.some((c) => c.file === 'hourly-scan.yml' && c.step === 'Commit state')).toBe(true);
  });

  it('every such push is preceded by git remote set-url with GITHUB_TOKEN', () => {
    expect(cases.filter((c) => !c.ok).map((c) => `${c.file} ${c.job}: ${c.step}`)).toEqual([]);
  });

  it('lists silenced fetch/pull after the action (warning only)', () => {
    if (silenced.length) {
      console.warn(`git fetch/pull after claude-code-action silenced with || true, before the remote is reset to GITHUB_TOKEN (it fails quietly and the job works on a stale checkout):\n  ${silenced.join('\n  ')}`);
    }
    expect(Array.isArray(silenced)).toBe(true);
  });
});

describe('scanJobs (the rule itself)', () => {
  const action = { uses: 'anthropics/claude-code-action@v1' };
  const setUrl = { run: 'git remote set-url origin "https://x-access-token:${GITHUB_TOKEN}@github.com/o/r.git"' };

  it('counts a marketplace commit action and a local composite action that pushes', () => {
    const r = scanJobs(
      { j: { steps: [action, { uses: 'stefanzweifel/git-auto-commit-action@v5' }, { uses: './.github/actions/commit' }, { uses: './.github/actions/serve' }] } },
      (dir) => (dir.endsWith('commit') ? 'runs:\n  steps:\n    - run: git push origin HEAD' : 'runs:\n  steps:\n    - run: echo hi'),
    );
    expect(r.pushes.map((p) => [p.step, p.ok, p.via])).toEqual([
      ['stefanzweifel/git-auto-commit-action@v5', false, 'uses'],
      ['./.github/actions/commit', false, 'uses'],
    ]);
  });

  it('a set-url step before a pushing action makes it fine', () => {
    const r = scanJobs({ j: { steps: [action, setUrl, { uses: 'EndBug/add-and-commit@v9' }] } }, () => null);
    expect(r.pushes).toEqual([{ job: 'j', step: 'EndBug/add-and-commit@v9', ok: true, via: 'uses' }]);
  });

  it('flags git fetch/pull || true before the remote is reset, not after', () => {
    const r = scanJobs({
      j: { steps: [action, { name: 'pull', run: 'git fetch -q origin main || true' }, setUrl, { name: 'later', run: 'git pull --rebase origin main || true' }] },
      k: { steps: [action, { name: 'same script', run: `${setUrl.run}\ngit fetch origin || true` }] },
      l: { steps: [{ name: 'before the action', run: 'git fetch || true' }, action] },
    }, () => null);
    expect(r.silenced).toEqual([{ job: 'j', step: 'pull' }]);
  });
});

describe('daily-video.yml: the progress brief does not depend on the legacy brief running', () => {
  // Both are the rollback now (VIDEO_FORMAT=legacy); the gate must still not be a plain `needs`.
  it('video-progress runs when the video job was skipped', () => {
    const wf = parse(readFileSync(join(WF, 'daily-video.yml'), 'utf8')) as { jobs: Record<string, { needs?: string; if?: string }> };
    const job = wf.jobs['video-progress'];
    expect(job.needs).toBe('video');
    expect(job.if).toMatch(/!cancelled\(\)/);
    expect(job.if).toMatch(/needs\.video\.result == 'skipped'/);
  });
});
