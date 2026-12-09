/**
 * tally-tracker-votes.yml (owner decision VT-01; audit subsistemas.md §3,
 * T-b and T-d): votes are counted by marker, not by label, and issue events
 * start a run only for vote issues.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { parse } from 'yaml';

const text = fs.readFileSync('.github/workflows/tally-tracker-votes.yml', 'utf8');
const wf = parse(text) as {
  on: Record<string, unknown>;
  jobs: { tally: { if?: string; steps: Array<{ name?: string; run?: string }> } };
};

describe('tally-tracker-votes.yml', () => {
  it('no longer lists issues by the tracker-vote label (GitHub drops it for visitors)', () => {
    expect(text).not.toMatch(/-F labels=tracker-vote/);
    const compute = wf.jobs.tally.steps.find((s) => s.name === 'Compute tally');
    expect(compute?.run?.trim()).toBe('npx tsx scripts/tally-tracker-votes.ts');
  });

  it('runs on issue and comment events only for vote issues', () => {
    const cond = wf.jobs.tally.if ?? '';
    expect(Object.keys(wf.on)).toEqual(expect.arrayContaining(['schedule', 'issues', 'issue_comment']));
    expect(cond).toContain("github.event_name != 'issues' && github.event_name != 'issue_comment'");
    expect(cond).toContain("contains(github.event.issue.labels.*.name, 'tracker-vote')");
    expect(cond).toContain("contains(github.event.issue.body, 'vote-slug:')");
  });

  it('commits only when tally.json changed on disk', () => {
    const commit = wf.jobs.tally.steps.find((s) => s.name === 'Commit if changed');
    expect(commit?.run).toMatch(/if ! git diff --quiet public\/_tracker-votes\/tally\.json/);
    // The workflow itself never stamps a timestamp; the script keeps the old one.
    expect(text).not.toMatch(/lastUpdated:\s*new Date/);
  });
});
