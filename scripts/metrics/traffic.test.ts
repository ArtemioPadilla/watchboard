import { describe, it, expect } from 'vitest';
import {
  classifyChannel, classifyPath, normalizeDomain, windowsFor, buildSessionsQuery, buildProbeQuery, buildFirstSeenQuery,
  buildEventsQuery, buildClicksQuery, buildSessionlessQuery, parseSessionRows, aggregateWindow, depthOf, isBotSession,
  outboundByDomain, parseEventCounts, summarizeGithubTraffic, weeklyTrafficLines, parseFirstSeen,
} from './traffic-core';
import { buildTrafficFile, type QueryFn } from './traffic';

const SLUGS = new Set(['iran-conflict', 'ukraine-war', 'mexico-history']);
const NOW = new Date('2026-12-18T05:41:00Z');

describe('classifyChannel', () => {
  it.each([
    // [referring domain, utm_source, group, name]
    ['$direct', null, 'direct', 'direct'],
    ['', '', 'direct', 'direct'],
    ['www.google.com', null, 'search', 'google'],
    ['google.com.mx', null, 'search', 'google'],
    ['news.google.com', null, 'search', 'google news'],
    ['duckduckgo.com', null, 'search', 'duckduckgo'],
    ['search.brave.com', null, 'search', 'brave'],
    ['yandex.ru', null, 'search', 'yandex'],
    ['www.bing.com', null, 'search', 'bing'],
    ['bsky.app', null, 'social', 'bluesky'],
    ['t.co', null, 'social', 'x'],
    ['t.me', null, 'social', 'telegram'],
    ['l.facebook.com', null, 'social', 'facebook'],
    ['old.reddit.com', null, 'social', 'reddit'],
    ['mastodon.social', null, 'social', 'mastodon'],
    ['news.ycombinator.com', null, 'social', 'hacker news'],
    ['chatgpt.com', null, 'ai', 'chatgpt'],
    ['www.perplexity.ai', null, 'ai', 'perplexity'],
    ['claude.ai', null, 'ai', 'claude'],
    ['gemini.google.com', null, 'ai', 'gemini'],
    ['copilot.microsoft.com', null, 'ai', 'copilot'],
    ['watchboard.dev', null, 'internal', 'watchboard.dev'],
    ['push.watchboard.dev', null, 'internal', 'push.watchboard.dev'],
    ['github.com', null, 'referral', 'github.com'],
    ['https://www.elfinanciero.com.mx/nacional/', null, 'referral', 'elfinanciero.com.mx'],
    // utm wins over the referrer: Bluesky's in-app browser sends no referrer
    ['$direct', 'bluesky', 'own', 'bluesky'],
    ['t.me', 'telegram_es', 'own', 'telegram_es'],
    ['t.co', 'x', 'own', 'x'],
    ['$direct', 'rss', 'own', 'rss'],
    ['$direct', 'chatgpt.com', 'ai', 'chatgpt'],
    ['$direct', 'reddit', 'social', 'reddit'],
    ['$direct', 'Google', 'search', 'google'],
    ['$direct', 'partner-site', 'campaign', 'partner-site'],
  ])('%s + utm_source=%s → %s · %s', (dom, utm, group, name) => {
    expect(classifyChannel(dom, utm)).toEqual({ group, name });
  });

  it('keeps the medium on an unknown campaign', () => {
    expect(classifyChannel('', 'partner', 'banner')).toEqual({ group: 'campaign', name: 'partner / banner' });
  });

  it('normalizes domains', () => {
    expect(normalizeDomain('HTTPS://WWW.Example.com:443/x?y')).toBe('example.com');
    expect(normalizeDomain('$direct')).toBe('');
    expect(normalizeDomain(null)).toBe('');
  });
});

