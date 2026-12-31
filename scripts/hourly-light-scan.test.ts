import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  alertAndRecord, telegramAlertHold, postTelegram, postTelegramDetailed, sendOpsAlert, makeBlueskyPoster, buildPublicAlert, sameStoryPool,
  loadAlertContext, fetchCardThumb, BSKY_BLOB_MAX_BYTES, alertRoute, alertLimits, queueRouted, alsoQueuedNote,
  expiredLogEntries,
} from './hourly-light-scan';
import { buildKeywordIndices, routeCandidate } from '../src/lib/keyword-match';
import { topicKeyOf } from './lib/topic-key';
import type { Candidate, PendingCandidates } from './hourly-types';

const empty = () => ({ seen: [], alerted: [], telegramFailed: [] }) as never;
const cand = {
  title: 't', url: 'u', score: 0.9, tracker: 'gaza-war', topicKey: 'k',
  telegramText: 'text', bluesky: { text: 'text', facets: [], langs: ['en'] }, lang: 'en' as const,
};
const env = { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '@public' };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const netErr = (code?: string) => Object.assign(new TypeError('fetch failed'), code ? { cause: { code } } : {});

describe('alertAndRecord', () => {
  it('writes the alert to disk before anything else can crash', async () => {
    const state = empty() as { alerted: unknown[] };
    const saved: number[] = [];
    const out = await alertAndRecord(state as never, cand,
      { post: async () => 'sent', save: s => saved.push((s as { alerted: unknown[] }).alerted.length), now: () => new Date('2026-09-24T00:00:00Z') });
    expect(out).toEqual({ outcome: 'sent', alertedAt: '2026-09-24T00:00:00.000Z' });
    expect(saved).toEqual([1]);
    expect(state.alerted).toEqual([{ tracker: 'gaza-war', topicKey: 'k', ts: '2026-09-24T00:00:00.000Z', url: 'u' }]);
  });
  it('does not record or save a rejected post (the caller queues it for retry)', async () => {
    const state = empty() as { alerted: unknown[] };
    const save = vi.fn();
    const onUncertain = vi.fn();
    expect(await alertAndRecord(state as never, cand, { post: async () => 'rejected', save, onUncertain })).toEqual({ outcome: 'rejected' });
    expect(save).not.toHaveBeenCalled();
    expect(onUncertain).not.toHaveBeenCalled();
    expect(state.alerted).toEqual([]);
  });
  it('records an unknown outcome as uncertain, saves it and alerts privately', async () => {
    const state = empty() as { alerted: unknown[]; telegramFailed: unknown[] };
    const order: string[] = [];
    const out = await alertAndRecord(state as never, cand, {
      post: async () => 'unknown',
      save: () => order.push('save'),
      onUncertain: () => { order.push('ops'); },
      now: () => new Date('2026-09-24T00:00:00Z'),
    });
    expect(out).toEqual({ outcome: 'unknown', alertedAt: '2026-09-24T00:00:00.000Z' });
    expect(order).toEqual(['save', 'ops']);
    expect(state.alerted).toEqual([{ tracker: 'gaza-war', topicKey: 'k', ts: '2026-09-24T00:00:00.000Z', uncertain: true, url: 'u' }]);
    expect(state.telegramFailed).toEqual([]);
  });
});

// The tracker update for the same story is sent as a reply to the alert
// (telegram-notify.yml reads these fields; only this scan writes state.json).
describe('alertAndRecord keeps what the confirmation needs to answer the alert', () => {
  it('records the Telegram message id and the alerted URL of a sent alert', async () => {
    const state = empty() as { alerted: unknown[] };
    await alertAndRecord(state as never, { ...cand, url: 'https://www.reuters.com/world/a' }, {
      post: async () => ({ outcome: 'sent', messageId: 4321 }), save: () => {}, now: () => new Date('2026-12-15T10:00:00Z'),
    });
    expect(state.alerted).toEqual([{
      tracker: 'gaza-war', topicKey: 'k', ts: '2026-12-15T10:00:00.000Z', url: 'https://www.reuters.com/world/a', telegramMessageId: 4321,
    }]);
  });
  it('keeps the Spanish channel\'s own message id under lang es', async () => {
    const state = empty() as { alerted: unknown[] };
    await alertAndRecord(state as never, { ...cand, lang: 'es' }, {
      post: async () => ({ outcome: 'sent', messageId: 77 }), save: () => {}, now: () => new Date('2026-12-15T10:00:00Z'),
    });
    expect(state.alerted).toEqual([{ tracker: 'gaza-war', topicKey: 'k', ts: '2026-12-15T10:00:00.000Z', lang: 'es', url: 'u', telegramMessageId: 77 }]);
  });
  it('keeps a toll of ten or more, to know it when it is told again', async () => {
    const state = empty() as { alerted: Array<Record<string, unknown>> };
    for (const title of ['Mine collapse kills 25', 'Crash kills 3']) await alertAndRecord(state as never, { ...cand, title }, { post: async () => 'sent', save: () => {} });
    expect(state.alerted.map((a) => a.deaths)).toEqual([25, undefined]);
  });
  it('an uncertain send has no message id to answer', async () => {
    const state = empty() as { alerted: Array<Record<string, unknown>> };
    await alertAndRecord(state as never, cand, { post: async () => ({ outcome: 'unknown' }), save: () => {} });
    expect(state.alerted[0].telegramMessageId).toBeUndefined();
    expect(state.alerted[0].uncertain).toBe(true);
  });
  it('postTelegramDetailed returns the message id Telegram gave', async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: { message_id: 99 } }));
    expect(await postTelegramDetailed('x', { env, fetchImpl: fetchImpl as never })).toEqual({ outcome: 'sent', messageId: 99 });
    expect(await postTelegram('x', { env, fetchImpl: fetchImpl as never })).toBe('sent');
  });
});

