/**
 * The items of the news feeds: one per event, with a guid that never moves
 * (24 Dec 2026), and the digests that tell what no event does, without the
 * empty "No new dated events…" ones. Fixtures are the real yemen-conflict
 * digests of 2026-12-16/18.
 */
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { breakingFeedItems, digestPubDate, eventPubDate, isHollowDigest, topicFeedItems } from '../src/lib/rss-digests';
import type { TimelineEra } from '../src/lib/schemas';

const SITE = new URL('https://watchboard.dev');

const BEDOUIN = {
  date: '2026-12-18', title: 'Breaking: Houthi media said 13 people were killed in an attack on Bedouin tents in Yemen on 16…',
  summary: 'Houthi media said 13 people were killed in an attack on Bedouin tents in Yemen on 16 December 2026; Reuters said the report was unconfirmed.',
  sectionsUpdated: ['events', 'meta'], source: 'breaking' as const,
  eventIds: ['saudi-intercepts-houthi-cruise-missile-riyadh-dec-16', 'houthi-media-bedouin-tents-attack-13-killed-dec-16'],
  provenance: { method: 'llm' as const, model: 'claude', generatedAt: '2026-12-18T02:46:09.027Z', pipeline: 'hourly-scan' },
};
const HOLLOW = {
  date: '2026-12-16', title: 'Yemen Conflict Update — Dec 16, 2026',
  summary: "No new dated events were found for Dec 16. The displacement KPI was raised to 378,000+ on UNICEF's Sep 3–Nov 29 count.",
  sectionsUpdated: ['kpis'], source: 'daily' as const,
  provenance: { method: 'llm' as const, model: 'claude', generatedAt: '2026-12-16T14:18:26Z', pipeline: 'update-data' },
};
const NIGHTLY = {
  date: '2026-12-15', title: 'Yemen Conflict Update — Dec 15, 2026',
  summary: 'Humanitarian indicators were refreshed: the UN now cites 18.3 million Yemenis as acutely food insecure.',
  sectionsUpdated: ['kpis'], source: 'daily' as const,
};
const TIMELINE = [{
  era: 'Events',
  events: [
    { id: 'saudi-intercepts-houthi-cruise-missile-riyadh-dec-16', year: 'Dec 16, 2026', title: 'Saudi Arabia intercepts Houthi cruise missile fired toward Riyadh', type: 'military', active: false, detail: '', sources: [] },
    { id: 'houthi-media-bedouin-tents-attack-13-killed-dec-16', year: 'Dec 16, 2026', title: 'Houthi media says 13 killed in attack on Bedouin tents; Reuters notes report unconfirmed', type: 'military', active: false, detail: '', sources: [] },
  ],
}] as unknown as TimelineEra[];

describe('rss-digests', () => {
  const NOW = new Date('2026-12-18T12:00:00Z');
  const feed = (digests: never[] | unknown[], timeline = TIMELINE) => topicFeedItems('yemen-conflict', digests as never, timeline, '/', SITE, { now: NOW });
  const guid = (i: { customData: string }) => i.customData.match(/<guid isPermaLink="false">([^<]+)</)![1];

  it('every event of the topic is an item, linked to its page, whatever the digests kept', () => {
    const items = feed([BEDOUIN]);
    expect(items.map((i) => i.link)).toEqual([
      '/yemen-conflict/events/2026-12-16-saudi-intercepts-houthi-cruise-missile-riyadh-dec-16/',
      '/yemen-conflict/events/2026-12-16-houthi-media-bedouin-tents-attack-13-killed-dec-16/',
    ]);
  });

  it('the guid of a story does not move when another one arrives or its date is corrected', () => {
    const before = feed([]).map(guid);
    const more = structuredClone(TIMELINE);
    more[0].events[0].year = 'Dec 17, 2026';
    more[0].events.unshift({ ...more[0].events[0], id: 'new-one', title: 'New one', year: 'Dec 18, 2026' });
    const after = feed([], more).map(guid);
    expect(after).toHaveLength(3);
    expect(after).toEqual(expect.arrayContaining(before));
    expect(before[0]).toBe('https://watchboard.dev/yemen-conflict/#event-saudi-intercepts-houthi-cruise-missile-riyadh-dec-16');
  });

  it('a digest is an item only for what no event tells, and never says "Breaking:"', () => {
    const items = feed([BEDOUIN, NIGHTLY, { ...NIGHTLY, date: '2026-12-26', title: 'Breaking: rial falls', provenance: { ...HOLLOW.provenance, generatedAt: '2026-12-26T14:18:26Z' } }]);
    expect(items.filter((i) => i.link === '/yemen-conflict/').map((i) => [i.title, guid(i).split('#')[1]])).toEqual([
      ['rial falls', 'digest-2026-12-26T14:18:26Z'],
      ['Yemen Conflict Update — Dec 15, 2026', 'digest-2026-12-15'],
    ]);
  });

  it('says so when an event is unverified', () => {
    const t = structuredClone(TIMELINE);
    Object.assign(t[0].events[1], { status: 'unverified', detail: 'Thirteen killed.' });
    expect(feed([], t).map((i) => i.description.startsWith('Unverified:'))).toEqual([false, true]);
  });

  it('the urgent feed keeps the events of every update of the day, not the last one', () => {
    const digest = { ...BEDOUIN, eventIds: ['houthi-media-bedouin-tents-attack-13-killed-dec-16'], dayEventIds: BEDOUIN.eventIds };
    const items = breakingFeedItems('yemen-conflict', [digest], TIMELINE, '/', SITE);
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.customData.endsWith('<category>breaking</category>'))).toBe(true);
  });

  it('an event is dated when it was filed, if that is known', () => {
    expect(eventPubDate({ resolvedDate: '2026-12-16', lastUpdated: '2026-12-18T02:45:41Z' }).toISOString()).toBe('2026-12-18T02:45:41.000Z');
    expect(eventPubDate({ resolvedDate: '1916-07-01', lastUpdated: '2026-12-18' }).toISOString()).toBe('1916-07-01T00:00:00.000Z');
  });

  it('dates an item by generatedAt, not midnight', () => {
    expect(digestPubDate(BEDOUIN).toISOString()).toBe('2026-12-18T02:46:09.027Z');
    expect(digestPubDate(NIGHTLY).toISOString()).toBe('2026-12-15T00:00:00.000Z');
    // A generatedAt of another day (a backfilled digest) is not trusted.
    expect(digestPubDate({ ...BEDOUIN, provenance: { ...BEDOUIN.provenance, generatedAt: '2026-12-20T09:00:00Z' } }).toISOString()).toBe('2026-12-18T00:00:00.000Z');
  });

  it('leaves out "No new dated events…" digests', () => {
    expect(isHollowDigest(HOLLOW)).toBe(true);
    expect(isHollowDigest(NIGHTLY)).toBe(false);
    expect(isHollowDigest(BEDOUIN)).toBe(false);
    expect(feed([HOLLOW], []).length).toBe(0);
  });
});

