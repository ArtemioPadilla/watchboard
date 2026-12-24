/**
 * sections-refresh.yml (plan 0.4): spare quota only, sessions that propose and
 * a script that decides, one writer of its state.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const text = (f: string) => readFileSync(join(WF, f), 'utf8');
interface Step { name?: string; id?: string; run?: string; uses?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> }
const y = parse(text('sections-refresh.yml')) as { on: { schedule: { cron: string }[] }; permissions: Record<string, string>; jobs: Record<string, { if?: string; needs?: string | string[]; permissions?: Record<string, string>; steps: Step[] }> };
const step = (job: string, name: string) => y.jobs[job].steps.find((s) => s.name === name)!;

describe('sections-refresh.yml', () => {
  it('runs once a day, off the hour', () => {
    expect(y.on.schedule.map((s) => s.cron)).toEqual(['37 4 * * *']);
  });

  it('spends nothing without quota headroom', () => {
    expect(step('resolve', 'Quota headroom').run).toContain('headroom');
    for (const job of ['heroes', 'sources', 'history', 'finalize']) expect(y.jobs[job].if, job).toContain("needs.resolve.outputs.proceed == 'true'");
  });

  it('only the job that judges can push, and it judges before it commits', () => {
    expect(y.permissions).toEqual({ contents: 'read' });
    expect(Object.entries(y.jobs).filter(([, j]) => j.permissions?.contents === 'write').map(([k]) => k)).toEqual(['finalize']);
    expect(y.jobs.finalize.steps.some((s) => s.uses?.startsWith('anthropics/'))).toBe(false);
    const at = (n: string) => y.jobs.finalize.steps.findIndex((s) => s.name === n);
    expect([at('Judge and apply'), at('Validate tracker data'), at('Commit and push')]).toEqual([...[at('Judge and apply'), at('Validate tracker data'), at('Commit and push')]].sort((a, b) => a - b));
    expect(at('Judge and apply')).toBeGreaterThan(-1);
  });

  it('one half that fails does not cost the other its work', () => {
    expect(y.jobs.finalize.if).toContain('!cancelled()');
    expect(y.jobs.finalize.if).toContain("(needs.heroes.result == 'success' || needs.sources.result != 'skipped' || needs.history.result != 'skipped')");
  });

  it('the session that writes has no web, the one that searches has no data file', () => {
    expect(String(step('heroes', 'Write the opening texts (Claude)').with?.claude_args)).not.toMatch(/Web/);
    expect(String(step('sources', 'Find the sources (Claude)').with?.claude_args)).not.toContain('trackers/');
    expect(String(step('history', 'Find the pages (Claude)').with?.claude_args)).toContain('Edit(/.sections/history.json),WebSearch,WebFetch');
  });

  it('is the only workflow that runs the script', () => {
    expect(readdirSync(WF).filter((f) => /scripts\/sections\/cli\.ts/.test(text(f)))).toEqual(['sections-refresh.yml']);
  });

  it('messages only the private ops chat', () => {
    const s = step('notify-failure', 'Alert the ops chat');
    expect(s.env?.TELEGRAM_ALERT_CHAT_ID).toBe('${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(s.run).toContain('ops-alert.sh');
  });
});
