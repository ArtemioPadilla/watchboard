import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  blueskyFeedToCandidates,
  parseTelegramPreview,
  pollBluesky,
  pollTelegram,
  type BskyFeedItem,
} from './realtime-sources';
import { SOURCE_FETCH_TIMEOUT_MS, type SkipCounts } from '../../scripts/hourly-types';

const NOW = new Date('2026-12-08T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const acct = { handle: 'bnonews.com', tier: 2 as const };

const post = (rkey: string, createdAt: string | undefined, extra: Partial<BskyFeedItem> = {}): BskyFeedItem => ({
  post: {
    uri: `at://did:plc:bno/app.bsky.feed.post/${rkey}`,
    author: { handle: 'bnonews.com' },
    record: { text: `Headline ${rkey} with enough words`, ...(createdAt ? { createdAt } : {}) },
  },
  ...extra,
});

describe('blueskyFeedToCandidates', () => {
  it('drops an old pinned post, which used to come back as new every 48 h', () => {
    // The 2026-12 audit: an old BNONews "airstrikes on Venezuela" post was
    // picked up 32 times because it stayed pinned at the top of the feed.
    const pinned = post('venezuela', '2026-01-03T06:00:00Z', {
      reason: { $type: 'app.bsky.feed.defs#reasonPin' },
    });
    const skipped: SkipCounts = {};
    expect(blueskyFeedToCandidates(acct, [pinned, post('fresh', hoursAgo(1))], NOW, skipped).map((c) => c.url))
      .toEqual(['https://bsky.app/profile/bnonews.com/post/fresh']);
    expect(skipped).toEqual({ pinned: 1 });
  });

  it('drops an old post even if Bluesky stops marking it as pinned', () => {
    const skipped: SkipCounts = {};
    expect(blueskyFeedToCandidates(acct, [post('venezuela', '2026-01-03T06:00:00Z')], NOW, skipped)).toEqual([]);
    expect(skipped).toEqual({ 'too-old': 1 });
  });

  it('skips reposts, marked or not (their URI belongs to another author)', () => {
    const marked = post('rp1', hoursAgo(1), { reason: { $type: 'app.bsky.feed.defs#reasonRepost' } });
    const unmarked = post('rp2', hoursAgo(1));
    unmarked.post.author = { handle: 'someone-else.bsky.social' };
    const skipped: SkipCounts = {};
    expect(blueskyFeedToCandidates(acct, [marked, unmarked], NOW, skipped)).toEqual([]);
    expect(skipped).toEqual({ repost: 2 });
  });

  it('stamps the candidate with the post date, not the scan time', () => {
    const [c] = blueskyFeedToCandidates(acct, [post('a', '2026-12-08T10:15:00Z')], NOW);
    expect(c.timestamp).toBe('2026-12-08T10:15:00.000Z');
  });

  it('falls back to indexedAt and drops undated posts', () => {
    const withIndexed = post('b', undefined);
    withIndexed.post.indexedAt = hoursAgo(2);
    const skipped: SkipCounts = {};
    const out = blueskyFeedToCandidates(acct, [withIndexed, post('c', undefined)], NOW, skipped);
    expect(out.map((c) => c.timestamp)).toEqual([hoursAgo(2)]);
    expect(skipped).toEqual({ undated: 1 });
  });
});

const tgBlock = (id: number, text: string, datetime?: string) => `
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="BNONews/${id}">
    <div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div>
    <time class="message_video_duration">0:15</time>
    <a class="tgme_widget_message_date" href="https://t.me/BNONews/${id}">${
      datetime ? `<time datetime="${datetime}" class="time">10:00</time>` : ''
    }</a>
  </div>
</div>`;

describe('parseTelegramPreview', () => {
  const ch = { slug: 'BNONews', tier: 2 as const };

  it('uses each message date and drops old and undated messages', () => {
    // A February F-16 clip still on the preview page was alerted four times.
    const html = [
      tgBlock(1, 'F-16 clip from February, old news', '2026-02-10T08:00:00+00:00'),
      tgBlock(2, 'Message without a date element'),
      tgBlock(3, 'Fresh breaking message here', '2026-12-08T11:00:00+00:00'),
    ].join('');
    const skipped: SkipCounts = {};
    const out = parseTelegramPreview(html, ch, 10, NOW, skipped);
    expect(out.map((c) => [c.url, c.timestamp])).toEqual([
      ['https://t.me/BNONews/3', '2026-12-08T11:00:00.000Z'],
    ]);
    expect(skipped).toEqual({ 'too-old': 1, undated: 1 });
  });

  it('takes the newest messages (the page lists them oldest first)', () => {
    const html = [1, 2, 3, 4].map((i) => tgBlock(i, `Message number ${i} text`, hoursAgo(5 - i))).join('');
    expect(parseTelegramPreview(html, ch, 2, NOW).map((c) => c.url))
      .toEqual(['https://t.me/BNONews/4', 'https://t.me/BNONews/3']);
  });
});

describe('source timeouts (P-07)', () => {
  afterEach(() => { vi.useRealTimers(); });

  const tgPage = tgBlock(7, 'Fresh breaking message here', hoursAgo(1));
  const channels = [
    { slug: 'hangs', tier: 3 as const },
    { slug: 'BNONews', tier: 2 as const },
  ];
  // Never resolves and ignores the abort signal: the worst case.
  const fetchImpl = async (url: string) =>
    url.includes('/hangs') ? new Promise<Response>(() => {}) : new Response(tgPage, { status: 200 });

  it('a Telegram channel that never answers costs at most the default budget (< 16 s), and the others are processed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const start = Date.now();
    let done = false;
    const p = pollTelegram(10, { telegramChannels: channels, fetchImpl, now: NOW }).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(SOURCE_FETCH_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const out = await p;
    expect(Date.now() - start).toBeLessThan(16_000);
    expect(out.map((c) => c.url)).toEqual(['https://t.me/BNONews/7']);
  });

  it('a hung Bluesky account does not hold the others (real timers)', async () => {
    const start = Date.now();
    const out = await pollBluesky(10, {
      now: NOW,
      timeoutMs: 100,
      blueskyAccounts: [{ handle: 'hangs.bsky.social', tier: 3 }, acct],
      getAuthorFeed: async (actor) => (actor === 'hangs.bsky.social' ? new Promise(() => {}) : [post('ok', hoursAgo(1))]),
    });
    expect(Date.now() - start).toBeLessThan(2_000);
    expect(out.map((c) => c.url)).toEqual(['https://bsky.app/profile/bnonews.com/post/ok']);
  });

  it('passes an abort signal to the request', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    await pollTelegram(10, {
      telegramChannels: [channels[1]], now: NOW,
      fetchImpl: async (_u, init) => { seen.push(init.signal ?? undefined); return new Response(tgPage); },
    });
    expect(seen[0]).toBeInstanceOf(AbortSignal);
  });
});

