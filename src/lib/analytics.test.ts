import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLUSH_INTERVAL_MS, FLUSH_WINDOW_MS, installPageAnalytics, MAX_QUEUED, sourceHost, trackEvent } from './analytics';

type Listener = (e: unknown) => void;
type FakeWindow = { location: { href: string; hostname: string }; posthog?: { capture: ReturnType<typeof vi.fn> }; __wbEvents?: unknown[]; addEventListener: (t: string, l: Listener) => void };

const listeners: Record<string, Listener[]> = {};
const on = (t: string, l: Listener) => { (listeners[t] ??= []).push(l); };
let win: FakeWindow;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
  for (const k of Object.keys(listeners)) delete listeners[k];
  win = { location: { href: 'https://watchboard.dev/es/iran-conflict/', hostname: 'watchboard.dev' }, addEventListener: on };
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', {});
});
afterEach(() => {
  // Let a timer still waiting for PostHog give up, so it does not leak into the next test.
  vi.advanceTimersByTime(FLUSH_WINDOW_MS + FLUSH_INTERVAL_MS);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const page = (view?: string, slug = 'iran-conflict') => ({
  querySelector: () => (view ? { dataset: { view, trackerSlug: slug } } : null),
  addEventListener: on,
}) as unknown as Document;
const click = (href: string, button = 0, inFooter = false) => ({ button, target: { closest: () => ({ href, closest: () => (inFooter ? {} : null) }) } });

describe('trackEvent', () => {
  it('keeps an event until PostHog exists, with the page and the time it happened at', () => {
    trackEvent('tracker_viewed', { tracker_slug: 'iran-conflict' });
    win.location.href = 'https://watchboard.dev/es/iran-conflict/?sel=p.a';
    vi.advanceTimersByTime(3 * FLUSH_INTERVAL_MS);
    const capture = vi.fn();
    win.posthog = { capture };
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    expect(capture).toHaveBeenCalledExactlyOnceWith(
      'tracker_viewed',
      { tracker_slug: 'iran-conflict', $current_url: 'https://watchboard.dev/es/iran-conflict/' },
      { timestamp: new Date('2026-12-22T12:00:00Z') },
    );
    vi.advanceTimersByTime(FLUSH_WINDOW_MS);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('sends at once when PostHog is there, after what was waiting', () => {
    trackEvent('tracker_viewed', { tracker_slug: 'a' });
    win.posthog = { capture: vi.fn() };
    trackEvent('source_clicked', { host: 'reuters.com' });
    expect(win.posthog.capture.mock.calls.map((c) => c[0])).toEqual(['tracker_viewed', 'source_clicked']);
  });

  it('stops looking after a minute where there is no PostHog, and never grows without end', () => {
    for (let i = 0; i < MAX_QUEUED + 10; i++) trackEvent('source_clicked', { host: `h${i}` });
    expect(win.__wbEvents).toHaveLength(MAX_QUEUED);
    vi.advanceTimersByTime(FLUSH_WINDOW_MS + FLUSH_INTERVAL_MS);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps nothing with Do Not Track on', () => {
    vi.stubGlobal('navigator', { doNotTrack: '1' });
    trackEvent('tracker_viewed', { tracker_slug: 'a' });
    expect(win.__wbEvents).toBeUndefined();
  });
});

describe('sourceHost', () => {
  it.each([
    ['https://www.reuters.com/world/x', 'reuters.com'],
    ['https://bsky.app/profile/reuters.com/post/1', 'bsky.app'],
    ['https://news.un.org/en/story/1', 'news.un.org'],
    ['https://t.me/idfofficial/1', 't.me'],
  ])('%s is a source', (href, host) => expect(sourceHost(href, 'watchboard.dev')).toBe(host));

  it.each([
    'https://watchboard.dev/iran-conflict/', '/es/', 'mailto:a@b.c', 'javascript:void 0',
    'https://github.com/ArtemioPadilla/watchboard', 'https://t.me/watchboard_dev', 'https://bsky.app/profile/watchboard.bsky.social',
    'https://twitter.com/intent/tweet?text=x', 'https://www.openstreetmap.org/copyright', 'https://push.watchboard.dev/x',
  ])('%s is not', (href) => expect(sourceHost(href, 'watchboard.dev')).toBeNull());
});

describe('installPageAnalytics', () => {
  beforeEach(() => { win.posthog = { capture: vi.fn() }; });
  const sent = () => win.posthog!.capture.mock.calls.map((c) => [c[0], c[1].tracker_slug ?? c[1].host ?? c[1].query_length]);

  it('sends the view the page declares, once, and nothing on a page that declares none', () => {
    installPageAnalytics(page('event_viewed'));
    expect(sent()).toEqual([['event_viewed', 'iran-conflict']]);
    win.posthog!.capture.mockClear();
    installPageAnalytics(page());
    installPageAnalytics(page('made_up'));
    expect(sent()).toEqual([]);
  });

  it('counts a click on a source (left or middle button), not one inside the site or in the footer', () => {
    installPageAnalytics(page());
    listeners.click[0](click('https://apnews.com/a'));
    listeners.auxclick[0](click('https://apnews.com/b', 1));
    listeners.auxclick[0](click('https://apnews.com/b', 2));
    listeners.click[0](click('https://watchboard.dev/es/'));
    listeners.click[0](click('https://example.org/', 0, true));
    expect(sent()).toEqual([['source_clicked', 'apnews.com'], ['source_clicked', 'apnews.com']]);
  });

  it('counts an acronym explained when its note opens, not when it closes', () => {
    installPageAnalytics(page());
    listeners.toggle[0]({ target: { id: 'gloss-unifil' }, newState: 'open' });
    listeners.toggle[0]({ target: { id: 'gloss-unifil' }, newState: 'closed' });
    listeners.toggle[0]({ target: { id: 'some-details' }, newState: 'open' });
    expect(win.posthog!.capture.mock.calls.map((c) => [c[0], c[1].term])).toEqual([['term_explained', 'unifil']]);
  });

  it('hears a search as its length only', () => {
    installPageAnalytics(page());
    listeners['wb:search'][0]({ detail: 7 });
    expect(sent()).toEqual([['search_performed', 7]]);
  });
});
