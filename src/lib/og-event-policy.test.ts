import { describe, it, expect } from 'vitest';
import {
  OG_EVENT_WINDOW_DAYS,
  OG_EVENT_MIN_DATES,
  ogEventCutoff,
  hasEventOgImage,
  eventsWithOgImage,
  eventOgImageUrl,
} from './og-event-policy';

const ev = (resolvedDate: string, id = `e-${resolvedDate}`) => ({ resolvedDate, id });

describe('ogEventCutoff', () => {
  it('is the newest event date minus the window, whatever the input order', () => {
    expect(OG_EVENT_WINDOW_DAYS).toBe(30);
    const events = [ev('2026-11-20'), ev('2026-12-07'), ev('1985-01-01'), ev('2026-12-01'), ev('2026-12-01')];
    expect(ogEventCutoff(events)).toBe('2026-11-07');
  });

  it('crosses month and year boundaries in UTC', () => {
    expect(ogEventCutoff([ev('2026-01-15')])).toBe('2025-12-16');
    expect(ogEventCutoff([ev('2024-03-01')], 1)).toBe('2024-02-29');
  });

  it('reaches back to the 3rd newest distinct date on a sparse tracker', () => {
    // The social queue offers the last three event days of every tracker for
    // breaking posts, however old; their cards must exist.
    expect(OG_EVENT_MIN_DATES).toBe(3);
    const sparse = [ev('2026-04-24'), ev('2026-06-17'), ev('2026-06-17'), ev('2026-02-01'), ev('2025-01-01')];
    expect(ogEventCutoff(sparse)).toBe('2026-02-01');
    // Fewer dates than the floor: every dated event qualifies.
    expect(ogEventCutoff([ev('2020-01-01'), ev('2026-06-17')])).toBe('2020-01-01');
  });

  it('ignores dates that are not real YYYY-MM-DD days and returns null when none is usable', () => {
    expect(ogEventCutoff([ev('2026-13-45'), ev('2026-12-01')], 30, 1)).toBe('2026-11-01');
    expect(ogEventCutoff([ev('Mar 1'), ev('')])).toBeNull();
    expect(ogEventCutoff([])).toBeNull();
  });

  it('does not read the clock: same data, same cutoff', () => {
    const events = [ev('2019-06-01'), ev('2019-06-10'), ev('2019-06-20')];
    expect(ogEventCutoff(events)).toBe('2019-05-21');
  });
});

describe('hasEventOgImage', () => {
  it('keeps the cutoff day itself and everything after it', () => {
    expect(hasEventOgImage('2026-11-07', '2026-11-07')).toBe(true);
    expect(hasEventOgImage('2026-12-07', '2026-11-07')).toBe(true);
    expect(hasEventOgImage('2026-11-06', '2026-11-07')).toBe(false);
  });

  it('never keeps an event when there is no cutoff or the date is malformed', () => {
    expect(hasEventOgImage('2026-12-07', null)).toBe(false);
    expect(hasEventOgImage('Dec 7', '2026-11-07')).toBe(false);
  });
});

describe('eventsWithOgImage', () => {
  it('drops events older than the window and keeps input order', () => {
    const events = [ev('2026-12-07'), ev('2020-01-01'), ev('2026-11-07'), ev('2026-11-06'), ev('2026-12-01')];
    expect(eventsWithOgImage(events).map((e) => e.resolvedDate)).toEqual(['2026-12-07', '2026-11-07', '2026-12-01']);
  });
});

describe('eventOgImageUrl', () => {
  const base = { siteUrl: 'https://watchboard.dev', basePath: '/', trackerSlug: 'iran-conflict' };
  const all = [ev('2026-12-07', 'us_strike_tehran'), ev('2025-01-01', 'old_event'), ev('2026-12-06'), ev('2026-12-05')];
  const cutoff = ogEventCutoff(all);

  it('points a recent event at its own card', () => {
    expect(eventOgImageUrl({ ...base, event: all[0], cutoff })).toBe(
      'https://watchboard.dev/og/iran-conflict/2026-12-07-us-strike-tehran.png',
    );
  });

  it('points the Spanish page of a recent event at the card in Spanish', () => {
    expect(eventOgImageUrl({ ...base, event: all[0], cutoff, locale: 'es' })).toBe('https://watchboard.dev/og/es/iran-conflict/2026-12-07-us-strike-tehran.png');
    expect(eventOgImageUrl({ ...base, event: all[1], cutoff, locale: 'es' })).toBe('https://watchboard.dev/og/es/iran-conflict.png');
  });

  it('points an older event at the tracker card, which always exists', () => {
    expect(eventOgImageUrl({ ...base, event: all[1], cutoff })).toBe(
      'https://watchboard.dev/og/iran-conflict.png',
    );
  });

  it('handles a base path without a trailing slash', () => {
    expect(eventOgImageUrl({ ...base, basePath: '/wb', event: all[1], cutoff })).toBe(
      'https://watchboard.dev/wb/og/iran-conflict.png',
    );
  });
});
