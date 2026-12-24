/**
 * weekly-retro.yml (plan step 11): Monday, deterministic, one writer of its
 * files, the owner hears about it in the PRIVATE ops chat only.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const text = (f: string) => readFileSync(join(WF, f), 'utf8');
const y = parse(text('weekly-retro.yml')) as {
  on: { schedule: { cron: string }[] };
  jobs: Record<string, { steps: { name?: string; run?: string; uses?: string; if?: string; env?: Record<string, string> }[] }>;
};
const steps = y.jobs.retro.steps;
const step = (name: string) => steps.find((s) => s.name === name)!;

describe('weekly-retro.yml', () => {
  it('runs on Mondays off the hour, with no model', () => {
    expect(y.on.schedule.map((s) => s.cron)).toEqual(['29 13 * * 1']);
    expect(text('weekly-retro.yml')).not.toMatch(/claude-code-action|CLAUDE_CODE_OAUTH_TOKEN/);
  });

  it('pulls the scan state, deepens history, then computes, commits and sends', () => {
    const names = steps.map((s) => s.name ?? s.uses);
    const at = (n: string) => names.indexOf(n);
    expect(at('Fetch recent history')).toBeGreaterThanOrEqual(0);
    expect(at('Pull scan state')).toBeLessThan(at('Compute the retrospective'));
    expect(at('Compute the retrospective')).toBeLessThan(at('Commit and push'));
    expect(at('Commit and push')).toBeLessThan(at('Send the retro to the owner (ops chat)'));
    expect(step('Pull scan state').run).toContain('state-branch.ts pull light-scan --optional');
  });

  it('stages exactly the files the script wrote and checks they reached main', () => {
    const run = step('Commit and push').run!;
    expect(run).toContain('git add --pathspec-from-file="$RUNNER_TEMP/retro-paths.txt"');
    expect(run).toContain('push-state.sh');
    expect(run).toMatch(/git cat-file -e "origin\/main:public\/_metrics\/retro\/\$\{WEEK\}\.json"/);
  });

  it('messages only the private ops chat, and alerts it on failure', () => {
    for (const s of steps.filter((x) => x.run?.includes('ops-alert.sh'))) {
      expect(s.env?.TELEGRAM_ALERT_CHAT_ID).toBe('${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    }
    expect(text('weekly-retro.yml')).not.toMatch(/chat_id=\$\{?TELEGRAM_CHANNEL_ID/);
    expect(steps.some((s) => s.if === 'failure() || cancelled()' && s.run?.includes('ops-alert.sh'))).toBe(true);
  });

  it('is the only workflow that writes the retro files or the postmortem stubs', () => {
    const writers = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f) && /weekly-retro\.ts|public\/_metrics\/retro|docs\/incidents/.test(text(f)));
    expect(writers).toEqual(['weekly-retro.yml']);
  });
});