describe('source-health observations (2026-12-20)', () => {
  it('pollBluesky and pollTelegram report one observation per account/channel, failures included', async () => {
    const { pollBluesky, pollTelegram } = await import('./realtime-sources');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = new Date('2026-12-20T12:00:00Z');
    const obs: { id: string; ok: boolean; newestItemAt: string | null }[] = [];
    await pollBluesky(10, {
      now,
      blueskyAccounts: [{ handle: 'a.com', tier: 2 }, { handle: 'b.com', tier: 2 }],
      getAuthorFeed: async (actor) => {
        if (actor === 'b.com') throw new Error('boom');
        return [{ post: { uri: 'at://x/app.bsky.feed.post/1', author: { handle: 'a.com' }, record: { text: 'Old post', createdAt: '2026-12-10T00:00:00Z' } } }];
      },
      onObservation: (o) => obs.push(o),
    });
    await pollTelegram(10, {
      now,
      telegramChannels: [{ slug: 'chan', tier: 3 }],
      fetchImpl: async () => new Response('<div class="tgme_widget_message_wrap"><div data-post="chan/5"><time datetime="2026-12-20T11:00:00+00:00"></time></div></div>'),
      onObservation: (o) => obs.push(o),
    });
    expect(obs).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'bsky:a.com', ok: true, newestItemAt: '2026-12-10T00:00:00.000Z' }),
      expect.objectContaining({ id: 'bsky:b.com', ok: false }),
      // A photo-only message has no text but still proves the channel is alive.
      expect.objectContaining({ id: 'tg:chan', ok: true, newestItemAt: '2026-12-20T11:00:00.000Z' }),
    ]));
  });
});