describe('classifyPath', () => {
  it.each([
    ['/', 'home', 'en', null],
    ['/es/', 'locale-home', 'es', null],
    ['/pt', 'locale-home', 'pt', null],
    ['/iran-conflict/', 'tracker', 'en', 'iran-conflict'],
    ['/fr/ukraine-war/', 'tracker', 'fr', 'ukraine-war'],
    ['/iran-conflict/globe/', 'tracker', 'en', 'iran-conflict'],
    ['/iran-conflict/events/2026-12-01-strike/', 'event', 'en', 'iran-conflict'],
    ['/es/iran-conflict/events/x/', 'event', 'es', 'iran-conflict'],
    ['/entity/q794/', 'entity', 'en', null],
    ['/briefing/2026-12-17/', 'briefing', 'en', null],
    ['/embed/ukraine-war/', 'embed', 'en', 'ukraine-war'],
    ['/search/?q=x', 'search', 'en', null],
    ['/es/search/', 'search', 'es', null],
    ['/methodology/', 'about', 'en', null],
    ['/es/privacidad/', 'about', 'es', null],
    ['/metrics/', 'about', 'en', null],
    ['/not-a-tracker/', 'other', 'en', null],
    ['', 'home', 'en', null],
  ])('%s → %s (%s, %s)', (path, type, locale, tracker) => {
    const info = classifyPath(path, SLUGS);
    expect([info.type, info.locale, info.tracker]).toEqual([type, locale, tracker]);
  });

  it('normalizes the trailing slash so /x and /x/ count as one page', () => {
    expect(classifyPath('/iran-conflict', SLUGS).path).toBe('/iran-conflict/');
    expect(classifyPath('/rss.xml', SLUGS).path).toBe('/rss.xml');
  });
});

describe('HogQL builders', () => {
  const w = windowsFor(NOW);

  it('windows are whole UTC days ending today 00:00', () => {
    expect(w).toEqual({ end: '2026-12-18 00:00:00', start7: '2026-12-11 00:00:00', start30: '2026-11-18 00:00:00', lookback: '2026-08-20 00:00:00' });
  });

  it('session mode reads the entry from session.$entry_*, event mode from the first pageview', () => {
    const s = buildSessionsQuery(w, 'session');
    expect(s).toContain("any(ifNull(toString(session.$entry_referring_domain), ''))");
    expect(s).toContain('session.$entry_utm_source');
    expect(s).toContain('session.$entry_pathname');
    const e = buildSessionsQuery(w, 'event');
    expect(e).not.toContain('session.');
    expect(e).toContain("argMin(ifNull(toString(properties.$referring_domain), ''), timestamp) AS referring_domain");
    expect(e).toContain("argMin(ifNull(toString(properties.utm_source), ''), timestamp) AS utm_source");
    for (const q of [s, e]) {
      expect(q).toContain("WHERE event = '$pageview' AND timestamp >= toDateTime('2026-11-18 00:00:00') AND timestamp < toDateTime('2026-12-18 00:00:00')");
      expect(q).toContain("if(min(timestamp) >= toDateTime('2026-12-11 00:00:00'), 1, 0) AS in7d");
      expect(q).toContain('GROUP BY $session_id');
      expect(q).toContain('LIMIT 50000');
      expect(q).toContain('$geoip_country_code');
    }
  });

  it('the other queries bound both windows the same way', () => {
    expect(buildProbeQuery(w)).toContain('LIMIT 1');
    expect(buildFirstSeenQuery(w)).toContain("timestamp >= toDateTime('2026-08-20 00:00:00')");
    expect(buildFirstSeenQuery(w)).toContain("HAVING max(timestamp) >= toDateTime('2026-11-18 00:00:00')");
    expect(buildSessionlessQuery(w)).toContain("ifNull(toString($session_id), '') = ''");
    expect(buildEventsQuery(w)).toContain("event != '$pageview'");
    expect(buildClicksQuery(w)).toContain("event = '$autocapture'");
  });

  it('refuses a time literal it did not build', () => {
    expect(() => buildEventsQuery({ ...w, start7: "2026-12-11'; DROP" })).toThrow(/bad HogQL time/);
  });
});

// Realistic rows in the sessions query's column order.
type Row = [number, string, string, string, string, number, string, string, string, string, string, string, string[]];
const row = (over: Partial<Record<'in7' | 'ref' | 'utm' | 'med' | 'entry' | 'pv' | 'person' | 'lang' | 'dev' | 'cc' | 'browser' | 'ua', string | number>> & { paths?: string[] } = {}): Row => {
  const entry = String(over.entry ?? '/');
  const pv = Number(over.pv ?? 1);
  return [
    Number(over.in7 ?? 1), String(over.ref ?? '$direct'), String(over.utm ?? ''), String(over.med ?? ''), entry, pv,
    String(over.person ?? 'p1'), String(over.lang ?? 'es-MX'), String(over.dev ?? 'Desktop'), String(over.cc ?? 'MX'),
    String(over.browser ?? 'Chrome'), String(over.ua ?? 'Mozilla/5.0'), over.paths ?? Array.from({ length: pv }, () => entry),
  ];
};

