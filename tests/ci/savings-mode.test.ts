/**
 * Savings mode (scripts/ci/savings-mode.ts): one switch, SAVINGS_MODE, lowers
 * the nightly's cap, the pulse's pulls, the nightly's research and the
 * heavy-scan dispatches. Variables a person set still win.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  SAVINGS_DISPATCH, SAVINGS_MAX_FETCHES, SAVINGS_MAX_SEARCHES, SAVINGS_MODE_DEFAULT, SAVINGS_NIGHTLY_MAX, SAVINGS_PULSE_MAX,
  limitLines, researchText, savingsMode,
} from '../../scripts/ci/savings-mode';
import { DISPATCH_POLICY, decideDispatch, dispatchPolicyFor, guardHeavyRun } from '../../scripts/ci/heavy-dispatch';
import { NIGHTLY_MAX_TRACKERS_DEFAULT } from '../../scripts/lib/nightly-order';
import { PULSE_MAX_PER_NIGHT_DEFAULT } from '../../scripts/self-heal/pulse';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');
const NOW = new Date('2026-12-28T12:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const HIGH = { score: 0.9 };
const MODERATE = { score: 0.5 };
const bot = (min: number) => ({ status: 'completed', conclusion: 'success', event: 'workflow_dispatch', created_at: ago(min), actor: { login: 'github-actions[bot]' } });

describe('the switch', () => {
  it('reads on / off whatever the case; anything else is the default', () => {
    expect(savingsMode({ SAVINGS_MODE: 'on' })).toBe(true);
    expect(savingsMode({ SAVINGS_MODE: ' OFF ' })).toBe(false);
    for (const v of [undefined, '', 'maybe']) expect(savingsMode({ SAVINGS_MODE: v })).toBe(SAVINGS_MODE_DEFAULT);
  });

  it('the CLI prints what each step reads', () => {
    const run = (mode: string, v: string) =>
      spawnSync('npx', ['tsx', 'scripts/ci/savings-mode.ts', mode], { encoding: 'utf8', env: { ...process.env, SAVINGS_MODE: v } });
    expect(run('limits', 'on').stdout).toBe(`nightly_max=${SAVINGS_NIGHTLY_MAX}\npulse_max=${SAVINGS_PULSE_MAX}\n`);
    expect(run('limits', 'off').stdout).toBe('');
    expect(run('research', 'on').stdout).toBe(researchText(true));
    expect(run('nope', 'on').status).toBe(2);
  }, 60_000);
});

describe('the numbers', () => {
  it('are lower than the defaults they replace', () => {
    expect(SAVINGS_NIGHTLY_MAX).toBeLessThan(NIGHTLY_MAX_TRACKERS_DEFAULT);
    expect(SAVINGS_PULSE_MAX).toBeLessThan(PULSE_MAX_PER_NIGHT_DEFAULT);
    expect(SAVINGS_DISPATCH.maxPer24h).toBeLessThan(DISPATCH_POLICY.maxPer24h);
    expect(SAVINGS_DISPATCH.maxPerWindow).toBeLessThan(DISPATCH_POLICY.maxPerWindow);
    expect(limitLines(false)).toBe('');
  });

  it('the research ceiling leaves room for the prompt\'s own minimum', () => {
    const prompt = wf('update-data.yml');
    const min = (re: RegExp) => Number(prompt.match(re)![1]);
    expect(SAVINGS_MAX_SEARCHES).toBeGreaterThan(min(/Run at least (\d+) WebSearch queries/));
    expect(SAVINGS_MAX_FETCHES).toBeGreaterThan(min(/WebFetch at least (\d+) candidate articles/));
    expect(researchText(true)).toContain(`at most ${SAVINGS_MAX_SEARCHES} WebSearch and ${SAVINGS_MAX_FETCHES} WebFetch`);
    // set-output-file.sh refuses an empty file: off still prints a line.
    expect(researchText(false).trim()).not.toBe('');
  });
});

describe('the heavy scan', () => {
  const on = dispatchPolicyFor({ SAVINGS_MODE: 'on' });
  const off = dispatchPolicyFor({ SAVINGS_MODE: 'off' });

  it('off is the policy as it was', () => {
    expect(off).toEqual(DISPATCH_POLICY);
  });

  it('on waits 3 h for a strong candidate and 5 h for the rest, two per 6 h and six a day', () => {
    const at = (min: number, waiting: Array<{ score: number }>, policy = on) => decideDispatch({ waiting, lastHeavyScan: ago(min), runs: [], now: NOW, policy });
    expect(at(179, [HIGH])).toMatchObject({ dispatch: false, reason: 'min-interval' });
    expect(at(180, [HIGH])).toMatchObject({ dispatch: true, reason: 'high' });
    expect(at(299, [MODERATE])).toMatchObject({ dispatch: false, reason: 'min-interval' });
    expect(at(300, [MODERATE])).toMatchObject({ dispatch: true, reason: 'pending' });
    expect(at(179, [HIGH], off)).toMatchObject({ dispatch: true });
    expect(decideDispatch({ waiting: [HIGH], runs: [bot(200), bot(350)], now: NOW, policy: on })).toMatchObject({ reason: 'window-cap' });
    expect(decideDispatch({ waiting: [HIGH], runs: [400, 500, 700, 800, 1000, 1200].map(bot), now: NOW, policy: on })).toMatchObject({ reason: 'daily-cap' });
  });

  it('the guard uses the same intervals, and the 6 h schedule can still run on its own', () => {
    const skip = (event: string, reason: string, min: number) => guardHeavyRun({ event, reason, lastHeavyScan: ago(min), now: NOW, policy: on }).skip;
    expect(skip('workflow_dispatch', 'high', 179)).toBe(true);
    expect(skip('workflow_dispatch', 'high', 180)).toBe(false);
    expect(skip('schedule', '', 299)).toBe(true);
    expect(skip('schedule', '', 300)).toBe(false);
    expect(skip('workflow_dispatch', '', 1)).toBe(false);
    expect(on.pendingMinIntervalMin).toBeLessThan(6 * 60);
  });
});

describe('the workflows', () => {
  it('pass the variable to every step that reads it', () => {
    for (const [file, command] of [
      ['light-scan.yml', 'heavy-dispatch.ts dispatch'],
      ['hourly-scan.yml', 'heavy-dispatch.ts guard'],
      ['update-data.yml', 'savings-mode.ts limits'],
      ['update-data.yml', 'savings-mode.ts research'],
    ]) {
      const step = wf(file).split(/\n\s+- name: /).find((s) => s.includes(`npx tsx scripts/ci/${command}`));
      expect(step, `${file}: ${command}`).toContain('SAVINGS_MODE: ${{ vars.SAVINGS_MODE }}');
    }
  });

  it('a cap a person set wins, and the prompt carries the ceiling', () => {
    const s = wf('update-data.yml');
    expect(s).toContain('NIGHTLY_MAX_TRACKERS: ${{ vars.NIGHTLY_MAX_TRACKERS || steps.savings.outputs.nightly_max }}');
    expect(s).toContain('PULSE_MAX_PER_NIGHT: ${{ vars.PULSE_MAX_PER_NIGHT || steps.savings.outputs.pulse_max }}');
    expect(s.indexOf('id: savings')).toBeLessThan(s.indexOf('id: resolve\n'));
    expect(s).toContain('${{ steps.ctx.outputs.research }}');
  });
});
