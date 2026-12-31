import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  BRIEFING_MIN_EVENTS,
  briefingDay,
  briefingIndexable,
  brandTitle,
  entityRoute,
  eventDateUpperBound,
  EN_ES_SEGMENTS,
  hreflangAlternates,
  isNoindexPath,
  latestDay,
  editionDay,
  localizedPath,
  normalizePagePath,
  pageSeoLinks,
  parseEventDay,
  routeLocales,
  serializeSitemapItem,
  sitemapIncludes,
  sitemapLastmod,
  sitemapLinks,
  splitLocale,
  thinTrackerReason,
  type SeoIndex,
  type TrackerSeoEntry,
} from './seo';

const SITE = 'https://watchboard.dev';
const NOW = new Date('2026-12-08T12:00:00Z');

function entry(partial: Partial<TrackerSeoEntry> & { slug: string }): TrackerSeoEntry {
  const base = { status: 'active', eventCount: 50, latestEventDate: '2026-12-01', lastmod: '2026-12-01', ...partial };
  return { ...base, thin: partial.thin ?? thinTrackerReason(base, NOW) };
}

function index(entries: TrackerSeoEntry[]): SeoIndex {
  const trackers = new Map(entries.map((e) => [e.slug, e]));
  return { trackers, localizedSlugs: new Set(trackers.keys()) };
}

const IDX = index([
  entry({ slug: 'iran-conflict', lastmod: '2026-12-07', latestEventDate: '2026-12-07' }),
  entry({ slug: 'thin-one', eventCount: 4 }),
  entry({ slug: 'old-history', temporal: 'historical', latestEventDate: '1853-12-30', lastmod: '1853-12-30' }),
  entry({ slug: 'quiet-live', temporal: 'live', latestEventDate: '2026-08-01', lastmod: '2026-08-01' }),
  entry({ slug: 'coarse', latestEventDate: '2026-12-08', lastmod: null }),
]);

describe('paths and locales', () => {
  it('normalizes to directory URLs but leaves files alone', () => {
    expect(normalizePagePath('/es/iran-conflict')).toBe('/es/iran-conflict/');
    expect(normalizePagePath('')).toBe('/');
    expect(normalizePagePath('/rss.xml')).toBe('/rss.xml');
  });

  it('splits the locale prefix off, default locale unprefixed', () => {
    expect(splitLocale('/es/iran-conflict/')).toEqual({ locale: 'es', path: '/iran-conflict/' });
    expect(splitLocale('/es/')).toEqual({ locale: 'es', path: '/' });
    expect(splitLocale('/es')).toEqual({ locale: 'es', path: '/' });
    expect(splitLocale('/iran-conflict/about/')).toEqual({ locale: 'en', path: '/iran-conflict/about/' });
    // `/en/` is not a route here; it is not mistaken for a prefix
    expect(splitLocale('/en/x/')).toEqual({ locale: 'en', path: '/en/x/' });
    expect(splitLocale('/sub/pt/x/', '/sub/')).toEqual({ locale: 'pt', path: '/x/' });
  });

  it('builds localized paths', () => {
    expect(localizedPath('/iran-conflict/', 'es')).toBe('/es/iran-conflict/');
    expect(localizedPath('/', 'fr')).toBe('/fr/');
    expect(localizedPath('/', 'en')).toBe('/');
  });
});