const FIXTURE: Row[] = [
  row({ person: 'a', ref: 'www.google.com', entry: '/iran-conflict/', pv: 3, paths: ['/iran-conflict/', '/iran-conflict/events/x/', '/'] }),
  row({ person: 'b', ref: 'www.google.com', entry: '/es/iran-conflict/events/y/', lang: 'es-ES' }),
  row({ person: 'c', utm: 'bluesky', entry: '/ukraine-war/', dev: 'Mobile', lang: 'en-US', cc: 'US' }),
  row({ person: 'd', ref: 't.co', entry: '/', pv: 2, paths: ['/', '/ukraine-war/'] }),
  row({ person: 'e', ref: 'chatgpt.com', entry: '/methodology/' }),
  row({ person: 'a', ref: '$direct', entry: '/', in7: 0 }),
  row({ person: 'f', ref: 'github.com', entry: '/', in7: 0 }),
  row({ person: 'g', browser: 'HeadlessChrome', entry: '/' }),
  row({ person: 'h', ua: 'Mozilla/5.0 (compatible; Googlebot/2.1)', entry: '/' }),
  row({ person: 'i', pv: 400, entry: '/' }),
];

describe('aggregation', () => {
  const sessions = parseSessionRows(FIXTURE);
  const firstSeen = parseFirstSeen([['a', 1, 1], ['b', 0, 0], ['c', 0, 1], ['d', 0, 0], ['e', 0, 0], ['f', 0, 0]]);

  it('parses rows by column position', () => {
    expect(sessions[0]).toMatchObject({ in7d: true, referringDomain: 'www.google.com', entryPath: '/iran-conflict/', pageviews: 3, person: 'a', paths: ['/iran-conflict/', '/iran-conflict/events/x/', '/'] });
    expect(sessions[5].in7d).toBe(false);
  });

  it('excludes bots and counts them', () => {
    expect(sessions.filter(isBotSession)).toHaveLength(3);
    const w = aggregateWindow(sessions, { trackerSlugs: SLUGS, firstSeen, window: '7d', pageviewsWithoutSession: 4 });
    expect(w.bots).toEqual({ sessionsExcluded: 3, pageviewsWithoutSession: 4 });
    expect(w.sessions).toBe(5);
    expect(w.visitors).toBe(5);
    expect(w.pageviews).toBe(8);
  });

  it('splits the 7- and 30-day windows by the session start', () => {
    const w30 = aggregateWindow(sessions, { trackerSlugs: SLUGS, firstSeen, window: '30d', pageviewsWithoutSession: null });
    expect(w30.sessions).toBe(7);
    expect(w30.visitors).toBe(6);
    expect(w30.channels.find((c) => c.name === 'referral')?.sessions).toBe(1);
  });

  it('channels, depth, entry types and top lists', () => {
    const w = aggregateWindow(sessions, { trackerSlugs: SLUGS, firstSeen, window: '7d', pageviewsWithoutSession: 0 });
    expect(w.channels.map((c) => [c.name, c.sessions])).toEqual([['search', 2], ['ai', 1], ['own', 1], ['social', 1]]);
    const search = w.channels.find((c) => c.name === 'search')!;
    expect(search).toMatchObject({ meanPages: 2, medianPages: 2, singlePageShare: 0.5, share: 0.4, visitors: 2 });
    expect(w.channelDetail).toContainEqual({ group: 'own', name: 'bluesky', sessions: 1, visitors: 1 });
    expect(w.entryTypes.map((e) => [e.name, e.sessions])).toEqual([['tracker', 2], ['about', 1], ['event', 1], ['home', 1]]);
    expect(w.depth).toEqual({ sessions: 5, meanPages: 1.6, medianPages: 1, singlePageShare: 0.6 });
    expect(w.topTrackers).toEqual([
      { slug: 'iran-conflict', sessions: 2, entrySessions: 2 },
      { slug: 'ukraine-war', sessions: 2, entrySessions: 1 },
    ]);
    expect(w.topPages[0]).toEqual({ path: '/', pageviews: 2 });
    expect(w.locales.map((l) => [l.name, l.sessions])).toEqual([['en', 4], ['es', 1]]);
    expect(w.browserLanguages[0]).toMatchObject({ name: 'es', sessions: 4 });
    expect(w.devices.map((d) => d.name)).toEqual(['Desktop', 'Mobile']);
    expect(w.countries?.[0]).toMatchObject({ name: 'MX', sessions: 4 });
  });

  it('new vs returning comes from the first-seen flags of the window', () => {
    const w7 = aggregateWindow(sessions, { trackerSlugs: SLUGS, firstSeen, window: '7d', pageviewsWithoutSession: 0 });
    expect([w7.visitorsNew, w7.visitorsReturning]).toEqual([3, 2]); // a and c were seen before the 7-day window
    const w30 = aggregateWindow(sessions, { trackerSlugs: SLUGS, firstSeen, window: '30d', pageviewsWithoutSession: 0 });
    expect([w30.visitorsNew, w30.visitorsReturning]).toEqual([5, 1]);
    const none = aggregateWindow(sessions, { trackerSlugs: SLUGS, firstSeen: null, window: '7d', pageviewsWithoutSession: 0 });
    expect([none.visitorsNew, none.visitorsReturning]).toEqual([null, null]);
  });

  it('no country property → null, not an empty list', () => {
    const noGeo = parseSessionRows([row({ cc: '' })]);
    expect(aggregateWindow(noGeo, { trackerSlugs: SLUGS, firstSeen: null, window: '7d', pageviewsWithoutSession: 0 }).countries).toBeNull();
  });

  it('folds referrals past the top 15', () => {
    const many = parseSessionRows(Array.from({ length: 20 }, (_, i) => row({ ref: `site${i}.example`, person: `p${i}` })));
    const w = aggregateWindow(many, { trackerSlugs: SLUGS, firstSeen: null, window: '7d', pageviewsWithoutSession: 0 });
    expect(w.channelDetail).toHaveLength(16);
    expect(w.channelDetail.at(-1)).toEqual({ group: 'referral', name: 'other (5 domains)', sessions: 5, visitors: 5 });
  });

  it('depth of nothing is null, not zero', () => {
    expect(depthOf([])).toEqual({ sessions: 0, meanPages: null, medianPages: null, singlePageShare: null });
  });
});

