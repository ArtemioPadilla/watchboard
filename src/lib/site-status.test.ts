import { describe, expect, it } from 'vitest';
import { missingDailyUpdates, peopleVisits, statusDays, statusSummary } from './site-status';

const run = (timestamp: string, pipeline = 'hourly', status = 'success') => ({ timestamp, pipeline, status });
const RUNS = [run('2026-12-22T14:43:00Z', 'nightly'), run('2026-12-22T16:00:00Z'), run('2026-12-23T01:10:00Z'), run('2026-12-23T20:55:00Z')];
const NEXT = new Date('2026-12-24T09:00:00Z');

describe('what the status page says', () => {
  it('a day whose daily update left no record is a failed day, not "all passed"', () => {
    expect(missingDailyUpdates(RUNS, NEXT)).toEqual(['2026-12-23']);
    expect(statusDays(RUNS, NEXT, 3).map((d) => d.state)).toEqual(['ok', 'missing', 'none']);
    expect(statusSummary(RUNS, NEXT)).toEqual({ total: 5, ok: 4, rate: '80.0%', failing: true });
  });

  it('today is not missing until its update should have ended', () => {
    const today = [...RUNS, run('2026-12-24T08:00:00Z')];
    expect(missingDailyUpdates(today, NEXT)).toEqual(['2026-12-23']);
    expect(missingDailyUpdates(today, new Date('2026-12-24T19:00:00Z'))).toContain('2026-12-24');
    expect(statusSummary([...today, run('2026-12-24T14:40:00Z', 'nightly')], new Date('2026-12-24T19:00:00Z')).failing).toBe(false);
  });

  it('one failure in thousands is not 100 %', () => {
    const many = Array.from({ length: 2243 }, () => run('2026-12-22T14:43:00Z', 'nightly'));
    expect(statusSummary([...many, run('2026-12-22T15:00:00Z', 'nightly', 'failure')], new Date('2026-12-22T20:00:00Z')).rate).toBe('99.9%');
  });

  it('an open problem of the watchdog is a problem here', () => {
    expect(statusSummary([RUNS[0]], new Date('2026-12-22T20:00:00Z'), 1).failing).toBe(true);
  });

  it('counts the visits that look automated apart', () => {
    expect(peopleVisits({ days: [{ date: 'a', visits: 483, automated: { direct: 436, search: 3 } }, { date: 'b', visits: 486, automated: { direct: 409, search: 4 } }] }, 7)).toEqual({ people: 117, automated: 852 });
    expect(peopleVisits(null, 7)).toBeNull();
  });
});