describe('pages in English and Spanish', () => {
  it('every page with a Spanish file is declared, and every declared one has it', () => {
    const files = fs.readdirSync(path.resolve('src/pages/es'));
    const own = new Set(['index', '[tracker]', 'entity', 'mapa', 'temas', 'search']); // every locale, or their own rule
    const pages = files.map((f) => f.replace(/\.astro$/, '')).filter((f) => !own.has(f));
    expect(pages.map((f) => splitLocale(`/es/${f}/`).path.split('/')[1]).sort()).toEqual([...EN_ES_SEGMENTS].sort());
  });

  it('what a topic is and is not exists in both', () => {
    expect(pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/es/iran-conflict/about/', localizedSlugs: IDX.localizedSlugs }).alternates.map((a) => a.hreflang)).toEqual(['en', 'es', 'x-default']);
  });

  it('each points at the other', () => {
    const { canonical, alternates } = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/es/privacidad/', localizedSlugs: IDX.localizedSlugs });
    expect(canonical).toBe('https://watchboard.dev/es/privacidad/');
    expect(alternates.map((a) => [a.hreflang, a.href])).toEqual([
      ['en', 'https://watchboard.dev/privacy/'], ['es', 'https://watchboard.dev/es/privacidad/'], ['x-default', 'https://watchboard.dev/privacy/'],
    ]);
  });
});

it('the list of topics exists in the four languages', () => {
  const { alternates } = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/fr/sujets/', localizedSlugs: IDX.localizedSlugs });
  expect(alternates.map((a) => a.href.replace(SITE, ''))).toEqual(['/topics/', '/es/temas/', '/fr/sujets/', '/pt/temas/', '/topics/']);
});

describe('canonical and hreflang (F-03)', () => {
  it('the canonical of /es/x/ is /es/x/, not the English page', () => {
    const seo = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/es/iran-conflict/', localizedSlugs: IDX.localizedSlugs });
    expect(seo.canonical).toBe('https://watchboard.dev/es/iran-conflict/');
    expect(seo.locale).toBe('es');
  });

  it('tracker dashboards carry the full hreflang set plus x-default, in every locale', () => {
    const expected = [
      { hreflang: 'en', href: 'https://watchboard.dev/iran-conflict/' },
      { hreflang: 'es', href: 'https://watchboard.dev/es/iran-conflict/' },
      { hreflang: 'fr', href: 'https://watchboard.dev/fr/iran-conflict/' },
      { hreflang: 'pt', href: 'https://watchboard.dev/pt/iran-conflict/' },
      { hreflang: 'x-default', href: 'https://watchboard.dev/iran-conflict/' },
    ];
    for (const p of ['/iran-conflict/', '/es/iran-conflict/', '/fr/iran-conflict/', '/pt/iran-conflict/']) {
      expect(pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: p, localizedSlugs: IDX.localizedSlugs }).alternates).toEqual(expected);
    }
  });

  it('home pages carry the full set; /es/ no longer points hreflang=en at itself', () => {
    const alts = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/es/', localizedSlugs: IDX.localizedSlugs }).alternates;
    expect(alts).toEqual([
      { hreflang: 'en', href: 'https://watchboard.dev/' },
      { hreflang: 'es', href: 'https://watchboard.dev/es/' },
      { hreflang: 'fr', href: 'https://watchboard.dev/fr/' },
      { hreflang: 'pt', href: 'https://watchboard.dev/pt/' },
      { hreflang: 'x-default', href: 'https://watchboard.dev/' },
    ]);
  });

  it('English-only pages get a self canonical and no alternates', () => {
    const about = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/iran-conflict/about/', localizedSlugs: IDX.localizedSlugs });
    expect(about.canonical).toBe('https://watchboard.dev/iran-conflict/about/');
    expect(about.alternates.map((a) => a.hreflang)).toEqual(['en', 'es', 'x-default']);
    const event = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: '/iran-conflict/events/2026-03-01-x/', localizedSlugs: IDX.localizedSlugs });
    expect(event.canonical).toBe('https://watchboard.dev/iran-conflict/events/2026-03-01-x/');
    // A page built in English only
    expect(hreflangAlternates({ siteUrl: SITE, basePath: '/', path: '/metrics/', localizedSlugs: IDX.localizedSlugs })).toEqual([]);
  });

  it('an event with a page in Spanish pairs with it; the others stay alone', () => {
    const spanishEvents = new Set(['/iran-conflict/events/2026-12-19-x/']);
    const both = [
      { hreflang: 'en', href: 'https://watchboard.dev/iran-conflict/events/2026-12-19-x/' },
      { hreflang: 'es', href: 'https://watchboard.dev/es/iran-conflict/events/2026-12-19-x/' },
      { hreflang: 'x-default', href: 'https://watchboard.dev/iran-conflict/events/2026-12-19-x/' },
    ];
    const at = (pathname: string) => pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname, localizedSlugs: IDX.localizedSlugs, spanishEvents });
    expect(at('/iran-conflict/events/2026-12-19-x/').alternates).toEqual(both);
    expect(at('/es/iran-conflict/events/2026-12-19-x/')).toMatchObject({ canonical: 'https://watchboard.dev/es/iran-conflict/events/2026-12-19-x/', alternates: both });
    expect(at('/iran-conflict/events/2026-12-19-y/').alternates).toEqual([]);
    expect(sitemapLinks(`${SITE}/es/iran-conflict/events/2026-12-19-x/`, SITE, '/', { ...IDX, spanishEvents })?.map((l) => l.lang)).toEqual(['en', 'es', 'x-default']);
  });

  it('honours a non-root base path', () => {
    const seo = pageSeoLinks({ siteUrl: SITE, basePath: '/wb/', pathname: '/wb/pt/iran-conflict/', localizedSlugs: IDX.localizedSlugs });
    expect(seo.canonical).toBe('https://watchboard.dev/wb/pt/iran-conflict/');
    expect(seo.alternates[0]).toEqual({ hreflang: 'en', href: 'https://watchboard.dev/wb/iran-conflict/' });
  });
});