// 25 Dec 2026: the Telegram bar of the tracker updates also decides which alerts a phone gets.
describe('alerts below the Telegram bar', () => {
  const now = () => new Date('2026-12-25T10:00:00Z');
  it('go to Bluesky only, and are recorded so that nothing is sent twice', async () => {
    const state = empty() as { alerted: unknown[] };
    const post = vi.fn();
    const postBluesky = vi.fn(async () => ({ outcome: 'posted' }));
    const out = await alertAndRecord(state as never, { ...cand, holdTelegram: 'held from Telegram' } as never, { post, postBluesky: postBluesky as never, save: () => {}, now });
    expect(post).not.toHaveBeenCalled();
    expect(postBluesky).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ outcome: 'sent', held: true });
    expect(state.alerted).toEqual([expect.objectContaining({ tracker: 'gaza-war', telegram: 'held' })]);
    expect(state.alerted[0]).not.toHaveProperty('telegramMessageId');
  });
  it('with no Bluesky configured nothing goes out and nothing is recorded or retried', async () => {
    const state = empty() as { alerted: unknown[] };
    const save = vi.fn();
    const out = await alertAndRecord(state as never, { ...cand, holdTelegram: 'held from Telegram' } as never, { post: vi.fn(), save, now });
    expect(out).toEqual({ outcome: 'rejected', held: true });
    expect(save).not.toHaveBeenCalled();
    expect(state.alerted).toEqual([]);
  });
  it('telegramAlertHold: what is big goes at once, the rest says why it waits', () => {
    const t = { slug: 'drc-conflict' };
    expect(telegramAlertHold('Mine collapse in eastern Congo kills 115', t, 1, now())).toBeNull();
    expect(telegramAlertHold('Explosion kills 14 at market in Goma', t, 3, now())).toBeNull();
    expect(telegramAlertHold('Mine collapse in eastern Congo kills 115', t, 1, now(), { key: 'hourly::drc-conflict::1', messageId: 9, score: 0.7 }))
      .toBe('held from Telegram (the channel has it in message 9, hourly::drc-conflict::1)');
    expect(telegramAlertHold('Trump names new communications director', { slug: 'us-politics' }, 1, now())).toMatch(/^held from Telegram \(relevance \d+ of 55/);
  });
});

