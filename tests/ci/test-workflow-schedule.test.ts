/**
 * test.yml runs on PRs and on human pushes to main, but bot pushes
 * (GITHUB_TOKEN) start no workflow, so a bot commit that broke main stayed
 * unseen until the next PR (2026-12-14, -16, -19). The daily scheduled run
 * and its private alert are what closes that gap; this keeps them.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const wf = parse(readFileSync('.github/workflows/test.yml', 'utf8')) as {
  on: { schedule?: Array<{ cron: string }> };
  jobs: { vitest: { steps: Array<{ name?: string; run?: string; if?: string; env?: Record<string, string> }> } };
};

describe('test.yml runs on main every day and alerts the private ops chat', () => {
  it('has a daily schedule', () => {
    expect(wf.on.schedule?.length).toBeGreaterThan(0);
    expect(wf.on.schedule![0].cron).toMatch(/^\d+ \d+ \* \* \*$/);
  });

  it('runs npm test, then alerts through ops-alert.sh on a failed scheduled run', () => {
    const steps = wf.jobs.vitest.steps;
    const testAt = steps.findIndex((s) => s.run === 'npm test');
    const alertAt = steps.findIndex((s) => (s.run ?? '').includes('scripts/ci/ops-alert.sh'));
    expect(testAt).toBeGreaterThanOrEqual(0);
    expect(alertAt).toBeGreaterThan(testAt);
    const alert = steps[alertAt];
    expect(alert.if).toMatch(/failure\(\)/);
    expect(alert.if).toMatch(/github\.event_name == 'schedule'/);
    expect(alert.env?.TELEGRAM_ALERT_CHAT_ID).toMatch(/secrets\.TELEGRAM_ALERT_CHAT_ID/);
    // The public channel id is passed only so the script can refuse it.
    expect(alert.run).not.toMatch(/TELEGRAM_CHANNEL_ID/);
  });
});
