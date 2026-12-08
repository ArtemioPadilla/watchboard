import { describe, it, expect } from 'vitest';
import { assessEvent, effectiveTier, isHighImpact, registrableDomain, reportsDeaths, sourceOrigin, statusFor } from './event-verification';
import { TimelineEventSchema } from './schemas';

const ev = (title: string, sources: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'e',
  year: 'Dec 1, 2026',
  title,
  type: 'military',
  detail: 'd',
  sources,
  ...extra,
});

describe('reportsDeaths', () => {
  it('catches the usual ways a title reports deaths', () => {
    for (const t of [
      'Israeli strike kills 6 in Khan Younis',
      'Three killed in drone attack',
      'Ebola deaths surpass 4,100',
      'Death toll climbs to 74,000',
      'Flood leaves 23 dead',
      'Deadly strike on hospital',
      'Ataque deja 12 muertos en Sinaloa',
    ]) expect(reportsDeaths(t), t).toBe(true);
  });

  it('ignores phrases that only contain a death word', () => {
    for (const t of ['Court upholds death penalty for 2019 attack', 'Talks hit deadlock over Dead Sea water', 'Parliament passes the budget', 'Deadline for tariffs extended'])
      expect(reportsDeaths(t), t).toBe(false);
  });
});

describe('isHighImpact', () => {
  it('is breaking or deadly', () => {
    expect(isHighImpact(ev('Budget passes', []))).toBe(false);
    expect(isHighImpact(ev('Budget passes', []), { breaking: true })).toBe(true);
    expect(isHighImpact(ev('Budget passes', [], { breaking: true }))).toBe(true);
    expect(isHighImpact(ev('Strike kills 4', []))).toBe(true);
  });
});

describe('effectiveTier / sourceOrigin', () => {
  it('uses the table, not the declared tier', () => {
    expect(effectiveTier({ name: 'Reuters', tier: 2, url: 'https://news.google.com/rss/articles/X' })).toBe(4);
    expect(effectiveTier({ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' })).toBe(2);
    expect(effectiveTier({ name: 'Reuters', tier: 1 })).toBe(2);
    expect(effectiveTier({ name: 'Local Paper', tier: 3 })).toBe(3);
  });

  it('groups subdomains and second-level registries into one publisher', () => {
    expect(registrableDomain('news.bbc.co.uk')).toBe('bbc.co.uk');
    expect(registrableDomain('edition.cnn.com')).toBe('cnn.com');
    expect(sourceOrigin({ url: 'https://finance.yahoo.com/x' })).toBe(sourceOrigin({ url: 'https://news.yahoo.com/y' }));
    expect(sourceOrigin({ name: 'Ukrainian General Staff via Ukrinform' })).toBe('ukrainian general staff');
  });
});

describe('assessEvent / statusFor — E4-09 acceptance', () => {
  it('marks a deadly event with a single tier 4 source unverified', () => {
    const e = ev('Gunmen kill 20 in Plateau State', [{ name: 'Google News', tier: 4, url: 'https://news.google.com/rss/articles/X' }]);
    expect(assessEvent(e).verified).toBe(false);
    expect(statusFor(e)).toBe('unverified');
  });

  it('marks a breaking event whose only source is an aggregator mislabelled tier 2', () => {
    const e = ev('Hamas military wing chief named', [{ name: 'Reuters', tier: 2, url: 'https://news.google.com/rss/articles/X' }]);
    expect(statusFor(e, { breaking: true })).toBe('unverified');
  });

  it('accepts one tier ≤ 2 source', () => {
    expect(statusFor(ev('Strike kills 4', [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }]))).toBeUndefined();
  });

  it('accepts two independent tier ≤ 3 sources but not two from one publisher or two tier 4', () => {
    const two = [
      { name: 'HRW', tier: 3, url: 'https://www.hrw.org/x' },
      { name: 'ACLED', tier: 3, url: 'https://acleddata.com/y' },
    ];
    expect(statusFor(ev('Strike kills 4', two))).toBeUndefined();
    const samePublisher = [
      { name: 'Local A', tier: 3, url: 'https://paper.example/a' },
      { name: 'Local B', tier: 3, url: 'https://www.paper.example/b' },
    ];
    expect(statusFor(ev('Strike kills 4', samePublisher))).toBe('unverified');
    const twoTier4 = [
      { name: 'X post', tier: 4, url: 'https://x.com/a/status/1' },
      { name: 'Telegram', tier: 4, url: 'https://t.me/b/2' },
    ];
    expect(statusFor(ev('Strike kills 4', twoTier4))).toBe('unverified');
  });

  it('never marks an event that is not high impact', () => {
    expect(statusFor(ev('Budget passes', [{ name: 'Blog', tier: 4, url: 'https://x.blogspot.com/a' }]))).toBeUndefined();
  });
});

describe('schema', () => {
  it('accepts status "unverified" and rejects other values', () => {
    const base = ev('Strike kills 4', [{ name: 'Google News', tier: 4 }]);
    expect(TimelineEventSchema.safeParse({ ...base, status: 'unverified' }).success).toBe(true);
    expect(TimelineEventSchema.safeParse(base).success).toBe(true);
    expect(TimelineEventSchema.safeParse({ ...base, status: 'verified' }).success).toBe(false);
  });
});