describe('postTelegram outcome', () => {
  const post = (fetchImpl: () => Promise<Response>) =>
    postTelegram('text', { env, fetchImpl: fetchImpl as never, timeoutMs: 1000 });

  it('sent on 2xx with a numeric message_id', async () => {
    expect(await post(async () => json(200, { ok: true, result: { message_id: 42 } }))).toBe('sent');
  });
  it('unknown on 2xx without a message_id', async () => {
    expect(await post(async () => json(200, { ok: true }))).toBe('unknown');
  });
  it('rejected on 4xx', async () => {
    expect(await post(async () => json(400, { ok: false, description: 'Bad Request' }))).toBe('rejected');
  });
  it('unknown on 5xx', async () => {
    expect(await post(async () => json(502, { ok: false }))).toBe('unknown');
  });
  it('unknown on a timeout or reset', async () => {
    expect(await post(async () => { throw new DOMException('aborted', 'AbortError'); })).toBe('unknown');
    expect(await post(async () => { throw netErr('ECONNRESET'); })).toBe('unknown');
    expect(await post(async () => { throw netErr(); })).toBe('unknown');
  });
  it('rejected when the request never reached Telegram', async () => {
    for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'])
      expect(await post(async () => { throw netErr(code); })).toBe('rejected');
  });
  it('rejected without credentials, and no request is made', async () => {
    const fetchImpl = vi.fn();
    expect(await postTelegram('text', { env: {}, fetchImpl })).toBe('rejected');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('uncertain sends are never queued for a public retry', () => {
  for (const [name, impl] of [
    ['5xx', async () => json(500, { ok: false })],
    ['throw', async () => { throw netErr('ETIMEDOUT'); }],
  ] as const) {
    it(`a ${name} lands in alerted (uncertain), not telegramFailed`, async () => {
      const state = empty() as { alerted: Array<{ uncertain?: boolean }>; telegramFailed: unknown[] };
      const { outcome: out } = await alertAndRecord(state as never, cand, {
        post: (text) => postTelegram(text, { env, fetchImpl: impl as never }),
        save: () => {},
        onUncertain: () => {},
      });
      // Mirrors main(): only a `rejected` outcome is pushed to telegramFailed.
      if (out === 'rejected') state.telegramFailed.push(cand);
      expect(out).toBe('unknown');
      expect(state.telegramFailed).toEqual([]);
      expect(state.alerted[0].uncertain).toBe(true);
    });
  }
});

describe('sendOpsAlert', () => {
  it('posts to the private chat only', async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: { message_id: 1 } }));
    const ok = await sendOpsAlert('hi', { env: { ...env, TELEGRAM_ALERT_CHAT_ID: '-100private', TELEGRAM_CHANNEL_ID: '@public' }, fetchImpl: fetchImpl as never });
    expect(ok).toBe(true);
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.chat_id).toBe('-100private');
  });
  it('refuses when the alert chat is the public channel', async () => {
    const fetchImpl = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendOpsAlert('hi', { env: { ...env, TELEGRAM_ALERT_CHAT_ID: '@public', TELEGRAM_CHANNEL_ID: '@public' }, fetchImpl })).toBe(false);
    expect(await sendOpsAlert('hi', { env: { ...env, TELEGRAM_ALERT_CHAT_ID: '@public' }, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('is a warning, not a send, without the private chat id', async () => {
    const fetchImpl = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sendOpsAlert('hi', { env, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('light RSS feeds: real publication date (P-06)', () => {
  const NOW = new Date('2026-12-08T12:00:00Z');
  const feed = { url: 'https://example.test/rss', tier: 2 as const, source: 'bbc' };
  const rss = (items: string) => `<?xml version="1.0"?><rss><channel><title>x</title>${items}</channel></rss>`;
  const item = (title: string, pubDate?: string) =>
    `<item><title>${title}</title><link>https://example.test/${encodeURIComponent(title)}</link>${pubDate ? `<pubDate>${pubDate}</pubDate>` : ''}</item>`;

  it('stamps candidates with pubDate and drops stale and undated items', async () => {
    const { parseLightFeedItems } = await import('./hourly-light-scan');
    const skipped = {};
    const out = parseLightFeedItems(rss([
      item('Fresh', 'Tue, 08 Dec 2026 10:30:00 GMT'),
      item('Last week', 'Tue, 01 Dec 2026 10:30:00 GMT'),
      item('Undated'),
    ].join('')), feed, NOW, skipped);
    expect(out.map((c) => [c.title, c.timestamp])).toEqual([['Fresh', '2026-12-08T10:30:00.000Z']]);
    expect(skipped).toEqual({ 'too-old': 1, undated: 1 });
  });

  it('keeps the item description as the candidate\'s feed summary (2026-12-20)', async () => {
    const { parseLightFeedItems } = await import('./hourly-light-scan');
    const xml = rss('<item><title>Landslide in Peru</title><link>https://example.test/p</link><pubDate>Tue, 08 Dec 2026 10:30:00 GMT</pubDate>'
      + '<description><![CDATA[<p>Rescuers searched for <b>survivors</b> on Tuesday after the landslide.</p>]]></description></item>');
    expect(parseLightFeedItems(xml, feed, NOW)[0].summary).toBe('Rescuers searched for survivors on Tuesday after the landslide.');
  });

  it('reads Atom published dates and href links, and single-item feeds', async () => {
    const { parseLightFeedItems } = await import('./hourly-light-scan');
    const atom = `<feed><entry><title>Atom item</title><link href="https://example.test/a"/><published>2026-12-08T09:00:00Z</published></entry></feed>`;
    expect(parseLightFeedItems(atom, feed, NOW).map((c) => [c.url, c.timestamp]))
      .toEqual([['https://example.test/a', '2026-12-08T09:00:00.000Z']]);
  });

  it('no longer polls the dead Reuters RSS feed', async () => {
    const { pollLightFeeds } = await import('./hourly-light-scan');
    const urls: string[] = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await pollLightFeeds({ now: NOW, fetchImpl: async (u) => { urls.push(u); return new Response(rss('')); } });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((u) => /reuters/i.test(u))).toEqual([]);
  });
});

describe('light RSS feeds: timeouts (P-07)', () => {
  const NOW = new Date('2026-12-08T12:00:00Z');
  const feeds = [
    { url: 'https://hangs.test/rss', tier: 2 as const, source: 'hangs' },
    { url: 'https://ok.test/rss', tier: 2 as const, source: 'ok' },
  ];
  const okXml = `<rss><channel><item><title>Fresh item</title><link>https://ok.test/1</link><pubDate>Tue, 08 Dec 2026 11:00:00 GMT</pubDate></item></channel></rss>`;
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('a feed that never answers ends within the 15 s budget (< 16 s) and the other feeds are processed', async () => {
    const { pollLightFeeds } = await import('./hourly-light-scan');
    const { SOURCE_FETCH_TIMEOUT_MS } = await import('./hourly-types');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const start = Date.now();
    let done = false;
    // Never resolves and ignores the abort signal: the worst case.
    const fetchImpl = async (u: string) => (u.startsWith('https://hangs') ? new Promise<Response>(() => {}) : new Response(okXml));
    const p = pollLightFeeds({ feeds, fetchImpl, now: NOW }).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(SOURCE_FETCH_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const out = await p;
    expect(Date.now() - start).toBeLessThan(16_000);
    expect(out.map((c) => c.url)).toEqual(['https://ok.test/1']);
    expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).toMatch(/hangs.test.*timed out after 15000 ms/);
  });

  it('a body that stalls after the headers is also cut off (real timers)', async () => {
    const { pollLightFeeds } = await import('./hourly-light-scan');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stalled = new Response(new ReadableStream({ start() { /* never enqueues, never closes */ } }));
    const start = Date.now();
    const out = await pollLightFeeds({
      feeds, now: NOW, timeoutMs: 100,
      fetchImpl: async (u) => (u.startsWith('https://hangs') ? stalled : new Response(okXml)),
    });
    expect(Date.now() - start).toBeLessThan(2_000);
    expect(out.map((c) => c.url)).toEqual(['https://ok.test/1']);
  });
});

describe('Bluesky copy of the alert (P-10)', () => {
  it('posts to Bluesky after Telegram is sent and the state is saved', async () => {
    const order: string[] = [];
    const state = empty() as { alerted: unknown[] };
    const r = await alertAndRecord(state as never, cand, {
      post: async () => { order.push('telegram'); return 'sent'; },
      save: () => order.push('save'),
      postBluesky: async (rec) => { order.push(`bluesky:${rec.langs[0]}`); return { outcome: 'sent', uri: 'at://x' }; },
    });
    expect(order).toEqual(['telegram', 'save', 'bluesky:en']);
    expect(r.bluesky).toEqual({ outcome: 'sent', uri: 'at://x' });
    // One alert, one record: the cap and cooldown see it once for both channels.
    expect(state.alerted).toHaveLength(1);
  });

  it('a Bluesky failure alerts ops privately and leaves the Telegram outcome alone', async () => {
    const onBlueskyFailed = vi.fn();
    const r = await alertAndRecord(empty(), cand, {
      post: async () => 'sent',
      save: () => {},
      postBluesky: async () => { throw new Error('XRPC down'); },
      onBlueskyFailed,
    });
    expect(r.outcome).toBe('sent');
    expect(r.bluesky).toEqual({ outcome: 'failed', error: 'XRPC down' });
    expect(onBlueskyFailed).toHaveBeenCalledWith(cand, 'XRPC down');
  });

  it('a Telegram rejection posts nothing to Bluesky (the retry will, once)', async () => {
    const postBluesky = vi.fn();
    const r = await alertAndRecord(empty(), cand, { post: async () => 'rejected', save: () => {}, postBluesky });
    expect(r).toEqual({ outcome: 'rejected' });
    expect(postBluesky).not.toHaveBeenCalled();
  });

  it('postTelegram sends exactly the formatted text', async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: { message_id: 7 } }));
    await postTelegram('⚠️ label\nheadline', { env, fetchImpl: fetchImpl as never });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ chat_id: '@public', text: '⚠️ label\nheadline' });
  });

  it('postTelegram sends HTML with the link preview pinned to the tracker page', async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: { message_id: 7 } }));
    await postTelegram('<b>h</b>', { env, fetchImpl: fetchImpl as never, previewUrl: 'https://watchboard.dev/ukraine/' });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toEqual({
      chat_id: '@public', text: '<b>h</b>', parse_mode: 'HTML',
      link_preview_options: { url: 'https://watchboard.dev/ukraine/', prefer_large_media: true },
    });
  });

  it('alertAndRecord hands the alert to the Telegram poster, for its preview URL', async () => {
    const post = vi.fn(async () => 'sent' as const);
    const a = { ...cand, telegramPreviewUrl: 'https://watchboard.dev/gaza-war/' };
    await alertAndRecord(empty(), a, { post, save: () => {} });
    expect(post).toHaveBeenCalledWith('text', a);
  });
});