describe('events, clicks, GitHub', () => {
  it('splits custom events from PostHog built-ins', () => {
    const e = parseEventCounts([['$pageleave', 400, 1600], ['tracker_viewed', 90, 300], ['search_performed', 3, 11], ['$autocapture', 50, 200]]);
    expect(e.custom.map((x) => x.event)).toEqual(['tracker_viewed', 'search_performed']);
    expect(e.builtin.map((x) => x.event)).toEqual(['$pageleave', '$autocapture']);
  });

  it('outbound clicks keep only absolute links to other hosts', () => {
    const o = outboundByDomain([
      ['https://www.reuters.com/world/x', 2, 5], ['https://reuters.com/y', 1, 1], ['/iran-conflict/', 9, 9],
      ['https://watchboard.dev/es/', 3, 3], ['https://bsky.app/profile/watchboard.bsky.social', 0, 2], ['mailto:x@y.z', 1, 1],
    ]);
    expect(o.byDomain).toEqual([{ domain: 'reuters.com', d7: 3, d30: 6 }, { domain: 'bsky.app', d7: 0, d30: 2 }]);
    expect(o.total).toEqual({ d7: 3, d30: 8 });
  });

  it('summarizes the newest GitHub snapshot, labelled as the repository', () => {
    const g = summarizeGithubTraffic({
      views: [{ date: '2026-12-17', count: 5 }, { date: '2026-12-18', count: 2 }],
      referrers: { '2026-12-17': [], '2026-12-18': [{ referrer: 'github.com', count: 11, uniques: 11 }] },
      paths: { '2026-12-18': [{ path: '/ArtemioPadilla/watchboard', count: 20, uniques: 16 }] },
    });
    expect(g).toMatchObject({ snapshotDate: '2026-12-18', viewsLast14d: 7, referrers: [{ referrer: 'github.com', count: 11, uniques: 11 }] });
    expect(g?.label).toMatch(/GitHub repository/);
    expect(summarizeGithubTraffic(null)).toBeNull();
  });
});

