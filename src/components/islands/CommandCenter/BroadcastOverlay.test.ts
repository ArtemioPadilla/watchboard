import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import BroadcastOverlay from './BroadcastOverlay';
import { useBroadcastMode, initialBroadcastQueue } from './useBroadcastMode';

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

const TRACKERS = [
  tracker('quiet', { lastUpdated: '2026-11-01T00:00:00Z' }),
  tracker('hot', { isBreaking: true, activity: { score: 90, windowDays: 7 } }),
  tracker('nohead', { headline: undefined }),
  tracker('nocenter', { mapCenter: undefined }),
];

const noop = () => {};
const overlayProps = {
  progress: 0,
  currentIndex: 0,
  onJumpTo: noop,
  isUserPaused: false,
  pauseCountdown: 0,
  onUserPause: noop,
  onUserResume: noop,
  onResetPauseTimer: noop,
  onGoToNext: noop,
  onGoToPrev: noop,
  basePath: '/',
};

/** The overlay with an explicit ticker queue (the hook fills it after mount). */
function Ticker({ breaking }: { breaking: any[] }) {
  const queue = initialBroadcastQueue(TRACKERS);
  return createElement(BroadcastOverlay, {
    ...overlayProps, featuredTracker: queue[0], phase: 'dwelling', trackerQueue: queue, breakingTrackers: breaking,
  });
}

/** The CommandCenter wiring, reduced to the hook and the overlay. */
function Harness({ trackers, breaking = [] as any[] }: { trackers: any[]; breaking?: any[] }) {
  const b = useBroadcastMode(trackers, createRef(), true);
  return createElement(BroadcastOverlay, {
    ...overlayProps,
    featuredTracker: b.featuredTracker,
    phase: b.phase,
    trackerQueue: b.trackerQueue,
    currentIndex: b.currentIndex,
    breakingTrackers: breaking,
  });
}

afterEach(() => { vi.useRealTimers(); });

describe('initialBroadcastQueue', () => {
  it('keeps only trackers with a map centre and a headline, most relevant first', () => {
    expect(initialBroadcastQueue(TRACKERS).map(t => t.slug)).toEqual(['hot', 'quiet']);
  });

  it('does not depend on the wall clock, so the server render and hydration agree', () => {
    const near = [
      tracker('a', { lastUpdated: '2026-12-07T23:00:00Z' }),
      tracker('b', { lastUpdated: '2026-12-06T01:00:00Z', recentEventCount: 3 }),
    ];
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));
    const atBuild = initialBroadcastQueue(near).map(t => t.slug);
    vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
    const atView = initialBroadcastQueue(near).map(t => t.slug);
    expect(atView).toEqual(atBuild);
  });
});

describe('server-rendered lower-third (F-07: home LCP)', () => {
  it('the first tracker\'s lower-third, KPI included, is in the server HTML and visible', () => {
    const html = renderToStaticMarkup(createElement(Harness, { trackers: TRACKERS }));
    expect(html).toMatch(/class="broadcast-lower-third visible\s*"/);
    expect(html).toContain('<span class="broadcast-lt-kpi-value">hot-kpi</span>');
    expect(html).toContain('HOT');
  });

  it('the ticker is not: it is filled after hydration, as before F-07', () => {
    // A hydrated ticker moved Chrome 145's sequential-focus starting point
    // past the skip link (a11y-tour). Only the lower-third is the LCP.
    const html = renderToStaticMarkup(createElement(Harness, { trackers: TRACKERS }));
    expect(html).not.toContain('broadcast-ticker-track');
  });

  it('a paused broadcast does not show the card', () => {
    const html = renderToStaticMarkup(createElement(BroadcastOverlay, {
      ...overlayProps, featuredTracker: tracker('hot'), phase: 'paused', trackerQueue: [],
    }));
    expect(html).not.toMatch(/broadcast-lower-third visible/);
  });
});

describe('ticker (F-10: no double BREAKING)', () => {
  const breaking = [
    { slug: 'hot', shortName: 'HOT', headline: 'hot headline', icon: '*', color: '#f00', isBreaking: true },
    { slug: 'trend', shortName: 'TREND', headline: 'trend headline', icon: '*', color: '#0f0', isBreaking: false },
  ];

  it('says BREAKING once per breaking tracker, never as the label next to it', () => {
    const html = renderToStaticMarkup(createElement(Ticker, { breaking }));
    const label = /<div class="broadcast-ticker-label">([^<]*)<\/div>/.exec(html)?.[1];
    expect(label).toBe('WATCHBOARD');
    expect(html.match(/BREAKING/g)).toHaveLength(1);
    expect(html.match(/broadcast-ticker-breaking-tag/g)).toHaveLength(1);
  });

  it('a trending tracker is not dressed up as breaking', () => {
    const html = renderToStaticMarkup(createElement(Ticker, { breaking }));
    expect(html).toContain('<span class="broadcast-ticker-item">* TREND — trend headline');
    expect(html).toContain('<span class="broadcast-ticker-item breaking">');
  });
});