describe('makeBlueskyPoster', () => {
  const creds = { BLUESKY_HANDLE: 'watchboard.bsky.social', BLUESKY_PASSWORD: 'app-pw' };
  const rec = { text: 'hello', facets: [], langs: ['en'] };
  const fakeClient = (failCreates = 0, landed = false) => {
    const calls = { creates: [] as string[], logins: 0 };
    const store = new Map<string, { uri: string; cid: string }>();
    const c = {
      did: 'did:plc:me',
      async createRecord(i: { rkey: string; record: Record<string, unknown> }) {
        calls.creates.push(i.rkey);
        const out = { uri: `at://did:plc:me/app.bsky.feed.post/${i.rkey}`, cid: 'c' };
        if (calls.creates.length <= failCreates) { if (landed) store.set(i.rkey, out); throw new Error('fetch failed'); }
        store.set(i.rkey, out);
        return out;
      },
      async getRecord(i: { rkey: string }) { const r = store.get(i.rkey); if (!r) throw new Error('nf'); return r; },
    };
    return { calls, login: async () => { calls.logins++; return c; } };
  };

  it('is a clean skip with a warning when the secrets are missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const login = vi.fn();
    const post = makeBlueskyPoster({ env: {}, login });
    expect(await post(rec)).toEqual({ outcome: 'skipped' });
    expect(await post(rec)).toEqual({ outcome: 'skipped' });
    expect(login).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('logs in once per scan and sends langs and createdAt', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const k = fakeClient();
    const post = makeBlueskyPoster({ env: creds, login: k.login, now: () => new Date('2026-12-08T10:00:00Z') });
    expect((await post(rec)).outcome).toBe('sent');
    expect((await post(rec)).outcome).toBe('sent');
    expect(k.calls.logins).toBe(1);
    expect(k.calls.creates).toHaveLength(2);
  });

  it('a lost response is not posted twice', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const k = fakeClient(1, true);
    const post = makeBlueskyPoster({ env: creds, login: k.login, sleep: async () => {} });
    const r = await post(rec);
    expect(r.outcome).toBe('sent');
    expect(k.calls.creates).toHaveLength(1);
  });

  it('reports failed when every attempt fails and nothing landed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const k = fakeClient(99);
    const post = makeBlueskyPoster({ env: creds, login: k.login, sleep: async () => {}, delaysMs: [0, 0] });
    expect(await post(rec)).toEqual({ outcome: 'failed', error: 'fetch failed' });
    expect(new Set(k.calls.creates).size).toBe(1);
  });

  const card = {
    uri: 'https://watchboard.dev/ukraine/?utm_source=bluesky&utm_medium=alert',
    title: 'Ukraine History Tracker · Watchboard',
    description: 'Intelligence dashboard.',
    thumbUrl: 'https://watchboard.dev/og/ukraine.png',
  };
  it('posts the tracker as a link card, its image uploaded once even when the post is retried', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const k = fakeClient(1, false);
    const uploads: string[] = [];
    const records: Record<string, unknown>[] = [];
    const login = async () => {
      const c = await k.login();
      return {
        ...c,
        createRecord: async (i: { repo: string; collection: string; rkey: string; record: Record<string, unknown> }) => { records.push(i.record); return c.createRecord(i); },
        uploadBlob: async (_d: Uint8Array, mime: string) => { uploads.push(mime); return { ref: 'blob1', mimeType: mime }; },
      };
    };
    const fetchThumb = vi.fn(async () => ({ data: new Uint8Array([1, 2, 3]), mime: 'image/jpeg' }));
    const post = makeBlueskyPoster({ env: creds, login, fetchThumb, sleep: async () => {} });
    expect((await post({ ...rec, card })).outcome).toBe('sent');
    expect(fetchThumb).toHaveBeenCalledTimes(1);
    expect(uploads).toEqual(['image/jpeg']);
    expect(k.calls.creates).toHaveLength(2);
    expect(new Set(k.calls.creates).size).toBe(1);
    for (const r of records) {
      expect(r).not.toHaveProperty('card');
      expect(r.embed).toEqual({
        $type: 'app.bsky.embed.external',
        external: { uri: card.uri, title: card.title, description: card.description, thumb: { ref: 'blob1', mimeType: 'image/jpeg' } },
      });
    }
  });

  it('an image that cannot be uploaded leaves a card without it, never a failed post', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const k = fakeClient();
    const records: Record<string, unknown>[] = [];
    const login = async () => {
      const c = await k.login();
      return {
        ...c,
        createRecord: async (i: { repo: string; collection: string; rkey: string; record: Record<string, unknown> }) => { records.push(i.record); return c.createRecord(i); },
        uploadBlob: async () => { throw new Error('BlobTooLarge'); },
      };
    };
    const post = makeBlueskyPoster({ env: creds, login, fetchThumb: async () => ({ data: new Uint8Array([1]), mime: 'image/png' }) });
    expect((await post({ ...rec, card })).outcome).toBe('sent');
    expect(records[0].embed).toEqual({ $type: 'app.bsky.embed.external', external: { uri: card.uri, title: card.title, description: card.description } });
  });

  it('a failed login is reported as failed, not thrown', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const post = makeBlueskyPoster({ env: creds, login: async () => { throw new Error('AuthenticationRequired'); } });
    expect(await post(rec)).toEqual({ outcome: 'failed', error: 'AuthenticationRequired' });
  });
});