/** A fake PostHog that answers by query shape. */
function fakePosthog(opts: { probeFails?: boolean; sessionsFail?: boolean; eventsFail?: boolean } = {}): { q: QueryFn; seen: string[] } {
  const seen: string[] = [];
  const q: QueryFn = async (sql) => {
    seen.push(sql);
    if (sql.includes('LIMIT 1') && sql.startsWith('SELECT session.')) { if (opts.probeFails) throw new Error('HTTP 400: Unable to resolve field'); return [['$direct', null, null, '/']]; }
    if (sql.includes('GROUP BY $session_id')) { if (opts.sessionsFail) throw new Error('HTTP 500'); return FIXTURE; }
    if (sql.includes('HAVING max(timestamp)')) return [['a', 1, 1]];
    if (sql.includes('$autocapture')) return [['https://reuters.com/x', 1, 2]];
    if (sql.includes("= ''") && sql.includes('countIf')) return [[2, 7]];
    if (sql.includes("event != '$pageview'")) { if (opts.eventsFail) throw new Error('HTTP 400'); return [['tracker_viewed', 9, 30]]; }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { q, seen };
}

describe('buildTrafficFile', () => {
  it('missing secret → "not measured", no numbers, never zeros', async () => {
    const { file } = await buildTrafficFile({ query: null, now: NOW, trackerSlugs: SLUGS });
    expect(file).toMatchObject({ version: 1, status: 'not-measured', site: null, events: null, outboundClicks: null, entryMode: null });
    expect(file?.reason).toMatch(/POSTHOG_PERSONAL_API_KEY/);
    expect(file?.windows['7d']).toEqual({ start: '2026-12-11', end: '2026-12-18' });
    expect(JSON.stringify(file)).not.toMatch(/"sessions":0/);
    expect(weeklyTrafficLines(file)).toEqual([expect.stringMatching(/^Web traffic: not measured \(missing secret/)]);
  });

  it('uses session entry fields when the probe passes', async () => {
    const { q, seen } = fakePosthog();
    const { file } = await buildTrafficFile({ query: q, now: NOW, trackerSlugs: SLUGS });
    expect(file?.status).toBe('ok');
    expect(file?.entryMode).toBe('session');
    expect(file?.propertiesUsed).toContain('session.$entry_referring_domain');
    expect(seen.find((s) => s.includes('GROUP BY $session_id'))).toContain('session.$entry_pathname');
    expect(file?.site?.['7d']).toMatchObject({ sessions: 5, bots: { sessionsExcluded: 3, pageviewsWithoutSession: 2 } });
    expect(file?.site?.['30d'].bots.pageviewsWithoutSession).toBe(7);
    expect(file?.events?.custom).toEqual([{ event: 'tracker_viewed', d7: 9, d30: 30, custom: true }]);
    expect(file?.outboundClicks?.total).toEqual({ d7: 1, d30: 2 });
    expect(file?.sources.probe).toMatch(/^ok/);
  });

  it('falls back to the first pageview when the session fields do not exist', async () => {
    const { q, seen } = fakePosthog({ probeFails: true });
    const { file } = await buildTrafficFile({ query: q, now: NOW, trackerSlugs: SLUGS });
    expect(file?.entryMode).toBe('event');
    expect(seen.find((s) => s.includes('GROUP BY $session_id'))).not.toContain('session.$entry');
    expect(file?.sources.probe).toMatch(/not available/);
  });

  it('a failed optional query is a reason, not a red job', async () => {
    const { q } = fakePosthog({ eventsFail: true });
    const { file } = await buildTrafficFile({ query: q, now: NOW, trackerSlugs: SLUGS });
    expect(file?.events).toBeNull();
    expect(file?.sources.events).toMatch(/^error/);
    expect(file?.notMeasured.some((n) => n.startsWith('custom event counts'))).toBe(true);
  });

  it('a failed sessions query writes nothing', async () => {
    const { q } = fakePosthog({ sessionsFail: true });
    const r = await buildTrafficFile({ query: q, now: NOW, trackerSlugs: SLUGS });
    expect(r.file).toBeNull();
    expect(r.error).toMatch(/HTTP 500/);
  });

  it('weekly lines: sessions, channels, entry pages', async () => {
    const { q } = fakePosthog();
    const { file } = await buildTrafficFile({ query: q, now: NOW, trackerSlugs: SLUGS });
    const lines = weeklyTrafficLines(file);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Web traffic, last 7 days: 5 sessions, 5 visitors (1 returning), 1.6 pages/session, 60% single-page.');
    expect(lines[1]).toBe('Channels: search 40%, ai 20%, own 20%, social 20%.');
    expect(lines[2]).toBe('Entry pages: tracker 40%, about 20%, event 20%, home 20%.');
  });

  it('keeps the file small', async () => {
    const { q } = fakePosthog();
    const { file } = await buildTrafficFile({ query: q, now: NOW, trackerSlugs: SLUGS });
    expect(JSON.stringify(file).length).toBeLessThan(40_000);
  });
});
