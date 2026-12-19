/**
 * Audit round 2 (#3): on /es/ the broadcast lower-third and ticker showed
 * English headlines with no `lang`. The Spanish headline is shown when the
 * tracker has a served one; the English fallback, and the English digest
 * summary, carry lang="en".
 */
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../i18n/useLocale', () => ({ useLocale: () => 'es' }));

const { default: BroadcastOverlay } = await import('./BroadcastOverlay');

const noop = () => {};
const featured = {
  slug: 'gaza-war', shortName: 'GAZA', icon: '*', domain: 'conflict', color: '#f00',
  headline: 'Ceasefire holds', headlineEs: 'Se mantiene el alto el fuego',
  topKpis: [], digestSummary: 'The ceasefire held for a third day.',
};
const props = {
  progress: 0, currentIndex: 0, onJumpTo: noop, isUserPaused: false, pauseCountdown: 0,
  onUserPause: noop, onUserResume: noop, onResetPauseTimer: noop, onGoToNext: noop, onGoToPrev: noop, basePath: '/',
  phase: 'dwelling' as const,
};

describe('BroadcastOverlay on /es/ (audit round 2, #3)', () => {
  it('shows the served Spanish headline unmarked, and marks English ones', () => {
    const other = { ...featured, slug: 'iran-conflict', shortName: 'IRAN', headline: 'Strikes resume', headlineEs: undefined };
    const html = renderToStaticMarkup(createElement(BroadcastOverlay, {
      ...props, featuredTracker: featured, trackerQueue: [featured, other],
      breakingTrackers: [{ slug: 'sudan', shortName: 'SUDAN', headline: 'Famine declared', icon: '*', color: '#0f0', isBreaking: false }],
    }));
    expect(html).toContain('<div class="broadcast-lt-headline">Se mantiene el alto el fuego</div>');
    expect(html).toContain('IRAN — <span lang="en">Strikes resume</span>');
    expect(html).toContain('SUDAN — <span lang="en">Famine declared</span>');
    expect(html).not.toContain('>Ceasefire holds<');
  });

  it('marks an English headline in the lower-third', () => {
    const html = renderToStaticMarkup(createElement(BroadcastOverlay, {
      ...props, featuredTracker: { ...featured, headlineEs: undefined }, trackerQueue: [],
    }));
    expect(html).toContain('<div class="broadcast-lt-headline" lang="en">Ceasefire holds</div>');
  });
});