describe('buildPublicAlert + sameStoryPool (C-05)', () => {
  it('formats both channels from one candidate, without slug label or score', () => {
    const a = buildPublicAlert(
      { title: 'Israel strikes Beirut suburb - Reuters', url: 'https://news.google.com/rss/articles/abc', source: 'google-news-en', sourceTier: 2 },
      {
        score: 0.95, tracker: 'israel-lebanon', topicKey: 'k', sources: 2,
        info: { name: 'Israel–Lebanon Tracker', shortName: 'Israel–Lebanon', icon: '🇱🇧' },
        context: { kind: 'event', date: '2026-12-07', title: 'Israeli strike hits Dahiyeh building' },
        now: new Date('2026-12-08T12:00:00Z'),
      },
    );
    expect(a.telegramText.split('\n')).toEqual([
      '<b>🇱🇧 Israel strikes Beirut suburb</b>',
      '',
      'Previously on the tracker (Dec 7): Israeli strike hits Dahiyeh building',
      '<a href="https://watchboard.dev/israel-lebanon/?utm_source=telegram&amp;utm_medium=alert">Israel–Lebanon tracker on Watchboard: what came before</a>',
      '',
      '<i>Automated alert, not yet verified · Reuters via Google News (tier 2) · 2 sources · <a href="https://news.google.com/rss/articles/abc">source</a></i>',
    ]);
    expect(a.telegramPreviewUrl).toBe('https://watchboard.dev/israel-lebanon/?utm_source=telegram&utm_medium=alert&v=20261208');
    expect(a.telegramText).not.toContain('0.95');
    expect(a.bluesky.langs).toEqual(['en']);
    expect(a.bluesky.card?.thumbUrl).toBe('https://watchboard.dev/og/israel-lebanon.png');
  });

  it('collects same-story items published in the last 24 h, the candidate first', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const cand = { title: 'Israel strikes Beirut suburb Dahiyeh', url: 'a' };
    const pool = [
      { title: 'Israeli jets strike Beirut suburb of Dahiyeh', url: 'b', timestamp: '2026-12-08T11:00:00.000Z' },
      { title: 'Israel strikes Beirut suburb Dahiyeh', url: 'c', timestamp: '2026-12-06T11:00:00.000Z' },
      { title: 'Football results from Madrid', url: 'd', timestamp: '2026-12-08T11:00:00.000Z' },
      cand,
    ];
    expect(sameStoryPool(cand, pool, now).map((c) => c.url)).toEqual(['a', 'b']);
  });
});

describe('loadAlertContext: reads the matched tracker\'s own files', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const setup = (files: Record<string, unknown>) => {
    const root = mkdtempSync(join(tmpdir(), 'alert-ctx-'));
    for (const [rel, body] of Object.entries(files)) {
      const p = join(root, 'yemen-conflict', 'data', rel);
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
    }
    return root;
  };
  const info = { name: 'Yemen Conflict Tracker', shortName: 'Yemen Conflict' };

  it('a KPI that shares a word with the headline', () => {
    const root = setup({
      'kpis.json': [{ id: 'k', label: 'Civilians Killed in Saudi Strikes', value: '1,240', lastUpdated: '2026-12-12', contested: false }],
      'events/2026-12-14.json': [{ title: 'Houthi drone downed near Riyadh' }],
    });
    expect(loadAlertContext('yemen-conflict', 'Saudi strike on Hodeidah hospital kills seven reut.rs/4fy', info, { trackersDir: root, now }))
      .toEqual({ kind: 'kpi', label: 'Civilians Killed in Saudi Strikes', value: '1,240', asOf: '2026-12-12', contested: false });
  });

  it('otherwise the newest event that is not this same story', () => {
    const root = setup({
      'kpis.json': [],
      'events/2026-12-13.json': [{ title: 'Houthi drone downed near Riyadh' }],
      'events/2026-12-14.json': [{ title: 'Houthis claim attacks on Jeddah port and Saudi oil pipeline' }],
      'events/2026-12-12.json': [{ title: 'Too far from this one' }],
    });
    expect(loadAlertContext('yemen-conflict', "Riyadh airport shut as drone debris falls reut.rs/3Y6WuKR", info, { trackersDir: root, now }))
      .toEqual({ kind: 'event', date: '2026-12-13', title: 'Houthi drone downed near Riyadh' });
  });

  it('missing or broken files mean no context, never a thrown alert', () => {
    const root = setup({ 'kpis.json': '{not json', 'events/2026-12-14.json': '[' });
    expect(loadAlertContext('yemen-conflict', 'Anything at all happens', info, { trackersDir: root, now })).toBeUndefined();
    expect(loadAlertContext('no-such-tracker', 'Anything', undefined, { trackersDir: root, now })).toBeUndefined();
  });
});

