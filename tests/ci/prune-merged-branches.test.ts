/**
 * scripts/ci/prune-merged-branches.ts deletes a branch only when main
 * contains its head, it has no open PR, and it is not a protected branch.
 */
import { describe, it, expect } from 'vitest';
import { classify } from '../../scripts/ci/prune-merged-branches';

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