describe('brandTitle (F-09)', () => {
  it('appends the brand once', () => {
    expect(brandTitle('Iran — Intel Dashboard')).toBe('Iran — Intel Dashboard | Watchboard');
    expect(brandTitle('Page Not Found — Watchboard')).toBe('Page Not Found — Watchboard');
    expect(brandTitle('watchboard sources')).toBe('watchboard sources');
  });
});

describe('event dates', () => {
  it('parses every precision the data uses', () => {
    expect(parseEventDay('Dec 7, 2026')).toEqual({ day: '2026-12-07', precise: true });
    expect(parseEventDay('September 3 2025')).toEqual({ day: '2025-09-03', precise: true });
    expect(parseEventDay('2026-03-01')).toEqual({ day: '2026-03-01', precise: true });
    expect(parseEventDay('Oct 2026')).toEqual({ day: '2026-10-31', precise: false });
    expect(parseEventDay('Feb 2024')).toEqual({ day: '2024-02-29', precise: false });
    expect(parseEventDay('2026')).toEqual({ day: '2026-12-31', precise: false });
  });

  it('rejects ambiguous and invalid dates', () => {
    expect(parseEventDay('Mar 1')).toBeNull();
    expect(parseEventDay('Feb 30, 2026')).toBeNull();
    expect(parseEventDay('2026-13-01')).toBeNull();
    expect(parseEventDay('c. 1500 BC')).toBeNull();
    expect(eventDateUpperBound(undefined)).toBeNull();
  });

  it('latestDay clamps the future to today', () => {
    expect(latestDay(['2026-01-01', '2027-01-01', null], NOW)).toBe('2026-12-08');
    expect(latestDay(['1853-12-30', 'junk'], NOW)).toBe('1853-12-30');
    expect(latestDay([], NOW)).toBeNull();
  });
});

describe('thin trackers (E6-03)', () => {
  const ok = { slug: 'x', status: 'active', temporal: 'live', eventCount: 10, latestEventDate: '2026-12-01' };

  it('keeps a tracker with 10 events and a recent one', () => {
    expect(thinTrackerReason(ok, NOW)).toBeNull();
  });

  it('flags fewer than 10 events', () => {
    expect(thinTrackerReason({ ...ok, eventCount: 9 }, NOW)).toBe('few-events');
  });

  it('flags a live tracker with no event in 90 days, with the edge inclusive', () => {
    expect(thinTrackerReason({ ...ok, latestEventDate: '2026-09-09' }, NOW)).toBeNull(); // 90 days
    expect(thinTrackerReason({ ...ok, latestEventDate: '2026-09-08' }, NOW)).toBe('stale'); // 91 days
    expect(thinTrackerReason({ ...ok, latestEventDate: null }, NOW)).toBe('no-dated-events');
  });

  it('a missing temporal is live, as in the schema default', () => {
    const { temporal: _omit, ...noTemporal } = ok;
    expect(thinTrackerReason({ ...noTemporal, latestEventDate: '2026-01-01' }, NOW)).toBe('stale');
  });

  it('historical trackers are evergreen: silence does not make them thin', () => {
    const hist = { ...ok, temporal: 'historical' };
    expect(thinTrackerReason({ ...hist, latestEventDate: '1853-12-30' }, NOW)).toBeNull();
    expect(thinTrackerReason({ ...hist, latestEventDate: null }, NOW)).toBeNull();
    expect(thinTrackerReason({ ...hist, eventCount: 9 }, NOW)).toBe('few-events');
  });

  it('archived trackers are indexed unless they have fewer than 10 events', () => {
    const archived = { ...ok, status: 'archived', latestEventDate: '2026-01-01' };
    expect(thinTrackerReason(archived, NOW)).toBeNull();
    expect(thinTrackerReason({ ...archived, latestEventDate: null }, NOW)).toBeNull();
    expect(thinTrackerReason({ ...archived, eventCount: 5 }, NOW)).toBe('few-events');
  });

  it('noindex covers every page of a thin tracker, in every locale', () => {
    for (const p of ['/thin-one/', '/es/thin-one/', '/thin-one/about/', '/thin-one/events/2026-01-01-a/', '/quiet-live/']) {
      expect(isNoindexPath(p, '/', IDX)).toBe(true);
    }
    for (const p of ['/', '/es/', '/iran-conflict/', '/pt/iran-conflict/', '/old-history/', '/search/', '/briefing/']) {
      expect(isNoindexPath(p, '/', IDX)).toBe(false);
    }
  });
});

