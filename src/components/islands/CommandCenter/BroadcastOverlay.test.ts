import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import BroadcastOverlay from './BroadcastOverlay';
import { useBroadcastMode, tourQueue } from './useBroadcastMode';

const tracker = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  shortName: slug.toUpperCase(),
  icon: '*',
  headline: `${slug} headline`,
  domain: 'conflict',
  color: '#f00',
  mapCenter: { lon: 50, lat: 30 },
  lastUpdated: '2026-12-07T12:00:00Z',
  topKpis: [{ value: `${slug}-kpi`, label: 'Killed' }],
  ...over,
});

const TRACKERS: any[] = [
  tracker('quiet', { lastUpdated: '2026-11-01T00:00:00Z' }),
  tracker('hot', { isBreaking: true, activity: { score: 90, windowDays: 7 } }),
  tracker('nohead', { headline: undefined }),
  tracker('nocenter', { mapCenter: undefined }),
];

const noop = () => {};

/** The CommandCenter wiring, reduced to the hook and the overlay. */
function Harness({ left = false }: { left?: boolean }) {
  const tour = useBroadcastMode(TRACKERS, createRef(), true);
  return createElement(BroadcastOverlay, { tour, left, onLeave: noop, onPause: noop, onResume: noop, onOpenTopic: noop, basePath: '/' });
}
const html = (left?: boolean) => renderToStaticMarkup(createElement(Harness, { left }));

afterEach(() => { vi.useRealTimers(); });

describe('tourQueue', () => {
  it('keeps only trackers with a map centre and a headline, most relevant first', () => {
    expect(tourQueue(TRACKERS).map(t => t.slug)).toEqual(['hot', 'quiet']);
  });

  it('does not depend on the wall clock, so the server render and hydration agree', () => {
    const near = [
      tracker('a', { lastUpdated: '2026-12-07T23:00:00Z' }),
      tracker('b', { lastUpdated: '2026-12-06T01:00:00Z', recentEventCount: 3 }),
    ];
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));
    const atBuild = tourQueue(near).map(t => t.slug);
    vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
    expect(tourQueue(near).map(t => t.slug)).toEqual(atBuild);
  });
});

describe('what the tour says over the globe', () => {
  it('the first card, KPI included, is in the server HTML (F-07: home LCP); the line of headlines is not', () => {
    expect(html()).toContain('<span class="broadcast-lt-kpi-value">hot-kpi</span>');
    expect(html()).toMatch(/<a class="broadcast-lt-open" href="\/hot\/"/);
    expect(html()).not.toContain('broadcast-ticker');
  });
  // Plan 3.4: the card covered the topic chosen on the globe, with no way to close it.
  it('has no card once the reader chose a topic, and one button that says what it does', () => {
    expect(html(true)).not.toContain('broadcast-lower-third');
    expect(html(true).match(/<button/g)).toHaveLength(1);
    expect(html(true)).toContain('Pause the tour');
    expect(html()).toContain('aria-label="Close this card and stop the tour"');
  });
});
