/**
 * Security audit 2026-12-19, step 12a.
 *
 * show_full_output: claude-code-action prints the whole agent transcript
 * (prompts, tool calls, fetched pages) into the Actions log, which is public
 * in this repository. It stays on only in the workflows listed below, which
 * other open PRs owned when this changed; shrink the list as they turn it off.
 *
 * tally-tracker-votes.yml can be started by anyone (an issue or comment with
 * `vote-slug:`), so it must not share a concurrency group with the state
 * commits whose pending runs a newer run in the group would cancel.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const DIR = '.github/workflows';
const FULL_OUTPUT_ALLOWED = new Set(['translate-data.yml']);
const FULL_OUTPUT_ALLOWED = new Set(['update-data.yml', 'hourly-scan.yml', 'translate-data.yml', 'kpi-refresh.yml']);

describe('agent transcripts in public logs', () => {
  it('show_full_output is true only in the workflows still on the allowlist', () => {
    const offenders: string[] = [];
    for (const f of fs.readdirSync(DIR).filter((n) => /\.ya?ml$/.test(n))) {
      const text = fs.readFileSync(path.join(DIR, f), 'utf8');
      if (/^\s*show_full_output:\s*['"]?true['"]?\s*$/m.test(text) && !FULL_OUTPUT_ALLOWED.has(f)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });
});

describe('tally-tracker-votes concurrency', () => {
  it('has its own group, not main-commits', () => {
    const wf = parse(fs.readFileSync(path.join(DIR, 'tally-tracker-votes.yml'), 'utf8')) as {
      concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
    };
    expect(wf.concurrency).toEqual({ group: 'tally-tracker-votes', 'cancel-in-progress': false });
  });
});