describe('fetchCardThumb', () => {
  it('re-encodes an OG PNG over Bluesky\'s 1 MB blob limit as a JPEG under it', async () => {
    const { default: sharp } = await import('sharp');
    // Random noise does not compress: a PNG over the limit, like ukraine.png (1,000,282 bytes).
    const w = 1200, h = 630;
    const noise = Buffer.alloc(w * h * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
    const png = await sharp(noise, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    expect(png.length).toBeGreaterThan(BSKY_BLOB_MAX_BYTES);
    const fetchImpl = async () => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
    const out = await fetchCardThumb('https://watchboard.dev/og/ukraine.png', fetchImpl as never);
    expect(out?.mime).toBe('image/jpeg');
    expect(out!.data.length).toBeLessThanOrEqual(BSKY_BLOB_MAX_BYTES);
  });

  it('null for a page that is not an image', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
    expect(await fetchCardThumb('https://watchboard.dev/og/x.png', fetchImpl as never)).toBeNull();
  });
});

// ── Spanish channels (2026-12-15) ───────────────────────────────────────────

describe('alert language routing: never across languages', () => {
  const es = { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '@public', TELEGRAM_CHANNEL_ID: '@public', TELEGRAM_CHANNEL_ID_ES: '@publico' };

  it('English goes to the English channel; Spanish only to the Spanish one', () => {
    expect(alertRoute('en', es)).toEqual({ ok: true });
    expect(alertRoute('es', es)).toEqual({ ok: true, chatId: '@publico' });
  });

  it('without TELEGRAM_CHANNEL_ID_ES a Spanish alert goes nowhere (not to the English channel)', () => {
    const r = alertRoute('es', { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '@public' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/TELEGRAM_CHANNEL_ID_ES not set/);
  });

  it('refuses a Spanish channel that is the English channel or the ops chat', () => {
    expect(alertRoute('es', { ...es, TELEGRAM_CHANNEL_ID_ES: '@public' }).ok).toBe(false);
    expect(alertRoute('es', { ...es, TELEGRAM_ALERT_CHAT_ID: '-100ops', TELEGRAM_CHANNEL_ID_ES: '-100ops' }).ok).toBe(false);
  });

  it('postTelegram sends to the chat it is given, not the English one', async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true, result: { message_id: 7 } }));
    expect(await postTelegram('hola', { env, fetchImpl, chatId: '@publico' })).toBe('sent');
    expect(JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).chat_id).toBe('@publico');
  });

  it('buildPublicAlert: a Spanish headline is a Spanish alert, an English one an English alert', () => {
    const esAlert = buildPublicAlert(
      { title: 'Sheinbaum anuncia reforma tras la elección judicial - El Universal', url: 'https://www.eluniversal.com.mx/nacion/x', source: 'google-news-mx' },
      { score: 0.9, tracker: 'sheinbaum-presidency', topicKey: 'k' },
    );
    expect(esAlert.lang).toBe('es');
    expect(esAlert.bluesky.langs).toEqual(['es']);
    expect(esAlert.telegramText).toContain('Alerta automática, sin verificar');
    const enAlert = buildPublicAlert(
      { title: 'Iran fires missiles at US base in Qatar', url: 'https://www.reuters.com/world/x' },
      { score: 0.9, tracker: 'iran-conflict', topicKey: 'k' },
    );
    expect(enAlert.lang).toBe('en');
    expect(enAlert.bluesky.langs).toEqual(['en']);
    expect(enAlert.telegramText).not.toMatch(/Alerta|fuente/);
  });

  it('records a Spanish alert as lang es in state.alerted', async () => {
    const state = empty() as { alerted: unknown[] };
    await alertAndRecord(state as never, { ...cand, lang: 'es' }, { post: async () => 'sent', save: () => {}, now: () => new Date('2026-12-15T10:00:00Z') });
    expect(state.alerted).toEqual([{ tracker: 'gaza-war', topicKey: 'k', ts: '2026-12-15T10:00:00.000Z', lang: 'es', url: 'u' }]);
  });

  it('cap and cooldown are counted per language channel', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const alerted = [
      ...Array.from({ length: 6 }, (_, i) => ({ tracker: 'iran-conflict', topicKey: `en${i}`, ts: `2026-12-15T0${i}:00:00.000Z` })),
      { tracker: 'mexico', topicKey: 'reforma judicial sheinbaum', ts: '2026-12-15T09:00:00.000Z', lang: 'es' as const },
    ];
    expect(alertLimits(alerted, 'en', 'iran-conflict', 'zzz', now).sentToday).toBe(6);
    expect(alertLimits(alerted, 'es', 'mexico', 'zzz', now).sentToday).toBe(1);
    // The same story in the other language's channel does not count as a repeat.
    expect(alertLimits(alerted, 'es', 'mexico', 'reforma judicial sheinbaum', now).dupe).toBe(true);
    expect(alertLimits(alerted, 'en', 'mexico', 'reforma judicial sheinbaum', now).dupe).toBe(false);
  });

  it('the same toll told again within three days is the same alert; a higher one is news (Kinshasa, 26 Dec 2026)', () => {
    const first = { tracker: 'drc-conflict', topicKey: topicKeyOf('At least 115 people killed in Congo during days of flooding in Kinshasa'), ts: '2026-12-25T02:01:00.000Z' };
    const again = (n: number, at: string, entry: object = first) => alertLimits([entry] as never, 'en', 'drc-conflict',
      topicKeyOf(`Kinshasa floods kill at least ${n} as clogged rivers in DR Congo burst their banks`), new Date(at), n).dupe;
    expect(again(115, '2026-12-26T02:01:00Z')).toBe(true);
    expect(again(160, '2026-12-26T02:01:00Z')).toBe(false);
    expect(again(115, '2026-12-28T03:00:00Z')).toBe(false);
    // Two digits are not in the key: the entry keeps them.
    expect(again(25, '2026-12-26T02:01:00Z', { ...first, deaths: 25 })).toBe(true);
    expect(again(25, '2026-12-26T02:01:00Z', { ...first, deaths: 24 })).toBe(false);
    // Another story with the same number.
    expect(alertLimits([{ ...first, deaths: 25 }] as never, 'en', 'drc-conflict', topicKeyOf('Ambush on convoy near Beni leaves 25 dead'), new Date('2026-12-26T02:01:00Z'), 25).dupe).toBe(false);
  });

  it('the Spanish Bluesky poster is a clean skip without its secrets, and never posts an English record', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const login = vi.fn();
    const post = makeBlueskyPoster({ env: { BLUESKY_HANDLE: 'watchboard.bsky.social', BLUESKY_PASSWORD: 'pw' }, account: 'es', login });
    expect(await post({ text: 'hola', facets: [], langs: ['es'] })).toEqual({ outcome: 'skipped' });
    expect(login).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(' ')).toMatch(/::warning::BLUESKY_HANDLE_ES\/BLUESKY_PASSWORD_ES not set/);

    const login2 = vi.fn();
    const both = { BLUESKY_HANDLE: 'en.bsky.social', BLUESKY_PASSWORD: 'pw', BLUESKY_HANDLE_ES: 'es.bsky.social', BLUESKY_PASSWORD_ES: 'pw2' };
    expect(await makeBlueskyPoster({ env: both, account: 'es', login: login2 })({ text: 'hello', facets: [], langs: ['en'] })).toEqual({ outcome: 'skipped' });
    expect(await makeBlueskyPoster({ env: both, account: 'en', login: login2 })({ text: 'hola', facets: [], langs: ['es'] })).toEqual({ outcome: 'skipped' });
    expect(login2).not.toHaveBeenCalled();
  });

  it('the Spanish Bluesky poster logs in with the Spanish account, and refuses one equal to the English account', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const seen: string[] = [];
    const client = {
      did: 'did:plc:es',
      async createRecord(i: { rkey: string }) { return { uri: `at://did:plc:es/app.bsky.feed.post/${i.rkey}`, cid: 'c' }; },
      async getRecord() { throw new Error('nf'); },
    };
    const login = async (e: Record<string, string | undefined>, account: 'en' | 'es') => { seen.push(`${account}:${e.BLUESKY_HANDLE_ES}`); return client; };
    const env2 = { BLUESKY_HANDLE: 'en.bsky.social', BLUESKY_PASSWORD: 'pw', BLUESKY_HANDLE_ES: 'es.bsky.social', BLUESKY_PASSWORD_ES: 'pw2' };
    expect((await makeBlueskyPoster({ env: env2, account: 'es', login })({ text: 'hola', facets: [], langs: ['es'] })).outcome).toBe('sent');
    expect(seen).toEqual(['es:es.bsky.social']);
    const same = { ...env2, BLUESKY_HANDLE_ES: 'EN.bsky.social' };
    expect(await makeBlueskyPoster({ env: same, account: 'es', login })({ text: 'hola', facets: [], langs: ['es'] })).toEqual({ outcome: 'skipped' });
  });

  it('a Spanish alert takes context only from a served Spanish KPI translation, never English events', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ls-es-'));
    const t = join(dir, 'mexico');
    mkdirSync(join(t, 'data', 'events'), { recursive: true });
    mkdirSync(join(t, 'data-es'), { recursive: true });
    const enKpis = JSON.stringify([{ id: 'approval', label: 'Presidential approval', value: '68%', lastUpdated: '2026-12-10' }]);
    writeFileSync(join(t, 'data', 'kpis.json'), enKpis);
    writeFileSync(join(t, 'data', 'events', '2026-12-14.json'), JSON.stringify([{ id: 'e1', title: 'Congress passes the judicial reform bill' }]));
    writeFileSync(join(t, 'data-es', 'kpis.json'), JSON.stringify([{ id: 'approval', label: 'Aprobación presidencial', value: '68%', lastUpdated: '2026-12-10' }]));
    const now = new Date('2026-12-15T00:00:00Z');
    const title = 'Encuesta: aprobación presidencial de Sheinbaum sube a 70%';
    // Not served (no hash record): no context at all, not the English event.
    expect(loadAlertContext('mexico', title, undefined, { trackersDir: dir, now, lang: 'es' })).toBeUndefined();
    const hash = createHash('sha256').update(enKpis).digest('hex');
    writeFileSync(join(t, 'translation-hashes.json'), JSON.stringify({ version: 2, locales: { es: { hashes: { 'kpis.json': hash } } } }));
    expect(loadAlertContext('mexico', title, undefined, { trackersDir: dir, now, lang: 'es' }))
      .toEqual({ kind: 'kpi', label: 'Aprobación presidencial', value: '68%', asOf: '2026-12-10', contested: false });
  });
});