vi.mock('../src/lib/tracker-registry', () => ({ loadAllTrackers: () => [{ slug: 'yemen-conflict', name: 'Yemen Conflict Tracker', shortName: 'Yemen', status: 'active' }] }));
vi.mock('../src/lib/data', () => ({ loadTrackerData: () => ({ digests: [BEDOUIN, HOLLOW, NIGHTLY], timeline: TIMELINE }) }));

describe('the feeds use it', () => {
  beforeAll(() => { vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') }); });
  afterAll(() => { vi.useRealTimers(); });

  const xmlOf = async (mod: { GET: unknown }, props: unknown = {}) =>
    (await (await (mod.GET as (c: unknown) => Promise<Response>)({ site: SITE, props })).text());

  it.each([
    ['/rss.xml', () => import('../src/pages/rss.xml'), {}],
    ['/[tracker]/rss.xml', () => import('../src/pages/[tracker]/rss.xml'), { config: { slug: 'yemen-conflict', name: 'Yemen Conflict Tracker', shortName: 'Yemen' } }],
    ['/rss/breaking.xml', () => import('../src/pages/rss/breaking.xml'), {}],
  ])('%s: no #digest- link, no hollow item, no jargon', async (_name, load, props) => {
    const xml = await xmlOf(await load(), props);
    expect(xml).not.toMatch(/<link>[^<]*#digest-/);
    expect(xml).not.toContain('No new dated events');
    expect(xml).toContain('<link>https://watchboard.dev/yemen-conflict/events/2026-12-16-houthi-media-bedouin-tents-attack-13-killed-dec-16/</link>');
    expect(xml).not.toMatch(/Breaking:|Intelligence Dashboard/i);
    expect([...xml.matchAll(/<guid[^>]*>/g)].every((m) => m[0] === '<guid isPermaLink="false">')).toBe(true);
  });
});

describe('the photo of an item', () => {
  it("is the event's own usable one, escaped, and nothing when it has none", () => {
    const e = (id: string, media?: unknown[]) => ({ id, year: 'Dec 16, 2026', title: id, type: 'military', active: false, detail: '', sources: [], media });
    const timeline = [{ era: 'E', events: [
      e('with', [{ type: 'image', url: 'https://news.example/a', thumbnail: 'https://img.example/a.jpg?w=1&h=2' }]),
      e('page-as-photo', [{ type: 'image', url: 'https://news.example/b', thumbnail: 'https://news.example/b' }]),
      e('plain-http', [{ type: 'image', url: 'https://news.example/c', thumbnail: 'http://img.example/c.jpg' }]),
      e('none'),
    ] }] as unknown as TimelineEra[];
    const xml = Object.fromEntries(topicFeedItems('t', [], timeline, '/', SITE, { now: new Date('2026-12-17T00:00:00Z') }).map((i) => [i.title, i.customData]));
    expect(xml.with).toContain('url="https://img.example/a.jpg?w=1&amp;h=2" medium="image"');
    for (const id of ['page-as-photo', 'plain-http', 'none']) expect(xml[id]).not.toContain('media:content');
  });
});