describe('sitemap (F-09)', () => {
  it('drops thin trackers in every locale and keeps the rest', () => {
    expect(sitemapIncludes(`${SITE}/thin-one/`, '/', IDX)).toBe(false);
    expect(sitemapIncludes(`${SITE}/fr/thin-one/`, '/', IDX)).toBe(false);
    expect(sitemapIncludes(`${SITE}/quiet-live/globe/`, '/', IDX)).toBe(false);
    expect(sitemapIncludes(`${SITE}/old-history/`, '/', IDX)).toBe(true);
    expect(sitemapIncludes(`${SITE}/iran-conflict/`, '/', IDX)).toBe(true);
    expect(sitemapIncludes(`${SITE}/about/`, '/', IDX)).toBe(true);
  });

  it('drops pages that are noindex by themselves: embeds, /social/ (audit 2026-12-19)', () => {
    expect(sitemapIncludes(`${SITE}/embed/iran-conflict/`, '/', IDX)).toBe(false);
    expect(sitemapIncludes(`${SITE}/embed/old-history/`, '/', IDX)).toBe(false);
    expect(sitemapIncludes(`${SITE}/social/`, '/', IDX)).toBe(false);
    // The docs page about embeds is indexable.
    expect(sitemapIncludes(`${SITE}/embeds/`, '/', IDX)).toBe(true);
    expect(sitemapIncludes(`${SITE}/es/embeds/`, '/', IDX)).toBe(true);
  });

  it('lastmod follows the latest event the page shows', () => {
    expect(sitemapLastmod(`${SITE}/iran-conflict/`, '/', IDX, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/es/iran-conflict/`, '/', IDX, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/iran-conflict/about/`, '/', IDX, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/iran-conflict/events/2026-03-01-strike-on-x/`, '/', IDX, NOW)).toBe('2026-03-01');
    expect(sitemapLastmod(`${SITE}/briefing/2026-11-30/`, '/', IDX, NOW)).toBe('2026-11-30');
    // home and the briefing index: latest event of any indexed tracker
    expect(sitemapLastmod(`${SITE}/`, '/', IDX, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/es/`, '/', IDX, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/briefing/`, '/', IDX, NOW)).toBe('2026-12-07');
  });

  it('claims no lastmod it cannot back', () => {
    // only coarse ("2026") event dates: no day to publish
    expect(sitemapLastmod(`${SITE}/coarse/`, '/', IDX, NOW)).toBeUndefined();
    expect(sitemapLastmod(`${SITE}/about/`, '/', IDX, NOW)).toBeUndefined();
  });

  it('adds xhtml:link alternates only to localized routes', () => {
    expect(sitemapLinks(`${SITE}/es/iran-conflict/`, SITE, '/', IDX)).toEqual([
      { lang: 'en', url: 'https://watchboard.dev/iran-conflict/' },
      { lang: 'es', url: 'https://watchboard.dev/es/iran-conflict/' },
      { lang: 'fr', url: 'https://watchboard.dev/fr/iran-conflict/' },
      { lang: 'pt', url: 'https://watchboard.dev/pt/iran-conflict/' },
      { lang: 'x-default', url: 'https://watchboard.dev/iran-conflict/' },
    ]);
    expect(sitemapLinks(`${SITE}/iran-conflict/globe/`, SITE, '/', IDX)).toBeUndefined();
  });

  it('serialize adds both and never throws', () => {
    const out = serializeSitemapItem({ url: `${SITE}/fr/` } as { url: string; lastmod?: string }, { siteUrl: SITE, basePath: '/', index: IDX, now: NOW });
    expect(out.lastmod).toBe('2026-12-07');
    expect((out as { links?: unknown[] }).links).toHaveLength(5);
    const broken = { trackers: null, localizedSlugs: null } as unknown as SeoIndex;
    const item = { url: `${SITE}/iran-conflict/` };
    expect(serializeSitemapItem(item, { siteUrl: SITE, basePath: '/', index: broken, now: NOW })).toEqual(item);
  });
});

describe('daily briefings (audit round 3, SEO #4)', () => {
  const withBriefings: SeoIndex = {
    ...IDX,
    briefingEvents: new Map([['1918-03-03', 12], ['2026-11-30', 7], ['2026-11-29', 1], ['2026-12-01', BRIEFING_MIN_EVENTS]]),
  };

  it('indexes a 2026 day with at least three events and nothing else', () => {
    expect(briefingIndexable('2026-11-30', 7)).toBe(true);
    expect(briefingIndexable('2026-11-30', 2)).toBe(false);
    expect(briefingIndexable('1918-03-03', 40)).toBe(false);
    expect(briefingIndexable('1346-08-26', 1)).toBe(false);
    expect(briefingIndexable('garbage', 9)).toBe(false);
  });

  it('reads the day only from /briefing/{day}/', () => {
    expect(briefingDay('/briefing/2026-11-30/')).toBe('2026-11-30');
    expect(briefingDay('/briefing/2026-11-30')).toBe('2026-11-30');
    expect(briefingDay('/briefing/')).toBeNull();
    expect(briefingDay('/iran-conflict/events/2026-11-30-x/')).toBeNull();
  });

  it('the page and the sitemap agree: noindex and out of the sitemap together', () => {
    for (const [day, indexed] of [['1918-03-03', false], ['2026-11-30', true], ['2026-11-29', false], ['2026-12-01', true], ['2026-12-02', false]] as const) {
      expect(isNoindexPath(`/briefing/${day}/`, '/', withBriefings)).toBe(!indexed);
      expect(sitemapIncludes(`${SITE}/briefing/${day}/`, '/', withBriefings)).toBe(indexed);
    }
    // The briefing index stays indexed.
    expect(isNoindexPath('/briefing/', '/', withBriefings)).toBe(false);
  });

  it('an index without counts leaves briefings as they were', () => {
    expect(isNoindexPath('/briefing/1918-03-03/', '/', IDX)).toBe(false);
  });
});

describe('entity pages (ontology ON-10)', () => {
  const WITH_ENTITIES: SeoIndex = {
    ...IDX,
    entityPages: new Map([
      ['Q30', { lastmod: '2026-12-06' }],
      ['Q794', { lastmod: '2026-12-07' }],
      ['Q1', { lastmod: null }],
    ]),
  };
  const enEs = (path: string) => [
    { hreflang: 'en', href: `${SITE}${path}` },
    { hreflang: 'es', href: `${SITE}/es${path}` },
    { hreflang: 'x-default', href: `${SITE}${path}` },
  ];

  it('recognises the entity routes', () => {
    expect(entityRoute('/entity/')).toEqual({ id: undefined });
    expect(entityRoute('/entity/Q30/')).toEqual({ id: 'Q30' });
    expect(entityRoute('/entity/Q30/x/')).toBeNull();
    expect(entityRoute('/iran-conflict/')).toBeNull();
  });

  it('entity pages and the index carry an en/es/x-default set and a self canonical', () => {
    for (const p of ['/entity/Q30/', '/es/entity/Q30/']) {
      const seo = pageSeoLinks({ siteUrl: SITE, basePath: '/', pathname: p, localizedSlugs: IDX.localizedSlugs });
      expect(seo.canonical).toBe(`${SITE}${p}`);
      expect(seo.alternates).toEqual(enEs('/entity/Q30/'));
    }
    expect(hreflangAlternates({ siteUrl: SITE, basePath: '/', path: '/entity/', localizedSlugs: IDX.localizedSlugs })).toEqual(enEs('/entity/'));
    expect(sitemapLinks(`${SITE}/es/entity/Q30/`, SITE, '/', WITH_ENTITIES)).toEqual([
      { lang: 'en', url: `${SITE}/entity/Q30/` },
      { lang: 'es', url: `${SITE}/es/entity/Q30/` },
      { lang: 'x-default', url: `${SITE}/entity/Q30/` },
    ]);
  });

  it('the sitemap keeps only the entities the index lists', () => {
    expect(sitemapIncludes(`${SITE}/entity/Q30/`, '/', WITH_ENTITIES)).toBe(true);
    expect(sitemapIncludes(`${SITE}/es/entity/Q30/`, '/', WITH_ENTITIES)).toBe(true);
    expect(sitemapIncludes(`${SITE}/entity/Q999/`, '/', WITH_ENTITIES)).toBe(false);
    expect(sitemapIncludes(`${SITE}/es/entity/Q999/`, '/', WITH_ENTITIES)).toBe(false);
    expect(sitemapIncludes(`${SITE}/entity/`, '/', WITH_ENTITIES)).toBe(true);
  });

  it('lastmod is the newest event the page lists; the index takes the newest of all', () => {
    expect(sitemapLastmod(`${SITE}/entity/Q30/`, '/', WITH_ENTITIES, NOW)).toBe('2026-12-06');
    expect(sitemapLastmod(`${SITE}/es/entity/Q794/`, '/', WITH_ENTITIES, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/entity/Q1/`, '/', WITH_ENTITIES, NOW)).toBeUndefined();
    expect(sitemapLastmod(`${SITE}/entity/`, '/', WITH_ENTITIES, NOW)).toBe('2026-12-07');
  });

  it('serialize never throws on a broken entity index', () => {
    const broken = { ...IDX, entityPages: { get: () => { throw new Error('x'); } } } as unknown as SeoIndex;
    const item = { url: `${SITE}/entity/Q30/` };
    expect(serializeSitemapItem(item, { siteUrl: SITE, basePath: '/', index: broken, now: NOW })).toEqual(item);
  });
});

