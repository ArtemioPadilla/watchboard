import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeGate, evaluateGate, GATE_THRESHOLDS } from './decider-gate';

const MODEL = 'StrandsAgents/strands-decider-E2B-gemma4-v2-2611';
const REV = 'eca68159a790d1e7ff93559d166dc3fbe24d5975';

/** A shadow file with `days` identical days of comparison counts. */
function file(days: number, v: { n: number; kwRight: number; bRight: number; droppedHeavyAgreed: number; droppedHeavyDisagreed: number }, extra: Record<string, unknown> = {}) {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < days; i++) out[`2026-12-${String(i + 1).padStart(2, '0')}`] = { runs: 4, candidates: 300, asked: 250, vsHeavy: v };
  return { version: 1, model: MODEL, revision: REV, lastWindowEnd: null, days: { ...out, ...extra } };
}

// Per day: 40 triaged, keywords right 12 (30 %), policy B right 20 (50 %): +20 pp; 10 drops, 0 missed.
const GOOD = { n: 40, kwRight: 12, bRight: 20, droppedHeavyAgreed: 10, droppedHeavyDisagreed: 0 };

describe('evaluateGate', () => {
  it('opens with 7 days, a 20 pp lift and 70 drops of which none was missed', () => {
    const g = evaluateGate(file(7, GOOD), { model: MODEL, revision: REV });
    expect(g).toMatchObject({ open: true, days: 7, n: 280, drops: 70, missRate: 0, reasons: [] });
    expect(g.liftPp).toBeCloseTo(20);
    expect(describeGate(g)).toMatch(/^gate OPEN/);
  });

  it('stays closed with fewer than 7 days of data, whatever the numbers', () => {
    const g = evaluateGate(file(6, GOOD));
    expect(g.open).toBe(false);
    expect(g.reasons).toEqual(['6 of 7 days with data']);
  });

  it('does not count a day on which the heavy scan triaged nothing', () => {
    const g = evaluateGate(file(6, GOOD, { '2026-12-20': { vsHeavy: { n: 0, kwRight: 0, bRight: 0, droppedHeavyAgreed: 0, droppedHeavyDisagreed: 0 } } }));
    expect(g.days).toBe(6);
    expect(g.open).toBe(false);
  });

  it('needs policy B at least 15 points above the keywords, summed over the days', () => {
    // 12 → 17 of 40 is +12.5 pp.
    const g = evaluateGate(file(7, { ...GOOD, bRight: 17 }));
    expect(g.open).toBe(false);
    expect(g.reasons.join()).toMatch(/lift 12\.5 pp < 15 pp/);
    // Exactly 15 opens.
    expect(evaluateGate(file(7, { ...GOOD, bRight: 18 })).open).toBe(true);
  });

  it('closes when the heavy scan used 5 % or more of what policy B dropped', () => {
    // 1 missed of 20 per day = 5 %.
    const g = evaluateGate(file(7, { ...GOOD, droppedHeavyAgreed: 19, droppedHeavyDisagreed: 1 }));
    expect(g.missRate).toBeCloseTo(0.05);
    expect(g.open).toBe(false);
    expect(g.reasons.join()).toMatch(/the heavy scan used 5\.0 % ≥ 5 %/);
    // 1 of 25 = 4 % is fine.
    expect(evaluateGate(file(7, { ...GOOD, droppedHeavyAgreed: 24, droppedHeavyDisagreed: 1 })).open).toBe(true);
  });

  it('needs at least 30 measured drops: a clean record of four proves nothing', () => {
    const g = evaluateGate(file(7, { ...GOOD, droppedHeavyAgreed: 4 }));
    expect(g.drops).toBe(28);
    expect(g.open).toBe(false);
    expect(g.reasons).toEqual(['28 of 30 measured drops']);
  });

  it('closes when the shadow measured another model or revision', () => {
    expect(evaluateGate(file(7, GOOD), { model: 'someone/else' }).open).toBe(false);
    const g = evaluateGate(file(7, GOOD), { model: MODEL, revision: 'f'.repeat(40) });
    expect(g.open).toBe(false);
    expect(g.reasons.join()).toMatch(/revision eca68159a790, not ffffffffffff/);
  });

  it('closes on a missing, empty or malformed file', () => {
    for (const f of [null, undefined, 'x', {}, { days: null }]) expect(evaluateGate(f).open).toBe(false);
    const g = evaluateGate({ days: { d: { vsHeavy: { n: 'lots' } } } });
    expect(g).toMatchObject({ open: false, days: 0, n: 0, liftPp: null, missRate: null });
  });

  it('pins the thresholds the proposal names', () => {
    expect(GATE_THRESHOLDS).toEqual({ minDays: 7, minLiftPp: 15, maxMissRate: 0.05, minDrops: 30 });
  });

  it('reads the committed shadow file without throwing', () => {
    const real = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public/_metrics/decider-shadow.json'), 'utf8'));
    const g = evaluateGate(real, { model: MODEL, revision: REV });
    expect(g.n).toBeGreaterThan(0);
    expect(typeof describeGate(g)).toBe('string');
  });
});
