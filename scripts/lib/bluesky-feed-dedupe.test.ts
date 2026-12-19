import { describe, it, expect } from 'vitest';
import { postKey, recentOwnPostIndex, type FeedAgentLike, duplicateOfPosted, postedRefs, eventKey, type PostedRef } from './bluesky-feed-dedupe';

const NOW = Date.parse('2026-09-24T12:00:00Z');
const agent = (feed: Array<{ uri: string; text: string; createdAt: string }>): FeedAgentLike => ({
  getAuthorFeed: async () => ({ data: { feed: feed.map(f => ({ post: { uri: f.uri, record: { text: f.text, createdAt: f.createdAt } } })) } }),
});

describe('postKey', () => {
  it('collapses whitespace, lower-cases and cuts at 120 chars', () => {
    expect(postKey('  🔴 Gaza   War\n\nDetails ')).toBe('🔴 gaza war details');
    expect(postKey('x'.repeat(300))).toHaveLength(120);
  });
});

describe('recentOwnPostIndex', () => {
  it('indexes posts inside the window only', async () => {
    const idx = await recentOwnPostIndex(agent([
      { uri: 'at://1', text: 'Fresh post', createdAt: '2026-09-24T08:00:00Z' },
      { uri: 'at://2', text: 'Old post', createdAt: '2026-09-22T08:00:00Z' },
    ]), 'did:plc:bot', NOW, 24 * 3600_000);
    expect(idx.get(postKey('Fresh post'))).toBe('at://1');
    expect(idx.has(postKey('Old post'))).toBe(false);
  });
  it('returns an empty index when the feed call fails (it never blocks posting)', async () => {
    const failing: FeedAgentLike = { getAuthorFeed: async () => { throw new Error('503'); } };
    expect((await recentOwnPostIndex(failing, 'did:plc:bot', NOW, 24 * 3600_000)).size).toBe(0);
  });
});

// Real posts of the week to 2026-12-19 (public/_social/queue-2026-12-1*.json).
describe('duplicateOfPosted', () => {
  const PARDON = 'https://watchboard.dev/venezuela/events/2026-12-14-rodriguez-largest-presidential-pardon-dec-14-2026';
  const posted: PostedRef[] = [
    { tracker: 'venezuela', link: PARDON, at: '2026-12-15T22:22:00Z', text: "Acting President Delcy Rodríguez announced what she calls Venezuela's largest presidential pardon." },
    {
      tracker: 'ukraine-war', at: '2026-12-15T14:31:00Z',
      link: 'https://watchboard.dev/ukraine-war/events/2026-12-15-first-plane-ukrainian-pows-lands-belarus-prisoner-exchange-20261215',
      text: 'A first plane carrying Ukrainian prisoners of war landed in Belarus on Dec 15 as a large Russia-Ukraine prisoner exchange began, Le Monde reported.',
    },
  ];

  it('posts an event page once a week per account (the Venezuela pardon went out twice in 10 h)', () => {
    const again = { tracker: 'venezuela', link: `${PARDON}?utm_source=bluesky`, text: 'Acting President Delcy Rodriguez announced on Dec 14 the largest pardon.' };
    expect(duplicateOfPosted(again, posted, new Date('2026-12-16T08:23:00Z'))).toMatch(/^event page already posted on 2026-12-15T22:22Z \(venezuela\)/);
    // The Spanish account's /es/ link is the same page.
    expect(eventKey(PARDON.replace('watchboard.dev/', 'watchboard.dev/es/'))).toBe(eventKey(PARDON));
    expect(duplicateOfPosted(again, posted, new Date('2026-12-23T00:00:00Z'))).toBeNull();
  });

  it('does not post a sibling tracker\'s copy of the same story (prisoner exchange on ukraine-war, then ukraine)', () => {
    const sibling = {
      tracker: 'ukraine',
      link: 'https://watchboard.dev/ukraine/events/2026-12-15-largest-prisoner-swap-first-stage-dec15-2026',
      text: 'Ukraine and Russia swapped 500 prisoners each in Belarus on Dec 15, the first stage of the largest prisoner exchange of the war, with US and UAE mediation.',
    };
    expect(duplicateOfPosted(sibling, posted, new Date('2026-12-17T20:41:00Z'))).toMatch(/^same story as the ukraine-war post/);
  });

  it('leaves different stories alone: another day, another subject, or a dashboard link', () => {
    const other = { tracker: 'ukraine', link: 'https://watchboard.dev/ukraine/events/2026-12-18-ukraine-strikes-kerch-bridge', text: 'Ukraine struck the Kerch bridge linking annexed Crimea to Russia, a Moscow-installed official confirmed.' };
    expect(duplicateOfPosted(other, posted, new Date('2026-12-18T12:00:00Z'))).toBeNull();
    const sameDayOther = { tracker: 'russia', link: 'https://watchboard.dev/russia/events/2026-12-15-ruble-falls', text: 'The ruble fell past 110 per dollar on Dec 15 as oil export revenue dropped.' };
    expect(duplicateOfPosted(sameDayOther, posted, new Date('2026-12-15T20:00:00Z'))).toBeNull();
    expect(duplicateOfPosted({ tracker: 'venezuela', link: 'https://watchboard.dev/venezuela/', text: 'x' }, posted, new Date('2026-12-16T00:00:00Z'))).toBeNull();
  });

  it('reads what an account posted from its queue entries', () => {
    const refs = postedRefs([
      { tracker: 'a', link: 'L', text: 't', postedTo: { bluesky: { at: '2026-12-15T10:00:00Z' } } },
      { tracker: 'b', link: 'L2', text: 't', postedTo: { bluesky_es: { at: '2026-12-15T10:00:00Z' } } },
      { tracker: 'c', link: 'L3', text: 't' },
    ], 'bluesky');
    expect(refs.map((r) => r.tracker)).toEqual(['a']);
  });
});