describe('storylines (plan 5.2)', () => {
  it('have an address in each language and the day of their last step', () => {
    expect(splitLocale('/es/hilos/reko-diq-mine-attack/')).toEqual({ locale: 'es', path: '/storylines/reko-diq-mine-attack/' });
    expect(routeLocales('/storylines/reko-diq-mine-attack/', new Set(['iran-conflict']))).toEqual(['en', 'es']);
    const idx = { ...IDX, storylines: new Map([['a', '2026-12-01'], ['b', '2026-12-04']]) };
    expect(sitemapLastmod(`${SITE}/es/hilos/a/`, '/', idx, NOW)).toBe('2026-12-01');
    expect(sitemapLastmod(`${SITE}/storylines/`, '/', idx, NOW)).toBe('2026-12-04');
    expect(sitemapLastmod(`${SITE}/storylines/`, '/', IDX, NOW)).toBeUndefined();
  });
});

describe('the daily edition (plan 1.3)', () => {
  it('is one page in two languages with an address in each', () => {
    expect(splitLocale('/es/hoy/2026-12-22/')).toEqual({ locale: 'es', path: '/today/2026-12-22/' });
    expect(localizedPath('/today/archive/', 'es')).toBe('/es/hoy/archivo/');
    expect(routeLocales('/today/2026-12-22/', new Set(['iran-conflict']))).toEqual(['en', 'es']);
  });
  it('is dated by its day in the sitemap', () => {
    expect(editionDay('/today/2026-12-22/')).toBe('2026-12-22');
    expect(editionDay('/today/archive/')).toBeNull();
    const idx = { ...IDX, latestEdition: '2026-12-07' };
    expect(sitemapLastmod(`${SITE}/es/hoy/2026-12-05/`, '/', idx, NOW)).toBe('2026-12-05');
    expect(sitemapLastmod(`${SITE}/today/`, '/', idx, NOW)).toBe('2026-12-07');
    expect(sitemapLastmod(`${SITE}/today/`, '/', IDX, NOW)).toBeUndefined();
  });
});
