import { describe, it, expect } from 'vitest';
import { platformLink, stripUtm } from './social-links';

describe('platformLink (C-06)', () => {
  it('replaces the model\'s utm_source=x with the posting platform and keeps the rest', () => {
    const l = platformLink('https://watchboard.dev/iran-conflict/?utm_source=x&utm_medium=breaking&utm_campaign=2026-12-01', 'bluesky');
    const u = new URL(l);
    expect(u.searchParams.get('utm_source')).toBe('bluesky');
    expect(u.searchParams.get('utm_medium')).toBe('breaking');
    expect(u.searchParams.get('utm_campaign')).toBe('2026-12-01');
  });

  it('fills medium and campaign from the entry when the link is bare', () => {
    const u = new URL(platformLink('https://watchboard.dev/iran-conflict/', 'x', { type: 'digest', publishAt: '2026-12-08T13:00:00Z' }));
    expect(Object.fromEntries(u.searchParams)).toEqual({ utm_source: 'x', utm_medium: 'digest', utm_campaign: '2026-12-08' });
  });

  it('leaves an unparsable link alone and strips utm for storage', () => {
    expect(platformLink('not a url', 'x')).toBe('not a url');
    expect(stripUtm('https://watchboard.dev/a/?utm_source=x&ref=1')).toBe('https://watchboard.dev/a/?ref=1');
  });
});