describe('entity routing (ontology ON-11): every focus tracker queued, one public alert per story', () => {
  // Three trackers that follow the Houthis (catalog id QH), one that does not.
  const followers = ['yemen-conflict', 'saudi-arabia', 'mecca-defense-pact'];
  const indices = buildKeywordIndices([
    { slug: 'yemen-conflict', keywords: ['Sanaa', 'Taiz'], focusEntities: ['QH'] },
    { slug: 'saudi-arabia', keywords: ['Aramco', 'Jeddah'], focusEntities: ['QH'] },
    { slug: 'mecca-defense-pact', keywords: ['pact', 'signatories'], focusEntities: ['QH'] },
    { slug: 'gaza-war', keywords: ['Rafah'] },
  ]);
  const houthis = [{ id: 'QH', surface: 'Houthis' }];
  const story = (title: string, url: string): Candidate => ({
    title, url, source: 'reuters', timestamp: '2026-12-16T05:00:00Z', matchedTracker: null, feedOrigin: 'rss', sourceTier: 2,
  });

  it('queues the story once for all three followers and posts one alert, under the best tracker', async () => {
    const cand = story('Houthis strike Aramco facility in Jeddah, killing two', 'https://www.reuters.com/a');
    const route = routeCandidate(cand, indices, houthis);
    expect(route.decision).toBe('alert');

    const pending: PendingCandidates = { version: 1, entries: [] };
    const urls = new Set<string>();
    expect(queueRouted(pending, urls, cand, route, new Date('2026-12-16T05:01:00Z'))).toBe(true);
    expect(queueRouted(pending, urls, cand, route)).toBe(false);
    expect(pending.entries).toHaveLength(1);
    const queued = pending.entries[0].candidate;
    expect([queued.matchedTracker, ...(queued.alsoTrackers ?? [])].sort()).toEqual([...followers].sort());
    expect(queued.alsoTrackers).not.toContain(route.tracker);
    expect(alsoQueuedNote(route, new Map([['QH', 'Houthis']]))).toBe(`; also queued for ${route.alsoTrackers.join(', ')} (Houthis)`);

    // The alert path gets one tracker: one post, one cooldown record.
    const state = empty() as { alerted: { tracker: string; topicKey: string }[] };
    const posts: string[] = [];
    const alert = buildPublicAlert(cand, { score: route.detail.score, tracker: route.tracker, topicKey: topicKeyOf(cand.title) });
    await alertAndRecord(state as never, alert, { post: async (t) => { posts.push(t); return 'sent'; }, save: () => {} });
    expect(posts).toHaveLength(1);
    expect(state.alerted.map((a) => a.tracker)).toEqual([route.tracker]);

    // The same story from another outlet routes to the same tracker and is
    // a repeat there: the cooldown key is still the story, not the fan-out.
    const again = story('Houthi strike on Aramco facility in Jeddah kills two', 'https://www.bbc.com/b');
    const r2 = routeCandidate(again, indices, houthis);
    expect(r2.tracker).toBe(route.tracker);
    expect(alertLimits(state.alerted as never, 'en', r2.tracker, topicKeyOf(again.title)).dupe).toBe(true);
    for (const other of route.alsoTrackers) {
      expect(state.alerted.some((a) => a.tracker === other)).toBe(false);
    }
  });

  it('a candidate with no entity of several trackers is queued for its best tracker only', () => {
    const cand = story('Israeli strikes hit Rafah crossing', 'https://www.reuters.com/c');
    const route = routeCandidate(cand, indices, []);
    const pending: PendingCandidates = { version: 1, entries: [] };
    queueRouted(pending, new Set(), cand, route);
    expect(pending.entries[0].candidate).toMatchObject({ matchedTracker: 'gaza-war' });
    expect(pending.entries[0].candidate.alsoTrackers).toBeUndefined();
    expect(alsoQueuedNote(route)).toBe('');
  });

  it('a country tracker added by the fan-out is queued once, named as such in the log, and gets no alert of its own', () => {
    const cand = story('Houthis strike Aramco facility in Jeddah, killing two', 'https://www.reuters.com/d');
    const route = routeCandidate(cand, indices, houthis, ['israel']);
    expect(route.countryTrackers).toEqual(['israel']);
    const pending: PendingCandidates = { version: 1, entries: [] };
    expect(queueRouted(pending, new Set(), cand, route)).toBe(true);
    expect(pending.entries).toHaveLength(1);
    expect(pending.entries[0].candidate.alsoTrackers).toContain('israel');
    expect(pending.entries[0].candidate.matchedTracker).toBe(route.tracker);
    const note = alsoQueuedNote(route, new Map([['QH', 'Houthis']]));
    expect(note).toMatch(/israel \(country tracker\)$/);
    expect(note).not.toMatch(/israel.*Houthis/);
  });
});

