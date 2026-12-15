import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { computeRelevanceScore, sortByRelevance, sortByActivity, snapshotTime, ACTIVITY_WEIGHT, INTEREST_BONUS } from './relevance';

const NOW = new Date().toISOString();

describe('computeRelevanceScore', () => {
  // Freshness decays with the wall clock; on a slow runner the few ms between
  // NOW and the call moved the score past the 5-decimal tolerance.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
  afterEach(() => { vi.useRealTimers(); });
  it('uses the activity index for the editorial block when present', () => {
    const withActivity = computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, activityScore: 100 });
    const legacyMax = computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, recentEventCount: 10, avgSourceTier: 1, sectionsUpdatedCount: 5 });
    expect(withActivity).toBeCloseTo(100 * ACTIVITY_WEIGHT + 15, 5);
    expect(legacyMax).toBeCloseTo(30 + 15, 5);
    // Activity beats the legacy inputs when both are given.
    const both = computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, activityScore: 0, recentEventCount: 10, avgSourceTier: 1, sectionsUpdatedCount: 5 });
    expect(both).toBeCloseTo(15, 5);
  });
  it('keeps breaking and followed above any activity', () => {
    const breaking = computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, isBreaking: true, activityScore: 0 });
    const busy = computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, activityScore: 100 });
    expect(breaking).toBeGreaterThan(busy);
    const followed = computeRelevanceScore({ lastUpdated: NOW, isFollowed: true, activityScore: 40 });
    const unfollowed = computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, activityScore: 80 });
    expect(followed).toBeGreaterThan(unfollowed);
  });
  it('ignores a non-finite activity score', () => {
    expect(computeRelevanceScore({ lastUpdated: NOW, isFollowed: false, activityScore: NaN, recentEventCount: 10, avgSourceTier: 1, sectionsUpdatedCount: 5 })).toBeCloseTo(45, 5);
  });
});

describe('sorting', () => {
  const t = (slug: string, score: number | undefined, lastUpdated = NOW) => ({ slug, lastUpdated, activity: score === undefined ? undefined : { score } });
  it('sortByActivity orders by score then recency and tolerates missing scores', () => {
    const old = new Date(Date.now() - 86_400_000).toISOString();
    const out = sortByActivity([t('a', 10), t('b', undefined), t('c', 50, old), t('d', 50)]);
    expect(out.map(x => x.slug)).toEqual(['d', 'c', 'a', 'b']);
  });
  it('sortByRelevance folds activity in', () => {
    const out = sortByRelevance([t('low', 5), t('high', 95)], []);
    expect(out[0].slug).toBe('high');
  });
});

describe('interests', () => {
  const base = { lastUpdated: NOW, isFollowed: false, activityScore: 50 };
  it('adds INTEREST_BONUS only on a match', () => {
    expect(INTEREST_BONUS).toBe(10);
    expect(computeRelevanceScore({ ...base, matchesInterest: true }) - computeRelevanceScore(base))
      .toBeCloseTo(INTEREST_BONUS, 5);
    expect(computeRelevanceScore({ ...base, matchesInterest: false })).toBeCloseTo(computeRelevanceScore(base), 5);
  });
  it('ranks a matching tracker above an otherwise equal one', () => {
    const a = { slug: 'a', lastUpdated: NOW, activity: { score: 50 }, domain: 'conflict' };
    const b = { slug: 'b', lastUpdated: NOW, activity: { score: 50 }, domain: 'science' };
    expect(sortByRelevance([a, b], [], { domains: ['science'], regions: [] }).map(t => t.slug)).toEqual(['b', 'a']);
  });
  it('is identical to today without interests', () => {
    const list = [
      { slug: 'a', lastUpdated: NOW, activity: { score: 10 }, domain: 'science' },
      { slug: 'b', lastUpdated: NOW, activity: { score: 90 }, domain: 'conflict' },
    ];
    expect(sortByRelevance(list, [], { domains: [], regions: [] })).toEqual(sortByRelevance(list, []));
  });
  it('keeps follow (+15) above interest (+10)', () => {
    const followed = { slug: 'f', lastUpdated: NOW, activity: { score: 50 }, domain: 'conflict' };
    const interesting = { slug: 'i', lastUpdated: NOW, activity: { score: 50 }, domain: 'science' };
    expect(sortByRelevance([interesting, followed], ['f'], { domains: ['science'], regions: [] })[0].slug).toBe('f');
  });
});

// F-02: the homepage stories are ranked on the server at build time and again
// in the browser at hydration. Recency decays with the wall clock, so the same
// pair can swap places between the two renders (React #418).
describe('reference time', () => {
  afterEach(() => { vi.useRealTimers(); });
  const BUILD = Date.parse('2026-12-07T12:00:00Z');
  const DAY = 86_400_000;
  // Fresh but quieter vs. three days old but busier: fresh wins at BUILD,
  // the busier one wins a day later once both recency terms have decayed.
  const pair = [
    { slug: 'fresh', lastUpdated: new Date(BUILD).toISOString(), activity: { score: 50 } },
    { slug: 'busy', lastUpdated: new Date(BUILD - 3 * DAY).toISOString(), activity: { score: 80 } },
  ];
  const orderAt = (wallClock: number, now?: number) => {
    vi.useFakeTimers({ now: wallClock });
    return sortByRelevance(pair, [], undefined, now).map(t => t.slug);
  };

  it('the wall-clock order really does change with time (the hazard)', () => {
    expect(orderAt(BUILD)).toEqual(['fresh', 'busy']);
    expect(orderAt(BUILD + DAY)).toEqual(['busy', 'fresh']);
  });
  it('an explicit now makes the order independent of the wall clock', () => {
    expect(orderAt(BUILD, BUILD)).toEqual(['fresh', 'busy']);
    expect(orderAt(BUILD + DAY, BUILD)).toEqual(['fresh', 'busy']);
    expect(orderAt(BUILD + 30 * DAY, BUILD)).toEqual(['fresh', 'busy']);
  });
  it('snapshotTime is the newest parseable lastUpdated, 0 when none', () => {
    expect(snapshotTime(pair)).toBe(BUILD);
    expect(snapshotTime([{ lastUpdated: 'not a date' }, { lastUpdated: '2026-01-02T00:00:00Z' }])).toBe(Date.parse('2026-01-02T00:00:00Z'));
    expect(snapshotTime([])).toBe(0);
    expect(snapshotTime([{ lastUpdated: '' }])).toBe(0);
  });
});
