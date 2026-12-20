import { describe, it, expect } from 'vitest';
import { retierViaItems, viaOutletTier } from './build-coverage';

describe('coverage tier of an outlet named through Google News', () => {
  it('is what its own site would get, not the aggregator tier', () => {
    expect(viaOutletTier('Vox', 'Google News')).toBe(3);
    expect(viaOutletTier('Johannesburg Sunday World', 'Google News')).toBe(3);
    expect(viaOutletTier('Euronews.com', 'Google News')).toBe(2);
    expect(viaOutletTier('Reuters', 'Google News')).toBe(2);
  });
  it('stays 4 for the aggregator itself, other aggregators and social platforms', () => {
    expect(viaOutletTier('Google News', 'Google News')).toBe(4);
    expect(viaOutletTier('Yahoo Finance', 'Google News')).toBe(4);
    expect(viaOutletTier('allafrica.com', 'Google News')).toBe(4);
    expect(viaOutletTier('MSN', 'Google News')).toBe(4);
    expect(viaOutletTier('', 'Google News')).toBe(4);
  });
  it('raises stored items that were tiered 4 before, and leaves the rest', () => {
    const base = { outlet: 'x', url: 'https://news.google.com/x', headline: 'h', firstSeen: null, publishedAt: null, lang: null, country: null, match: 'headline' as const };
    const s = retierViaItems({ updatedAt: null, items: [
      { ...base, name: 'Vox', tier: 4, via: 'Google News' },
      { ...base, name: 'Google News', tier: 4, via: 'Google News' },
      { ...base, name: 'AP', tier: 2 },
    ] } as never);
    expect(s.items.map((i) => i.tier)).toEqual([3, 4, 2]);
  });
});