describe('source health (2026-12-20)', () => {
  const NOW = new Date('2026-12-20T12:00:00Z');
  const feed = { url: 'https://example.test/rdf', tier: 3 as const, source: 'rdf' };
  afterEach(() => { vi.restoreAllMocks(); });

  it('reads RSS 1.0 (RDF) items dated by dc:date', async () => {
    const { parseLightFeedItems } = await import('./hourly-light-scan');
    const rdf = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel><title>x</title></channel>
      <item><title>RDF item</title><link>https://example.test/r1</link><dc:date>2026-12-20T10:00:00Z</dc:date></item>
      <item><title>Old RDF item</title><link>https://example.test/r2</link><dc:date>2026-12-01T10:00:00Z</dc:date></item>
    </rdf:RDF>`;
    const dates: (string | null)[] = [];
    const out = parseLightFeedItems(rdf, feed, NOW, {}, dates);
    expect(out.map((c) => c.url)).toEqual(['https://example.test/r1']);
    expect(dates).toEqual(['2026-12-20T10:00:00.000Z', '2026-12-01T10:00:00.000Z']);
  });

  it('reports one observation per feed: items and newest date on success, the reason on failure, HTML as a failure', async () => {
    const { pollLightFeeds } = await import('./hourly-light-scan');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const feeds = [
      { url: 'https://ok.test/rss', tier: 2 as const, source: 'ok' },
      { url: 'https://gone.test/rss', tier: 2 as const, source: 'gone' },
      { url: 'https://html.test/rss', tier: 2 as const, source: 'html' },
    ];
    const xml = `<rss><channel><item><title>A</title><link>https://ok.test/a</link><pubDate>Sun, 20 Dec 2026 11:00:00 GMT</pubDate></item>
      <item><title>B</title><link>https://ok.test/b</link><pubDate>Sun, 13 Dec 2026 11:00:00 GMT</pubDate></item></channel></rss>`;
    const obs: unknown[] = [];
    await pollLightFeeds({
      feeds, now: NOW, onObservation: (o) => obs.push(o),
      fetchImpl: async (u) => u.startsWith('https://ok') ? new Response(xml) : u.startsWith('https://gone') ? new Response('', { status: 404 }) : new Response('<!doctype html><html></html>'),
    });
    expect(obs).toEqual(expect.arrayContaining([
      { id: 'https://ok.test/rss', kind: 'rss', ok: true, items: 2, items24h: 1, newestItemAt: '2026-12-20T11:00:00.000Z' },
      { id: 'https://gone.test/rss', kind: 'rss', ok: false, error: 'HTTP 404', items: 0, items24h: 0, newestItemAt: null },
      expect.objectContaining({ id: 'https://html.test/rss', ok: false, error: 'not an RSS, Atom or RDF document' }),
    ]));
  });

  it('recordSourceHealth announces a source silent for 3 days once, and again only after it recovered', async () => {
    const { recordSourceHealth } = await import('./hourly-light-scan');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'source-health-'));
    const lightPath = join(dir, 'source-health.json');
    const heavyPath = join(dir, 'heavy-source-health.json');
    // The heavy scan's file: one feed whose newest item is from 2020 (the old El País feed).
    writeFileSync(heavyPath, JSON.stringify({
      version: 1, scan: 'heavy', updatedAt: NOW.toISOString(),
      sources: { 'https://elpais.test/old': { kind: 'rss', firstSeen: '2026-12-01T00:00:00Z', lastAttempt: NOW.toISOString(), lastSuccess: NOW.toISOString(), lastItemAt: '2020-07-14T00:00:00Z', items24h: 0, consecutiveFailures: 0 } },
    }));
    const sent: string[] = [];
    const send = async (t: string) => { sent.push(t); return true; };
    const ok = { id: 'bsky:reuters.com', kind: 'bluesky' as const, ok: true, items: 10, items24h: 10, newestItemAt: '2026-12-20T11:50:00Z' };

    await recordSourceHealth([ok], { now: NOW, lightPath, heavyPath, send });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('[heavy rss] https://elpais.test/old');
    await recordSourceHealth([ok], { now: new Date(NOW.getTime() + 15 * 60_000), lightPath, heavyPath, send });
    expect(sent).toHaveLength(1);

    // A failed send is retried by the next scan.
    const dir2 = mkdtempSync(join(tmpdir(), 'source-health-'));
    const lightPath2 = join(dir2, 'source-health.json');
    let attempts = 0;
    const flaky = async () => (++attempts > 1);
    await recordSourceHealth([ok], { now: NOW, lightPath: lightPath2, heavyPath, send: flaky });
    await recordSourceHealth([ok], { now: NOW, lightPath: lightPath2, heavyPath, send: flaky });
    expect(attempts).toBe(2);
    await recordSourceHealth([ok], { now: NOW, lightPath: lightPath2, heavyPath, send: flaky });
    expect(attempts).toBe(2);
  });
});

describe('expiredLogEntries (plan T1)', () => {
  const at = new Date('2026-12-21T06:00:00Z');
  const candidate = { title: 'Blast at a factory', url: 'https://a.test/1', source: 'A', timestamp: '2026-12-19T05:00:00Z', matchedTracker: 'serbia', feedOrigin: 'rss' } as Candidate;
  it('says why a candidate left the queue without a decision, and when it was queued', () => {
    const [e] = expiredLogEntries([{ candidate, score: 0.62, recordedAt: '2026-12-19T05:10:00Z' }] as never, at);
    expect(e).toMatchObject({ timestamp: at.toISOString(), decision: 'discard', confidence: 0.62, model: null, scanType: 'light', candidate });
    expect(e.reason).toMatch(/^left the queue after \d+ h with no heavy triage \(queued 2026-12-19T05:10:00Z\)$/);
  });
  it('skips a broken entry instead of logging it without an address', () => {
    expect(expiredLogEntries([{ score: 0.5 }, null] as never, at)).toEqual([]);
  });
});
