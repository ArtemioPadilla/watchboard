import { describe, it, expect } from 'vitest';
import { cronMatches, decideSkip, nextFire, parseCron, previousFire, schedulerMarker, type DispatchedRun } from './schedule-guard';

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
const run = (createdAt: string, cron: string | null, conclusion: string | null = 'success', title = 'Translate Tracker Data'): DispatchedRun => ({
  created_at: createdAt,
  display_title: cron ? `${title} ${schedulerMarker(cron)}` : title,
  conclusion,
});

describe('cron matching', () => {
  it('reads lists, steps and weekdays', () => {
    const c = parseCron('0 22 * * 1,5,6');
    expect(cronMatches(c, at('2026-12-21T22:00:00Z'))).toBe(true); // Monday
    expect(cronMatches(c, at('2026-12-22T22:00:00Z'))).toBe(false); // Tuesday
    expect(cronMatches(c, at('2026-12-26T22:00:00Z'))).toBe(true); // Saturday
    const every3 = parseCron('23 */3 * * *');
    expect(cronMatches(every3, at('2026-12-21T06:23:00Z'))).toBe(true);
    expect(cronMatches(every3, at('2026-12-21T07:23:00Z'))).toBe(false);
    expect(cronMatches(parseCron('0 6 * * 7'), at('2026-12-20T06:00:00Z'))).toBe(true); // 7 = Sunday
  });

  it('rejects what it cannot read', () => {
    expect(() => parseCron('0 22 * *')).toThrow();
    expect(() => parseCron('0 25 * * *')).toThrow();
    expect(() => parseCron('@daily x y z w')).toThrow();
  });

  it('finds the previous and next fire times', () => {
    expect(iso(previousFire('0 22 * * 0', at('2026-12-21T05:10:00Z'))!)).toBe('2026-12-20T22:00:00Z');
    expect(iso(previousFire('41 5 * * *', at('2026-12-21T05:41:30Z'))!)).toBe('2026-12-21T05:41:00Z');
    expect(iso(nextFire('41 5 * * *', at('2026-12-21T05:41:00Z'))!)).toBe('2026-12-22T05:41:00Z');
    expect(iso(nextFire('23 */3 * * *', at('2026-12-21T06:15:00Z'))!)).toBe('2026-12-21T06:23:00Z');
  });
});

describe('decideSkip', () => {
  const sunday = '0 22 * * 0';

  it('never skips a run that is not a schedule run', () => {
    expect(decideSkip({ event: 'workflow_dispatch', schedule: '', runs: [], now: Date.now() }).skip).toBe(false);
    expect(decideSkip({ event: 'push', schedule: '', runs: null, now: Date.now() }).skip).toBe(false);
  });

  it('skips a late schedule run when the Worker dispatched the same cron 15 min early', () => {
    const d = decideSkip({ event: 'schedule', schedule: sunday, runs: [run('2026-12-20T21:45:04Z', sunday, null)], now: at('2026-12-21T04:30:00Z') });
    expect(d.skip).toBe(true);
    expect(d.reason).toContain('already ran this slot');
  });

  it('counts a dispatched run that failed: the fallback is for a missing dispatch, not a retry', () => {
    expect(decideSkip({ event: 'schedule', schedule: sunday, runs: [run('2026-12-20T21:45:04Z', sunday, 'failure')], now: at('2026-12-20T23:00:00Z') }).skip).toBe(true);
  });

  it('runs when the dispatched run was cancelled or skipped', () => {
    for (const c of ['cancelled', 'skipped']) {
      expect(decideSkip({ event: 'schedule', schedule: sunday, runs: [run('2026-12-20T21:45:04Z', sunday, c)], now: at('2026-12-20T23:00:00Z') }).skip).toBe(false);
    }
  });

  it("ignores a human's dispatch (no marker) and another cron's marker", () => {
    const d = decideSkip({
      event: 'schedule',
      schedule: sunday,
      runs: [run('2026-12-20T21:30:00Z', null), run('2026-12-20T21:45:00Z', '0 22 * * 1,5,6')],
      now: at('2026-12-20T22:20:00Z'),
    });
    expect(d.skip).toBe(false);
    expect(d.warning).toContain('external scheduler');
  });

  it("does not take last week's (or yesterday's) dispatch for this slot", () => {
    const daily = '41 5 * * *';
    expect(decideSkip({ event: 'schedule', schedule: daily, runs: [run('2026-12-20T05:30:00Z', daily)], now: at('2026-12-21T09:00:00Z') }).skip).toBe(false);
    expect(decideSkip({ event: 'schedule', schedule: sunday, runs: [run('2026-12-13T21:45:00Z', sunday)], now: at('2026-12-20T22:05:00Z') }).skip).toBe(false);
  });

  it('runs, with a warning, when the dispatched runs could not be listed', () => {
    const d = decideSkip({ event: 'schedule', schedule: sunday, runs: null, now: at('2026-12-20T22:05:00Z') });
    expect(d.skip).toBe(false);
    expect(d.warning).toBeTruthy();
  });

  it('runs when the cron cannot be read', () => {
    expect(decideSkip({ event: 'schedule', schedule: 'nonsense', runs: [], now: Date.now() }).skip).toBe(false);
  });
});
