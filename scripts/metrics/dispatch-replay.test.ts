import { describe, expect, it } from 'vitest';
import { replayDispatch } from './dispatch-replay';
import { DISPATCH_POLICY, decideDispatch, MAX_DISPATCHES_PER_24H } from '../ci/heavy-dispatch';

const T0 = Date.parse('2026-12-10T08:00:00Z');
const min = (m: number) => T0 + m * 60_000;

describe('dispatch replay', () => {
  it('a strong candidate is triaged at the next light scan when nothing ran before; a moderate one waits for the pending interval', () => {
    const r = replayDispatch([{ at: min(1), score: 0.9 }], T0, min(120));
    expect(r.triaged).toBe(1);
    expect(r.strongP50).toBe(17); // queued 08:01, light scan 08:15, poll 3 min later
    const m = replayDispatch([{ at: min(1), score: 0.5 }, { at: min(70), score: 0.5 }], T0, min(400));
    expect(m.triaged).toBe(2);
    expect(m.dispatchesPerDay).toBeGreaterThan(0);
  });

  it('never dispatches more than the daily cap, and reports what blocked a strong candidate', () => {
    const many = Array.from({ length: 96 }, (_, i) => ({ at: min(i * 15 + 1), score: 0.95 }));
    const r = replayDispatch(many, T0, min(24 * 60));
    expect(r.dispatchesPerDay).toBeLessThanOrEqual(MAX_DISPATCHES_PER_24H);
    expect(Object.keys(r.blocked).length).toBeGreaterThan(0);
  });

  it('decideDispatch reads the policy it is given, the constants by default', () => {
    const now = new Date(min(600));
    // MAX_DISPATCHES_PER_WINDOW (4 since 2026-12-20) dispatched runs in the last 6 h.
    const runs = Array.from({ length: DISPATCH_POLICY.maxPerWindow }, (_, i) => ({ status: 'completed', conclusion: 'success', created_at: new Date(min(380 + i * 45)).toISOString(), event: 'workflow_dispatch', actor: { login: 'github-actions[bot]' } }));
    const input = { waiting: [{ score: 0.9 }], lastHeavyScan: new Date(min(520)).toISOString(), runs, now };
    expect(decideDispatch(input)).toMatchObject({ dispatch: false, reason: 'window-cap' });
    expect(decideDispatch({ ...input, policy: { ...DISPATCH_POLICY, maxPerWindow: DISPATCH_POLICY.maxPerWindow + 1 } })).toMatchObject({ dispatch: true, reason: 'high' });
  });
});
