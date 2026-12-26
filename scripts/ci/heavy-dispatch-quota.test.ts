import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decideDispatch, newestQuota, nextNightly, quotaReserve, recordQuota, QUOTA_RESERVE_UTILIZATION } from './heavy-dispatch';

const at = (iso: string) => new Date(iso);
const q = (utilization: number | null, resetsAt: string, observedAt = '2026-12-18T09:00:00Z', level = 'warn') =>
  ({ observedAt, utilization, rateLimitType: 'seven_day', resetsAt, level });

describe('quota reserve for the nightly', () => {
  it('next nightly is today at 14:00 UTC before it, tomorrow after it', () => {
    expect(nextNightly(at('2026-12-18T10:00:00Z')).toISOString()).toBe('2026-12-18T14:00:00.000Z');
    expect(nextNightly(at('2026-12-18T15:00:00Z')).toISOString()).toBe('2026-12-19T14:00:00.000Z');
  });
  it('holds back at 90 % when the week resets only after the next nightly (a Friday)', () => {
    const r = quotaReserve(q(0.91, '2026-12-21T02:00:00Z'), at('2026-12-18T10:00:00Z'));
    expect(r).toMatchObject({ reserve: true, exhausted: false });
  });
  it('spends freely when the window resets before the next nightly (Sunday evening of 20 Dec)', () => {
    expect(quotaReserve(q(0.9, '2026-12-21T02:00:00Z', '2026-12-20T14:33:00Z'), at('2026-12-20T20:00:00Z')).reserve).toBe(false);
  });
  it('ignores a reading under the reserve, an old one, or one whose window already reset', () => {
    const now = at('2026-12-18T10:00:00Z');
    expect(quotaReserve(q(QUOTA_RESERVE_UTILIZATION - 0.01, '2026-12-21T02:00:00Z'), now).reserve).toBe(false);
    expect(quotaReserve(q(0.95, '2026-12-21T02:00:00Z', '2026-12-17T09:00:00Z'), now).reserve).toBe(false);
    expect(quotaReserve(q(0.95, '2026-12-18T02:00:00Z'), now).reserve).toBe(false);
    expect(quotaReserve(undefined, now).reserve).toBe(false);
  });
  it('a cut-off session stops every dispatch until the reset', () => {
    expect(quotaReserve(q(null, '2026-12-21T02:00:00Z', '2026-12-18T09:00:00Z', 'rejected'), at('2026-12-18T10:00:00Z'))).toMatchObject({ reserve: true, exhausted: true });
  });
  it('under the reserve, only a high candidate dispatches, and not within 180 min of the last scan', () => {
    const now = at('2026-12-18T10:00:00Z');
    const quota = q(0.92, '2026-12-21T02:00:00Z');
    const low = [{ score: 0.5 }];
    const high = [{ score: 0.9 }];
    expect(decideDispatch({ waiting: low, runs: [], now, quota, lastHeavyScan: '2026-12-18T05:00:00Z' })).toMatchObject({ dispatch: false, reason: 'quota-reserve' });
    expect(decideDispatch({ waiting: high, runs: [], now, quota, lastHeavyScan: '2026-12-18T08:30:00Z' })).toMatchObject({ dispatch: false, reason: 'min-interval' });
    expect(decideDispatch({ waiting: high, runs: [], now, quota, lastHeavyScan: '2026-12-18T06:30:00Z' })).toMatchObject({ dispatch: true, reason: 'high' });
    // Without the reserve the high candidate goes after 60 min.
    expect(decideDispatch({ waiting: high, runs: [], now, lastHeavyScan: '2026-12-18T08:30:00Z' })).toMatchObject({ dispatch: true });
  });
  it('with the other account, a cut-off plan still lets a high candidate through every 6 h', () => {
    const now = at('2026-12-18T20:00:00Z');
    const quota = q(null, '2026-12-21T02:00:00Z', '2026-12-18T19:00:00Z', 'rejected');
    const high = [{ score: 0.9 }];
    const base = { waiting: high, runs: [], now, quota, lastHeavyScan: '2026-12-18T13:30:00Z' };
    expect(decideDispatch(base)).toMatchObject({ dispatch: false, reason: 'quota-reserve' });
    expect(decideDispatch({ ...base, fallback: true })).toMatchObject({ dispatch: true, reason: 'high' });
    expect(decideDispatch({ ...base, fallback: true, waiting: [{ score: 0.5 }] })).toMatchObject({ dispatch: false, reason: 'quota-reserve' });
    expect(decideDispatch({ ...base, fallback: true, lastHeavyScan: '2026-12-18T14:30:00Z' })).toMatchObject({ dispatch: false, reason: 'min-interval' });
    // A fallback scan that failed counts; the schedule run, which never uses the other account, does not.
    const failed = (event: string) => [{ status: 'completed', conclusion: 'failure', event, created_at: '2026-12-18T18:23:00Z' }];
    expect(decideDispatch({ ...base, fallback: true, runs: failed('workflow_dispatch') as never })).toMatchObject({ dispatch: false, reason: 'min-interval' });
    expect(decideDispatch({ ...base, fallback: true, runs: failed('schedule') as never })).toMatchObject({ dispatch: true });
  });
  it('takes the newest reading and records one into heavy-state.json', () => {
    expect(newestQuota([q(0.8, 'x', '2026-12-18T01:00:00Z'), undefined, q(0.9, 'y', '2026-12-18T05:00:00Z')])?.utilization).toBe(0.9);
    const dir = mkdtempSync(join(tmpdir(), 'hq-'));
    const state = join(dir, 'heavy-state.json');
    const reading = join(dir, 'reading.json');
    writeFileSync(state, JSON.stringify({ lastHeavyScan: '2026-12-18T05:00:00Z', seen: {} }));
    writeFileSync(reading, JSON.stringify({ ...q(0.91, '2026-12-21T02:00:00Z'), source: 'heavy-triage', status: 'allowed_warning', overageStatus: null }));
    expect(recordQuota(state, reading)).toMatch(/recorded warn 91%/);
    const out = JSON.parse(readFileSync(state, 'utf8'));
    expect(out.lastHeavyScan).toBe('2026-12-18T05:00:00Z');
    expect(out.quota).toMatchObject({ utilization: 0.91, rateLimitType: 'seven_day' });
    writeFileSync(reading, JSON.stringify({ level: 'unknown', observedAt: 'x' }));
    expect(recordQuota(state, reading)).toBe('no quota reading to record');
  });
});
