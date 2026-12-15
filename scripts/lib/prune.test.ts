import { describe, it, expect } from 'vitest';
import {
  PRUNE_EVENT_DAYS,
  PRUNE_QUIET_RUNS,
  evaluateTracker,
  lastEventDate,
  pruneFreezeMarker,
  rankCandidates,
  type PruneInput,
} from './prune';

const NOW = new Date('2026-12-08T12:00:00Z');

const input = (over: Partial<PruneInput> = {}): PruneInput => ({
  slug: 't',
  name: 'T',
  status: 'active',
  temporal: 'live',
  startDate: '2026-01-01',
  hasUpdatePolicy: false,
  eventFiles: ['2026-12-01.json'],
  digests: [],
  consecutiveQuietRuns: 0,
  ...over,
});

describe('lastEventDate', () => {
  it('takes the newest daily partition', () => {
    expect(lastEventDate(['2026-09-01.json', '2026-10-02.json', 'notes.txt', '2026-13-99.json'], undefined)).toEqual({
      date: '2026-10-02',
      source: 'partition',
    });
  });

  it('uses digests that name the timeline or events, for trackers without partitions', () => {
    const digests = [
      { date: '2026-11-30', sectionsUpdated: ['meta'] },
      { date: '2026-10-03', sectionsUpdated: ['timeline', 'kpis'] },
      { date: '2026-09-01T10:00:00Z', sectionsUpdated: ['events'] },
    ];
    expect(lastEventDate([], digests)).toEqual({ date: '2026-10-03', source: 'digest' });
  });

  it('returns null when there is no evidence', () => {
    expect(lastEventDate([], undefined)).toEqual({ date: null, source: null });
    expect(lastEventDate([], [{ date: '2026-11-01', sectionsUpdated: ['kpis'] }])).toEqual({ date: null, source: null });
  });
});

describe('evaluateTracker', () => {
  it('judges trackers without an updatePolicy (the old job skipped them all)', () => {
    // russia-biolab-incident-2026 before E7-01: no policy, 72 quiet runs.
    const v = evaluateTracker(input({ consecutiveQuietRuns: 72, hasUpdatePolicy: false }), NOW);
    expect(v.candidate).toBe(true);
    expect(v.reasons).toEqual(['72 consecutive quiet runs']);
  });

  it(`flags ${PRUNE_QUIET_RUNS}+ quiet runs regardless of escalation length`, () => {
    // Old threshold was escalation.length + 4 = 12 for a 8-step ladder.
    expect(evaluateTracker(input({ consecutiveQuietRuns: PRUNE_QUIET_RUNS, hasUpdatePolicy: true }), NOW).candidate).toBe(true);
    expect(evaluateTracker(input({ consecutiveQuietRuns: PRUNE_QUIET_RUNS - 1 }), NOW).candidate).toBe(false);
  });

  it(`flags ${PRUNE_EVENT_DAYS}+ days without an event`, () => {
    const at = (d: string) => evaluateTracker(input({ eventFiles: [`${d}.json`] }), NOW);
    expect(at('2026-10-24').daysSinceEvent).toBe(45);
    expect(at('2026-10-24').candidate).toBe(true);
    expect(at('2026-10-25').candidate).toBe(false);
    expect(at('2026-10-24').reasons[0]).toMatch(/^no event in 45 days \(last 2026-10-24, from partition\)$/);
  });

  it('flags an old tracker with no dated event at all, but not a new one', () => {
    const none = { eventFiles: [], digests: undefined };
    expect(evaluateTracker(input({ ...none, startDate: '2026-08-26' }), NOW).reasons).toEqual([
      'no dated event on record (started 2026-08-26)',
    ]);
    expect(evaluateTracker(input({ ...none, startDate: '2026-11-30' }), NOW).candidate).toBe(false);
    expect(evaluateTracker(input({ ...none, startDate: undefined }), NOW).candidate).toBe(false);
  });

  it('skips historical, archived and draft trackers', () => {
    const stale = { eventFiles: ['2020-01-01.json'], consecutiveQuietRuns: 50 };
    expect(evaluateTracker(input({ ...stale, temporal: 'historical' }), NOW)).toMatchObject({ candidate: false, skipped: 'historical' });
    expect(evaluateTracker(input({ ...stale, status: 'archived' }), NOW)).toMatchObject({ candidate: false, skipped: 'status archived' });
    expect(evaluateTracker(input({ ...stale, status: 'draft' }), NOW)).toMatchObject({ candidate: false, skipped: 'status draft' });
  });

  it('judges archived trackers only when auditing', () => {
    const v = evaluateTracker(input({ status: 'archived', consecutiveQuietRuns: 36 }), NOW, { includeArchived: true });
    expect(v.candidate).toBe(true);
    expect(evaluateTracker(input({ status: 'draft', consecutiveQuietRuns: 36 }), NOW, { includeArchived: true }).skipped).toBe('status draft');
  });
});

describe('rankCandidates', () => {
  it('puts the most dormant first and drops non-candidates', () => {
    const vs = [
      evaluateTracker(input({ slug: 'quiet', consecutiveQuietRuns: 20 }), NOW),
      evaluateTracker(input({ slug: 'old', eventFiles: ['2026-09-01.json'] }), NOW),
      evaluateTracker(input({ slug: 'none', eventFiles: [], startDate: '2026-01-01' }), NOW),
      evaluateTracker(input({ slug: 'fine' }), NOW),
    ];
    expect(rankCandidates(vs).map(v => v.slug)).toEqual(['none', 'old', 'quiet']);
  });
});

describe('freezing instead of filing', () => {
  const stale = { eventFiles: ['2026-09-01.json'], consecutiveQuietRuns: 11 };

  it('does not judge a tracker that is already frozen', () => {
    expect(evaluateTracker(input({ ...stale, frozenSince: '2026-11-01' }), NOW)).toMatchObject({
      candidate: false,
      skipped: 'frozen since 2026-11-01',
    });
  });

  it('gives a thawed tracker 30 days before it can be frozen again', () => {
    expect(evaluateTracker(input({ ...stale, thawedAt: '2026-11-20T03:00:00Z' }), NOW)).toMatchObject({
      candidate: false,
      skipped: 'thawed 18 day(s) ago (grace 30 days)',
    });
    expect(evaluateTracker(input({ ...stale, thawedAt: '2026-11-01T03:00:00Z' }), NOW).candidate).toBe(true);
  });

  it('dates the marker today and carries the evidence as its reason', () => {
    const v = evaluateTracker(input(stale), NOW);
    expect(pruneFreezeMarker(v, NOW)).toEqual({
      since: '2026-12-08',
      reason: 'Prune: no event in 98 days (last 2026-09-01, from partition); 11 consecutive quiet runs',
    });
  });
});
