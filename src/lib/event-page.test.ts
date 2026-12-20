import { describe, it, expect } from 'vitest';
import { SITE_LAUNCH_DAY, clipAtWord, eventArticleDates, eventMetaDescription, eventPageTitle, latestInTracker } from './event-page';

describe('clipAtWord', () => {
  it('leaves short text alone', () => {
    expect(clipAtWord('Short text.', 160)).toBe('Short text.');
  });
  it('cuts at a word boundary with an ellipsis, never inside a word', () => {
    const out = clipAtWord('The quick brown fox jumps over the lazy dog', 20);
    expect(out).toBe('The quick brown fox…');
    expect(out.length).toBeLessThanOrEqual(20);
  });
  it('drops trailing punctuation before the ellipsis', () => {
    expect(clipAtWord('Alpha beta, gamma delta epsilon', 13)).toBe('Alpha beta…');
  });
});

describe('eventMetaDescription', () => {
  it('cuts a 994-character detail to at most 160 characters at a word', () => {
    const detail = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ');
    const d = eventMetaDescription(detail);
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.endsWith('…')).toBe(true);
    expect(detail.startsWith(d.slice(0, -1))).toBe(true);
    expect(detail.charAt(d.length - 1)).toBe(' ');
  });
});

describe('eventPageTitle', () => {
  it('keeps the tracker name and fits ~70 characters with the brand', () => {
    const t = eventPageTitle('A'.repeat(5) + ' ' + 'very long headline about a ceasefire collapse in the north of the strip and much more', 'Gaza War');
    expect(t.endsWith(' — Gaza War')).toBe(true);
    expect(`${t} | Watchboard`.length).toBeLessThanOrEqual(70);
  });
  it('a short title is untouched', () => {
    expect(eventPageTitle('Italy enters the war', 'WWII')).toBe('Italy enters the war — WWII');
  });
});

describe('eventArticleDates', () => {
  it('never publishes a 1940 event as a 1940 article', () => {
    expect(eventArticleDates({ resolvedDate: '1940-06-10', lastUpdated: '2026-07-16T00:00:00Z' }))
      .toEqual({ datePublished: '2026-07-16T00:00:00Z', dateModified: '2026-07-16T00:00:00Z' });
    expect(eventArticleDates({ resolvedDate: '1940-06-10' })).toEqual({});
    expect(eventArticleDates({ resolvedDate: '2025-12-31' })).toEqual({});
  });
  it('dates an event written after the site existed by its own day when there is no lastUpdated', () => {
    expect(eventArticleDates({ resolvedDate: '2026-12-10' }))
      .toEqual({ datePublished: '2026-12-10', dateModified: '2026-12-10' });
    expect(eventArticleDates({ resolvedDate: SITE_LAUNCH_DAY })).toEqual({ datePublished: SITE_LAUNCH_DAY, dateModified: SITE_LAUNCH_DAY });
  });
  it('publishes on the event day and modifies on lastUpdated', () => {
    expect(eventArticleDates({ resolvedDate: '2026-12-10', lastUpdated: '2026-12-12T08:00:00Z' }))
      .toEqual({ datePublished: '2026-12-10', dateModified: '2026-12-12T08:00:00Z' });
  });
  it('ignores a stamp older than the event or unparseable', () => {
    expect(eventArticleDates({ resolvedDate: '2026-12-10', lastUpdated: '2026-03-12' }))
      .toEqual({ datePublished: '2026-12-10', dateModified: '2026-12-10' });
    expect(eventArticleDates({ resolvedDate: '2026-12-10', lastUpdated: 'yesterday' }))
      .toEqual({ datePublished: '2026-12-10', dateModified: '2026-12-10' });
    expect(eventArticleDates({ resolvedDate: '1990-01-01', lastUpdated: 'yesterday' })).toEqual({});
  });
});

describe('latestInTracker', () => {
  const evs = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']
    .map((d, i) => ({ id: `e${i}`, resolvedDate: d }));
  it('returns the five newest, newest first, without the current event', () => {
    expect(latestInTracker(evs, 'e6').map((e) => e.id)).toEqual(['e5', 'e4', 'e3', 'e2', 'e1']);
    expect(latestInTracker(evs, 'e0').map((e) => e.id)).toEqual(['e6', 'e5', 'e4', 'e3', 'e2']);
  });
  it('finds the newest even when the list is not in date order', () => {
    // A newest event sitting early in the list (filed outside its own day's partition).
    const shuffled = [{ id: 'new', resolvedDate: '2026-12-20' }, ...evs];
    expect(latestInTracker(shuffled, 'e0').map((e) => e.id)).toEqual(['new', 'e6', 'e5', 'e4', 'e3']);
  });
});
