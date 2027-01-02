import { describe, expect, it } from 'vitest';
import { buildPushNotices, feedGuid, NOTICE_BODY_LIMIT, NOTICE_HOURS } from './push-notices';
import type { SentEntry } from './telegram-updates';
import type { StoryPost } from './telegram-stories';

const NOW = new Date('2026-12-25T18:00:00Z');
const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const post = (over: Partial<StoryPost> = {}): StoryPost => ({
  tracker: 'peru', eventIds: ['bus'], titles: ['Landslide buries bus in Peru', 'Later title'], said: [], deaths: 0, kinds: [], head: '', foot: '', viaPhoto: true,
  text: 'Landslide buries bus in Peru. Rescuers are searching.', url: 'https://watchboard.dev/peru/events/2026-12-25-bus/', updates: [], touchedAt: at(1), ...over,
});
const entry = (over: Partial<SentEntry> = {}): SentEntry => ({ key: 'hourly::peru::1', status: 'sent', sentAt: at(1), telegramMessageId: 7, post: post(), ...over });

describe('buildPushNotices', () => {
  it('a message in the channel is one notice, for every topic that told it', () => {
    const { notices } = buildPushNotices({ entries: [
      entry(),
      entry({ key: 'hourly::latam::1', status: 'merged', post: undefined }),
      entry({ key: 'hourly::disasters::1', status: 'duplicate', telegramMessageId: undefined, post: undefined, reason: 'same story as hourly::peru::1' }),
      entry({ key: 'hourly::chile::1', status: 'duplicate', telegramMessageId: undefined, post: undefined, reason: 'same story as hourly::chile::0' }),
    ] }, NOW);
    expect(notices).toEqual([{
      id: 'hourly::peru::1', at: at(1), trackers: ['peru', 'latam', 'disasters'], guids: [feedGuid('peru', 'bus')],
      title: 'Landslide buries bus in Peru', body: 'Rescuers are searching.',
      url: 'https://watchboard.dev/peru/events/2026-12-25-bus/?utm_source=push&utm_medium=notification&utm_campaign=urgent',
    }]);
  });

  it('edits, the roundup, refused posts and yesterday announce nothing', () => {
    expect(buildPushNotices({ entries: [
      entry({ status: 'merged' }), entry({ status: 'roundup' }), entry({ status: 'rejected' }), entry({ status: 'unknown' }),
      entry({ key: 'roundup::2026-12-25' }), entry({ sentAt: at(NOTICE_HOURS + 1) }), entry({ post: undefined }),
    ] }, NOW).notices).toEqual([]);
  });

  it('carries the photo of its own events, and none when they have none', () => {
    const log = { entries: [entry({ post: post({ eventIds: ['bare', 'bus'] }) }), entry({ key: 'hourly::b::1', post: post({ eventIds: ['bare'] }) })] };
    const { notices } = buildPushNotices(log, NOW, (t, id) => (t === 'peru' && id === 'bus' ? 'https://img.example/bus.jpg' : undefined));
    expect(notices.map((n) => n.image)).toEqual(['https://img.example/bus.jpg', undefined]);
    expect('image' in notices[1]).toBe(false);
  });

  it('two different tolls never share an alert', () => {
    const one = (text: string) => buildPushNotices({ entries: [entry({ post: post({ titles: ['Russian attacks kill at least 12 across Ukraine'], text }) })] }, NOW).notices[0].body;
    expect(one('Russian attacks killed at least 10 people and injured 66 over the past day.')).toBe('');
    expect(one('Russian attacks killed at least 12 people, officials said.')).toContain('officials said');
  });

  it('newest first, with a short body', () => {
    const { notices } = buildPushNotices({ entries: [entry({ key: 'hourly::a::1', sentAt: at(5) }), entry({ key: 'hourly::b::1', post: post({ text: 'word '.repeat(200) }) })] }, NOW);
    expect(notices.map((n) => n.id)).toEqual(['hourly::b::1', 'hourly::a::1']);
    expect(notices[0].body.length).toBeLessThanOrEqual(NOTICE_BODY_LIMIT + 1);
  });
});
