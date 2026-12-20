import { describe, it, expect } from 'vitest';
import {
  resolveFeedsForTracker,
  resolveFeedsForActiveTrackers,
  REGION_FEEDS,
  COUNTRY_FEEDS,
  DOMAIN_FEEDS,
  GENERAL_FEEDS,
  LIGHT_FEEDS,
  type FeedSpec,
} from './tracker-feeds';
import { classifySource } from './source-tiers';
import { BLUESKY_ACCOUNTS, TELEGRAM_CHANNELS } from './realtime-sources';
import type { TrackerConfig } from './tracker-config';

const mkTracker = (overrides: Partial<TrackerConfig>): TrackerConfig => ({
  slug: 'x', name: 'X', shortName: 'X', icon: '?', status: 'active',
  domain: 'conflict', region: 'middle-east', sections: [],
  description: '',
  navSections: [],
  ...overrides,
} as unknown as TrackerConfig);

describe('tracker-feeds', () => {
  it('returns country + region + domain feeds for a tracker', () => {
    const tr = mkTracker({ country: 'MX', region: 'north-america', domain: 'science' });
    const feeds = resolveFeedsForTracker(tr);
    const urls = feeds.map((f) => f.url);
    // Country feeds present (the whole point of the registry — Mexico-specific outlets)
    expect(urls.some((u) => u.includes('jornada.com.mx'))).toBe(true);
    // Domain feeds present (science → Nature)
    expect(urls.some((u) => u.includes('nature.com'))).toBe(true);
    for (const f of feeds) {
      expect(f.url).toMatch(/^https?:\/\//);
      expect([1, 2, 3, 4]).toContain(f.tier);
    }
  });

  it('lists no feeds.reuters.com URL (no RSS there since 2020)', () => {
    const all = [...Object.values(COUNTRY_FEEDS), ...Object.values(REGION_FEEDS), ...Object.values(DOMAIN_FEEDS)].flat();
    expect(all.filter((f) => f.url.includes('feeds.reuters.com'))).toEqual([]);
  });

  it('returns empty array when tracker has no country, region, or domain', () => {
    const tr = mkTracker({ country: undefined, region: undefined, domain: undefined });
    expect(resolveFeedsForTracker(tr)).toEqual([]);
  });

  it('dedupes within resolveFeedsForTracker if country, region, and domain share a feed', () => {
    // south-america region and BR country share g1 mundo. Verify dedup.
    const tr = mkTracker({ country: 'BR', region: 'south-america', domain: undefined });
    const feeds = resolveFeedsForTracker(tr);
    const urls = feeds.map((f) => f.url);
    expect(new Set(urls).size).toBe(urls.length);
    // g1 mundo must appear exactly once even though it is in both buckets
    expect(urls.filter((u) => u === 'https://g1.globo.com/rss/g1/mundo/').length).toBe(1);
  });

  it('resolveFeedsForActiveTrackers dedupes union across many trackers', () => {
    const trs = [
      mkTracker({ slug: 'a', country: 'MX', region: 'north-america' }),
      mkTracker({ slug: 'b', country: 'MX', region: 'north-america', domain: 'economy' }),
    ];
    const feeds = resolveFeedsForActiveTrackers(trs);
    const urls = feeds.map((f) => f.url);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('skips inactive trackers', () => {
    const trs = [mkTracker({ slug: 'a', country: 'MX', status: 'archived' })];
    const feeds = resolveFeedsForActiveTrackers(trs);
    expect(feeds).toEqual([]);
  });

  it('all feed registries have well-formed entries', () => {
    const all = { ...COUNTRY_FEEDS, ...REGION_FEEDS, ...DOMAIN_FEEDS };
    for (const [key, feeds] of Object.entries(all)) {
      expect(typeof key).toBe('string');
      expect(Array.isArray(feeds)).toBe(true);
      for (const f of feeds) {
        expect(f.url).toMatch(/^https?:\/\//);
        expect([1, 2, 3, 4]).toContain(f.tier);
      }
    }
  });

  it('REGION_FEEDS keys match the RegionSchema enum (no stray taxonomy)', () => {
    // These are the values RegionSchema accepts in src/lib/tracker-config.ts.
    const validRegions = new Set([
      'africa', 'central-america', 'central-asia', 'central-europe', 'east-asia',
      'europe', 'global', 'middle-east', 'north-america', 'oceania',
      'south-america', 'south-asia', 'southeast-asia',
    ]);
    for (const region of Object.keys(REGION_FEEDS)) {
      expect(validRegions.has(region)).toBe(true);
    }
  });

  describe('feed hygiene (2026-12-20 source audit)', () => {
    const everyFeed: FeedSpec[] = [
      ...GENERAL_FEEDS,
      ...Object.values(COUNTRY_FEEDS).flat(),
      ...Object.values(REGION_FEEDS).flat(),
      ...Object.values(DOMAIN_FEEDS).flat(),
    ];

    it('no feed claims a better tier than the fixed table gives its host', () => {
      // The hint can only make a source worse (publisherOf takes the worse of
      // the two): tier 1 only on the official allowlist, aggregators at 4.
      const all = [...everyFeed, ...LIGHT_FEEDS];
      const better = all.filter((f) => f.tier < classifySource({ url: f.url }).bestTier && !f.url.includes('news.google.com'));
      expect(better.map((f) => `${f.url} ${f.tier}`)).toEqual([]);
      // Google News is an aggregator: tier 4 in the heavy scan's lists.
      expect(GENERAL_FEEDS.filter((f) => f.url.includes('news.google.com')).every((f) => f.tier === 4)).toBe(true);
    });

    it('lists none of the URLs that failed every run or served no new item for months', () => {
      const dead = [
        'animalpolitico.com', 'aristeguinoticias.com', 'eluniversal.com.mx', 'english.alarabiya.net',
        'timesofisrael.com', 'news24.com', 'indianexpress.com', 'science.org',
        'who.int/feeds/entity/csr/don', 'unep.org', 'esa.int/Newsroom/Highlights_RSS', 'nasa.gov/news/all/feed',
        'folha.uol.com.br/folha/rss091.xml', 'kyivindependent.com/feed/', 'haaretz.com/srv/htz---web---english-rss',
        'elpais.com/rss/elpais/portada.xml', 'thenewhumanitarian.org/rss.xml', 'g1.globo.com/rss/g1/$',
      ];
      const urls = [...everyFeed, ...LIGHT_FEEDS].map((f) => f.url);
      for (const d of dead) {
        const re = new RegExp(d.replace(/[.?]/g, '\\$&'));
        expect(urls.filter((u) => re.test(u)), d).toEqual([]);
      }
    });

    it('has no duplicate URL inside one list and unique light-scan source ids', () => {
      for (const list of [GENERAL_FEEDS, LIGHT_FEEDS, ...Object.values(COUNTRY_FEEDS), ...Object.values(REGION_FEEDS), ...Object.values(DOMAIN_FEEDS)]) {
        const urls = list.map((f) => f.url);
        expect(new Set(urls).size).toBe(urls.length);
      }
      const ids = LIGHT_FEEDS.map((f) => f.source);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('country keys are ISO-2 codes (or EU) and every domain key is a DomainSchema value', () => {
      for (const k of Object.keys(COUNTRY_FEEDS)) expect(k).toMatch(/^[A-Z]{2}$/);
      const domains = new Set(['conflict', 'security', 'governance', 'disaster', 'human-rights', 'science', 'space', 'economy', 'culture', 'history']);
      for (const k of Object.keys(DOMAIN_FEEDS)) expect(domains.has(k), k).toBe(true);
    });

    it('polls outlets on Bluesky by domain-verified handles and drops the dead accounts', () => {
      const handles = BLUESKY_ACCOUNTS.map((a) => a.handle);
      expect(handles).not.toContain('bnonews.com');
      expect(handles).not.toContain('osinttechnical.bsky.social');
      expect(new Set(handles).size).toBe(handles.length);
      // A domain handle lets publisherOf() give the post its outlet's tier.
      for (const h of handles) expect(h, h).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      expect(handles.length).toBeGreaterThanOrEqual(15);
      expect(TELEGRAM_CHANNELS.map((c) => c.slug)).not.toContain('BNONews');
    });
  });
});
