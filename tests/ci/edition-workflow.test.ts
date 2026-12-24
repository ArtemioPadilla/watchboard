/**
 * edition.yml (plan 1.2): one edition a day, one writer of public/_edition/
 * and of ontology/threads.json (plan 5.2), and a session that can fail without costing the edition.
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
    const order = ['Follow the storylines', 'Choose the stories', 'Translate and explain (Claude)', "Confine the agent's writes", 'Judge the texts and write the edition', 'Commit the edition and the storylines', 'Trigger deploy'].map(at);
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
    expect(step('Judge the texts and write the edition').if).toBe("steps.plan.outputs.skip != 'true'");
  });

  it('follows the storylines every day, with an edition or without, and never at its cost', () => {
    expect(step('Follow the storylines')['continue-on-error']).toBe(true);
    expect(step('Follow the storylines').run).toContain('scripts/ontology/build-threads.ts');
    expect(steps.find((s) => s.if === "steps.storylines.outcome == 'failure'")?.run).toContain('git checkout -- ontology/threads.json');
    const commit = step('Commit the edition and the storylines');
    expect(commit.if).toBeUndefined();
    expect(commit.run).toMatch(/^git add ontology\/threads\.json$/m);
    expect(commit.run).toContain('if [ -f "public/_edition/$DATE.json" ]');
    const others = readdirSync(WF).filter((f) => f.endsWith('.yml') && f !== 'edition.yml' && /build-threads\.ts|git add[^\n]*ontology\/threads/.test(text(f)));
    expect(others).toEqual([]);
  });

  it('messages only the private ops chat', () => {
    for (const s of steps.filter((x) => x.run?.includes('ops-alert.sh'))) expect(s.env?.TELEGRAM_ALERT_CHAT_ID).toBe('${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(steps.some((s) => s.if === 'failure() || cancelled()' && s.run?.includes('ops-alert.sh'))).toBe(true);
  });

  it('is the only workflow that runs the edition script or stages public/_edition/', () => {
    const others = readdirSync(WF).filter((f) => f.endsWith('.yml') && f !== 'edition.yml' && /scripts\/edition\/cli\.ts|git add[^\n]*(?:_edition|public\/?(?:\s|$))/.test(text(f)));
    expect(others).toEqual([]);
    expect(step('Commit the edition and the storylines').run).toContain('git add "public/_edition/$DATE.json"');
  });
});
