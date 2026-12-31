import { describe, it, expect, vi, afterEach } from 'vitest';
import { filterAndSort } from './useStoryState';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';

// F-02: MobileStoryCarousel is server-rendered at build time and hydrated when
// the page is opened, hours later. The story order must be the same on both
// sides or React throws #418 and re-renders the whole homepage island.
describe('filterAndSort (story order)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const BUILD = Date.parse('2026-12-07T12:00:00Z');
  const HOUR = 3_600_000;
  const story = (slug: string, ageHours: number, activity: number) => ({
    slug,
    status: 'active',
    headline: `${slug} headline`,
    lastUpdated: new Date(BUILD - ageHours * HOUR).toISOString(),
    activity: { score: activity },
  }) as unknown as TrackerCardData;
  // Fresh-but-quiet vs older-but-busy: the pair that swaps under a wall clock.
  const trackers = [story('fresh', 0, 50), story('busy', 72, 80), story('mid', 24, 60)];

  const orderAt = (wallClock: number) => {
    vi.useFakeTimers({ now: wallClock });
    return filterAndSort(trackers).map(t => t.slug);
  };

  it('is the same at build time and when the page is opened later', () => {
    const atBuild = orderAt(BUILD);
    expect(orderAt(BUILD + 2 * HOUR)).toEqual(atBuild);
    expect(orderAt(BUILD + 24 * HOUR)).toEqual(atBuild);
    expect(orderAt(BUILD + 30 * 24 * HOUR)).toEqual(atBuild);
  });

  it('still ranks by relevance as of the data snapshot', () => {
    expect(orderAt(BUILD + 24 * HOUR)[0]).toBe('fresh');
  });

  it('puts what the reader follows first, seen or not', () => {
    vi.useFakeTimers({ now: BUILD });
    expect(filterAndSort(trackers, ['busy', 'mid'], new Set(['mid'])).map(t => t.slug)).toEqual(['busy', 'mid', 'fresh']);
  });

  it('keeps only active trackers with a headline', () => {
    const extra = [
      ...trackers,
      { ...story('archived', 0, 99), status: 'archived' } as TrackerCardData,
      { ...story('silent', 0, 99), headline: undefined } as unknown as TrackerCardData,
    ];
    vi.useFakeTimers({ now: BUILD });
    expect(filterAndSort(extra).map(t => t.slug).sort()).toEqual(['busy', 'fresh', 'mid']);
  });
});
