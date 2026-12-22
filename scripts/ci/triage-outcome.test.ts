import { describe, expect, it } from 'vitest';
import { planProblem, triageVerdict, undecided } from './triage-outcome.js';

const plan = (over: Record<string, unknown> = {}) => JSON.stringify({
  decisions: [{ url: 'https://a.example/1', decision: 'discard', reason: 'old' }], updates: [], newTrackers: [], ...over,
});
/** What the sessions of 20-21 Dec 2026 left behind: refused before the first turn. */
const session = (status: string) => JSON.stringify([
  { type: 'system', subtype: 'init' },
  { type: 'rate_limit_event', rate_limit_info: { status, rateLimitType: 'seven_day', resetsAt: 1766973600 } },
  { type: 'result', subtype: 'success', is_error: true, num_turns: 1 },
]);

describe('triageVerdict', () => {
  it('uses a plan that is there, however the action judged the session', () => {
    expect(triageVerdict(plan(), session('allowed')).verdict).toBe('ok');
    expect(triageVerdict(plan(), null).verdict).toBe('ok');
  });

  it('does not try again while the quota window is spent, and says until when', () => {
    const out = triageVerdict(null, session('rejected'));
    expect(out.verdict).toBe('quota');
    expect(out.detail).toMatch(/spent until 20\d\d-/);
  });

  it('tries again when the session left no plan, or one nothing can read', () => {
    expect(triageVerdict(null, session('allowed')).verdict).toBe('retry');
    expect(triageVerdict(null, null).verdict).toBe('retry');
    expect(triageVerdict('{"updates": [', session('allowed')).verdict).toBe('retry');
  });
});

describe('planProblem', () => {
  it.each([
    ['', 'no plan'], ['{', 'not valid JSON'], ['[]', 'not an object'],
    [plan({ updates: undefined }), 'updates'], [plan({ decisions: [] }), 'decisions'], [plan({ decisions: undefined }), 'decisions'],
  ])('%s', (raw, problem) => { expect(planProblem(raw)).toContain(problem); });

  it('accepts a quiet scan: every candidate discarded', () => { expect(planProblem(plan())).toBeNull(); });
});

it('lists the candidates the plan does not mention, whatever the trailing slash', () => {
  expect(undecided(plan(), [{ url: 'https://a.example/1/' }, { url: 'https://a.example/2' }])).toEqual(['https://a.example/2']);
});
