/**
 * edition.yml (plan 1.2): one edition a day, one writer of public/_edition/,
 * and a session that can fail without costing the edition.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const text = (f: string) => readFileSync(join(WF, f), 'utf8');
const y = parse(text('edition.yml')) as {
  on: { schedule: { cron: string }[] };
  jobs: Record<string, { steps: { name?: string; id?: string; run?: string; uses?: string; if?: string; env?: Record<string, string>; 'continue-on-error'?: boolean }[] }>;
};
const steps = y.jobs.edition.steps;
const step = (name: string) => steps.find((s) => s.name === name)!;
const at = (name: string) => steps.findIndex((s) => s.name === name);

describe('edition.yml', () => {
  it('runs once a day, off the hour, before the Mexican morning', () => {
    expect(y.on.schedule.map((s) => s.cron)).toEqual(['43 11 * * *']);
  });

  it('chooses, asks, judges, commits and deploys, in that order', () => {
    const order = ['Choose the stories', 'Translate and explain (Claude)', "Confine the agent's writes", 'Judge the texts and write the edition', 'Commit the edition', 'Trigger deploy'].map(at);
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('a failed session does not stop the edition, and the ops chat hears of it', () => {
    expect(step('Translate and explain (Claude)')['continue-on-error']).toBe(true);
    const finish = step('Judge the texts and write the edition');
    expect(finish.if).toBe("steps.plan.outputs.skip != 'true'");
    expect(finish.run).toContain('[ ! -s .edition/raw.json ]');
    expect(finish.run).toContain('ops-alert.sh');
  });

  it('a day without enough stories alerts and writes nothing', () => {
    expect(step('Choose the stories').run).toContain('"$rc" -eq 78');
    expect(step('Alert when there are not enough stories').if).toBe("steps.plan.outputs.thin == 'true'");
    for (const n of ['Judge the texts and write the edition', 'Commit the edition']) expect(step(n).if).toBe("steps.plan.outputs.skip != 'true'");
  });

  it('messages only the private ops chat', () => {
    for (const s of steps.filter((x) => x.run?.includes('ops-alert.sh'))) expect(s.env?.TELEGRAM_ALERT_CHAT_ID).toBe('${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(steps.some((s) => s.if === 'failure()' && s.run?.includes('ops-alert.sh'))).toBe(true);
  });

  it('is the only workflow that runs the edition script or stages public/_edition/', () => {
    const others = readdirSync(WF).filter((f) => f.endsWith('.yml') && f !== 'edition.yml' && /scripts\/edition\/cli\.ts|git add[^\n]*(?:_edition|public\/?(?:\s|$))/.test(text(f)));
    expect(others).toEqual([]);
    expect(step('Commit the edition').run).toContain('git add "public/_edition/$DATE.json"');
  });
});
