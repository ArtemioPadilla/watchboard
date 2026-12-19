/**
 * RSS digest items (2026-12 audit, item 7): links that exist, the hour the
 * update was written, no empty "No new dated events…" items. Fixtures are the
 * real yemen-conflict digests of 2026-12-16/18.
 */
import { describe, it, expect, vi } from 'vitest';
import { digestEvent, digestFeedItems, digestPubDate, isHollowDigest, type KnownEvent } from '../src/lib/rss-digests';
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
  it('links the event the digest is about, not the first id it recorded', () => {
    const [item] = digestFeedItems('yemen-conflict', [BEDOUIN], TIMELINE, '/', SITE);
    expect(item.link).toBe('/yemen-conflict/events/2026-12-16-houthi-media-bedouin-tents-attack-13-killed-dec-16/');
    expect(item.link).not.toContain('#digest-');
    // The old item URL stays the guid, so readers do not show the item again.
    expect(item.customData).toContain('<guid isPermaLink="false">https://watchboard.dev/yemen-conflict/#digest-2026-12-18</guid>');
  });

  it('links the dashboard when the digest names no known event', () => {
    const items = digestFeedItems('yemen-conflict', [{ ...BEDOUIN, eventIds: ['renamed-since'] }, NIGHTLY], TIMELINE, '/', SITE);
    expect(items.map((i) => i.link)).toEqual(['/yemen-conflict/', '/yemen-conflict/']);
    expect(items.map((i) => i.customData.match(/#digest-[\d-]+/)![0])).toEqual(['#digest-2026-12-18', '#digest-2026-12-15']);
  });

  it('dates an item by generatedAt, not midnight', () => {
    expect(digestPubDate(BEDOUIN).toISOString()).toBe('2026-12-18T02:46:09.027Z');
    expect(digestPubDate(NIGHTLY).toISOString()).toBe('2026-12-15T00:00:00.000Z');
    // A generatedAt of another day (a backfilled digest) is not trusted.
    expect(digestPubDate({ ...BEDOUIN, provenance: { ...BEDOUIN.provenance, generatedAt: '2026-12-20T09:00:00Z' } }).toISOString()).toBe('2026-12-18T00:00:00.000Z');
  });

  it('leaves out "No new dated events…" digests, keeping the numbering of the old links', () => {
    expect(isHollowDigest(HOLLOW)).toBe(true);
    expect(isHollowDigest(NIGHTLY)).toBe(false);
    expect(isHollowDigest(BEDOUIN)).toBe(false);
    const twoOnADay = [{ ...HOLLOW, date: '2026-12-18' }, BEDOUIN];
    const items = digestFeedItems('yemen-conflict', twoOnADay, TIMELINE, '/', SITE);
    expect(items).toHaveLength(1);
    expect(items[0].customData).toContain('#digest-2026-12-18-2<');
  });

  it('picks no event among several when the summary matches none clearly', () => {
    const events = new Map<string, KnownEvent>([
      ['a', { id: 'a', title: 'Strike on port', resolvedDate: '2026-12-16' }],
      ['b', { id: 'b', title: 'Strike on depot', resolvedDate: '2026-12-16' }],
    ]);
    expect(digestEvent({ date: '2026-12-16', summary: 'Fighting continued.', eventIds: ['a', 'b'] }, events)).toBeNull();
    expect(digestEvent({ date: '2026-12-16', summary: 'x', eventIds: ['b'] }, events)?.id).toBe('b');
  });
});

vi.mock('../src/lib/tracker-registry', () => ({ loadAllTrackers: () => [{ slug: 'yemen-conflict', name: 'Yemen Conflict Tracker', status: 'active' }] }));
vi.mock('../src/lib/data', () => ({ loadTrackerData: () => ({ digests: [BEDOUIN, HOLLOW, NIGHTLY], timeline: TIMELINE }) }));

describe('the feeds use it', () => {
  const xmlOf = async (mod: { GET: unknown }, props: unknown = {}) =>
    (await (await (mod.GET as (c: unknown) => Promise<Response>)({ site: SITE, props })).text());

  it.each([
    ['/rss.xml', () => import('../src/pages/rss.xml'), {}],
    ['/[tracker]/rss.xml', () => import('../src/pages/[tracker]/rss.xml'), { config: { slug: 'yemen-conflict', name: 'Yemen Conflict Tracker' } }],
    ['/rss/breaking.xml', () => import('../src/pages/rss/breaking.xml'), {}],
  ])('%s: no #digest- link, no hollow item, real hour', async (_name, load, props) => {
    const xml = await xmlOf(await load(), props);
    expect(xml).not.toMatch(/<link>[^<]*#digest-/);
    expect(xml).not.toContain('No new dated events');
    expect(xml).toContain('<link>https://watchboard.dev/yemen-conflict/events/2026-12-16-houthi-media-bedouin-tents-attack-13-killed-dec-16/</link>');
    expect(xml).toContain('<pubDate>Fri, 18 Dec 2026 02:46:09 GMT</pubDate>');
    expect([...xml.matchAll(/<guid[^>]*>/g)].every((m) => m[0] === '<guid isPermaLink="false">')).toBe(true);
  });
});
