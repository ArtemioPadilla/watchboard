/**
 * scripts/ci/prune-merged-branches.ts deletes a branch only when main
 * contains its head, it has no open PR, and it is not a protected branch.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { classify, classifyByPr, type PrInfo } from '../../scripts/ci/prune-merged-branches';

const base = { defaultBranch: 'main', openPrHeads: new Set(['feat/open']) };
const behind = { status: 'behind', ahead_by: 0, behind_by: 12 };

describe('prune-merged-branches classify', () => {
  it('deletes a branch main already contains (behind or identical)', () => {
    expect(classify('feat/done', { ...base, compare: behind })).toEqual({ branch: 'feat/done', action: 'delete', behind: 12 });
    expect(classify('feat/same', { ...base, compare: { status: 'identical', ahead_by: 0, behind_by: 0 } }).action).toBe('delete');
  });

  it('keeps squash-merged (diverged) and unmerged (ahead) branches', () => {
    expect(classify('feat/squashed', { ...base, compare: { status: 'diverged', ahead_by: 3, behind_by: 400 } }))
      .toEqual({ branch: 'feat/squashed', action: 'keep', reason: 'diverged (3 ahead)' });
    expect(classify('feat/wip', { ...base, compare: { status: 'ahead', ahead_by: 1, behind_by: 0 } }).action).toBe('keep');
  });

  it('never deletes main, state/*, gh-pages, a branch with an open PR, or when compare failed', () => {
    for (const b of ['main', 'state/light-scan', 'state/hourly-scan', 'gh-pages', 'feat/open']) {
      expect(classify(b, { ...base, compare: behind }).action).toBe('keep');
    }
    expect(classify('feat/unknown', { ...base, compare: null })).toEqual({ branch: 'feat/unknown', action: 'keep', reason: 'compare failed' });
  });
});

describe('prune-merged-branches classifyByPr (squash merges)', () => {
  const pr = (o: Partial<PrInfo>): PrInfo => ({ number: 1, state: 'closed', merged: true, headSha: 'aaa', ...o });
  const o = { defaultBranch: 'main' };

  it('deletes a branch whose merged PR still points at its head, naming the PR', () => {
    expect(classifyByPr('feat/done', 'aaa', { ...o, prs: [pr({ number: 42 })] }))
      .toEqual({ branch: 'feat/done', action: 'delete', behind: 0, why: 'PR #42 merged' });
  });

  it('keeps a branch that moved after its PR merged, one with an open PR, and one only closed', () => {
    expect(classifyByPr('feat/more', 'bbb', { ...o, prs: [pr({})] })).toMatchObject({ action: 'keep', reason: 'moved after its PR merged' });
    expect(classifyByPr('feat/again', 'aaa', { ...o, prs: [pr({}), pr({ number: 2, state: 'open', merged: false })] })).toMatchObject({ action: 'keep', reason: 'open PR' });
    expect(classifyByPr('feat/rejected', 'aaa', { ...o, prs: [pr({ merged: false })] })).toMatchObject({ action: 'keep', reason: 'PR closed without merging' });
  });

  it('deletes a branch retired by name only at the commit that was read, never one with an open PR', () => {
    const retired = new Set(['old/idea@aaa']);
    expect(classifyByPr('old/idea', 'aaa', { ...o, prs: [], retired })).toMatchObject({ action: 'delete' });
    expect(classifyByPr('old/idea', 'bbb', { ...o, prs: [], retired })).toBeNull();
    expect(classifyByPr('old/idea', 'aaa', { ...o, prs: [pr({ state: 'open', merged: false })], retired })).toMatchObject({ action: 'keep' });
  });

  it('deletes a closed-unmerged branch only when named in --also-closed and unmoved', () => {
    const prs = [pr({ number: 7, merged: false })];
    expect(classifyByPr('fix/replaced', 'aaa', { ...o, prs, alsoClosed: new Set(['fix/replaced']) }))
      .toEqual({ branch: 'fix/replaced', action: 'delete', behind: 0, why: 'PR #7 closed, replaced' });
    expect(classifyByPr('fix/replaced', 'zzz', { ...o, prs, alsoClosed: new Set(['fix/replaced']) })).toMatchObject({ action: 'keep' });
  });

  it('never deletes main, state/*, gh-pages or a kept name, and leaves a branch without PRs to the compare rule', () => {
    for (const b of ['main', 'state/light-scan', 'gh-pages']) expect(classifyByPr(b, 'aaa', { ...o, prs: [pr({})] })?.action).toBe('keep');
    expect(classifyByPr('ccr-x', 'aaa', { ...o, prs: [pr({})], keep: new Set(['ccr-x']) })).toMatchObject({ action: 'keep', reason: 'kept by name' });
    expect(classifyByPr('feature/old', 'aaa', { ...o, prs: [] })).toBeNull();
  });
});

describe('prune-branches.yml', () => {
  const wf = parseYaml(readFileSync(path.resolve(__dirname, '../../.github/workflows/prune-branches.yml'), 'utf8')) as {
    on: { workflow_dispatch: { inputs: Record<string, { default?: unknown }> }; schedule?: unknown };
    permissions?: Record<string, string>;
    jobs: Record<string, { permissions?: Record<string, string>; steps: { run?: string; env?: Record<string, string> }[] }>;
  };

  it('is a dry run unless asked, and holds only the permissions it needs', () => {
    expect(wf.on.workflow_dispatch.inputs.apply.default).toBe(false);
    expect(wf.jobs.prune.permissions).toEqual({ contents: 'write', 'pull-requests': 'read' });
  });

  it('passes inputs through env, never into the script text', () => {
    const step = wf.jobs.prune.steps.find((s) => s.run?.includes('prune-merged-branches.ts'))!;
    expect(step.run).not.toMatch(/\$\{\{/);
    expect(Object.keys(step.env ?? {})).toEqual(expect.arrayContaining(['APPLY', 'KEEP', 'ALSO_CLOSED', 'GH_TOKEN']));
  });
});
