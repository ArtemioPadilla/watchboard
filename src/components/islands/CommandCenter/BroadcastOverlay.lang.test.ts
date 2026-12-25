/**
 * Audit round 2 (#3): on /es/ the broadcast lower-third and ticker showed
 * English headlines with no `lang`. The Spanish headline is shown when the
 * tracker has a served one; the English fallback carries lang="en".
 */
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../i18n/useLocale', () => ({ useLocale: () => 'es' }));

const { default: BroadcastOverlay } = await import('./BroadcastOverlay');

const noop = () => {};
const topic = {
  slug: 'gaza-war', shortName: 'GAZA', icon: '*', domain: 'conflict', color: '#f00',
  headline: 'Ceasefire holds', ownHeadline: 'Se mantiene el alto el fuego' as string | undefined, topKpis: [], dayCount: 5000,
};
const card = (t: typeof topic) => renderToStaticMarkup(createElement(BroadcastOverlay, {
  tour: { topic: t, queue: [t], index: 0, phase: 'showing', paused: false, pause: noop, resume: noop, hold: noop },
  left: false, onLeave: noop, onPause: noop, onResume: noop, onOpenTopic: noop, basePath: '/',
}));

describe('BroadcastOverlay on /es/ (audit round 2, #3)', () => {
  it('shows the served Spanish headline unmarked', () => {
    expect(card(topic)).toContain('<span class="broadcast-lt-headline">Se mantiene el alto el fuego</span>');
    expect(card(topic)).not.toContain('Ceasefire holds');
  });
  it('marks an English headline', () => {
    expect(card({ ...topic, ownHeadline: undefined })).toContain('<span class="broadcast-lt-headline" lang="en">Ceasefire holds</span>');
  });
});
