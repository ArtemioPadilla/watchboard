/**
 * The topics' browser alerts, end to end but for the push service: what the
 * site's feed and push-notices.json say, who is told, and that nothing is told
 * twice. Before 25 Dec 2026 no topic alert went out at all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../worker/web-push', () => ({ sendPushNotification: vi.fn() }));

import { sendPushNotification } from '../worker/web-push';
import { FEED_URL, handleCron, NOTICES_URL, PUSH_BATCH, recentItems, TOPICS_STATE_KEY, topicsStatus, URGENT_MAX_AGE_HOURS } from '../worker/handlers/cron';
import type { Env } from '../worker/index';

const T0 = Date.parse('2026-12-25T18:00:00Z');
const H = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
type Sub = { trackers: string[]; categories: string[]; endpoint?: string };

const item = (slug: string, id: string, title: string, at = T0 - H) => `<item><title>${title}</title><link>https://watchboard.dev/${slug}/events/${id}/</link>
  <guid isPermaLink="false">https://watchboard.dev/${slug}/#event-${id}</guid><description>About ${title}</description><pubDate>${new Date(at).toUTCString()}</pubDate><category>event</category></item>`;
const feed = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Watchboard</title>${items.join('')}</channel></rss>`;
const notice = (id: string, trackers: string[], over: Record<string, unknown> = {}) => ({
  id, at: iso(T0 - H), trackers, guids: [] as string[], title: `Title of ${id}`, body: 'Body', url: 'https://watchboard.dev/x/?utm_source=push', ...over,
});

function world(subs: Record<string, Sub>, seed: Record<string, unknown> = {}) {
  const store = new Map<string, string>(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  const index: Record<string, string[]> = {};
  for (const [name, s] of Object.entries(subs)) {
    store.set(`sub:${name}`, JSON.stringify({ endpoint: s.endpoint ?? `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'p', auth: 'a' }, trackers: s.trackers, categories: s.categories }));
    for (const t of s.trackers) (index[t] ??= []).push(`sub:${name}`);
  }
  for (const [t, keys] of Object.entries(index)) store.set(`tracker-subs:${t}`, JSON.stringify(keys));
  const puts: string[] = [];
  const kv = {
    get: async (k: string, type?: string) => { const v = store.get(k); return v === undefined ? null : type === 'json' ? JSON.parse(v) : v; },
    put: async (k: string, v: string) => { puts.push(k); store.set(k, v); },
    delete: async (k: string) => { store.delete(k); },
  };
  const env = { PUSH_SUBSCRIPTIONS: kv, VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'k', VAPID_SUBJECT: 'mailto:a@b.c' } as unknown as Env;
  const pages: Record<string, () => Response> = { [FEED_URL]: () => new Response(feed()), [NOTICES_URL]: () => Response.json({ version: 1, notices: [] }) };
  const asked: Array<{ url: string; etag: string | null }> = [];
  let now = T0;
  const run = async (later = 0) => {
    now += later;
    const res = await handleCron(env, {
      now: () => now,
      fetch: async (url, init) => { asked.push({ url, etag: new Headers(init?.headers).get('if-none-match') }); return pages[url](); },
    });
    return (await res.json()) as { alerts: number; pushed: number; failed: number; waiting: number; cleaned: number };
  };
  return { run, env, store, puts, asked, pages };
}

const send = vi.mocked(sendPushNotification);
const sent = () => send.mock.calls.map(([sub, payload, , ttl, urgency]) => ({
  to: sub.endpoint.split('/').pop()!, ...(JSON.parse(payload) as { title: string; body: string; url: string; tag: string }), ttl, urgency,
}));
beforeEach(() => { send.mockReset(); send.mockResolvedValue({ success: true, status: 201, gone: false }); });

describe('a name followed by itself', () => {
  it('its urgent news reaches its readers, with the topic\'s card, and nobody twice', async () => {
    const w = world({
      ana: { trackers: ['Q22686'], categories: ['breaking'] },
      leo: { trackers: ['gaza', 'Q22686'], categories: ['breaking'] },
      eva: { trackers: ['Q1'], categories: ['breaking'] },
      ivo: { trackers: ['Q22686'], categories: ['daily'] },
    });
    w.pages[NOTICES_URL] = () => Response.json({ version: 1, notices: [notice('n1', ['gaza'], { names: ['Q22686', '../etc', '@edition-en'] })] });
    expect(await w.run()).toMatchObject({ pushed: 2 });
    expect(sent().map((s) => s.to).sort()).toEqual(['ana', 'leo']);
    expect(JSON.parse(send.mock.calls[0][1]).image).toBe('https://watchboard.dev/og/gaza.png');
    expect(await w.run(15 * 60_000)).toMatchObject({ pushed: 0 });
  });
});

describe('"Every update"', () => {
  it('the feed as it is since 24 Dec, every item an "event", reaches who asked for it', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['daily'] }, leo: { trackers: ['peru'], categories: ['breaking'] }, eva: { trackers: ['iran'], categories: ['daily'] } });
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'Tom &amp; Jerry &lt;3')));
    expect(await w.run()).toMatchObject({ alerts: 1, pushed: 1 });
    expect(sent()).toEqual([expect.objectContaining({ to: 'ana', title: 'Tom & Jerry <3', url: 'https://watchboard.dev/peru/events/a/', urgency: 'normal' })]);
    // Told once, whatever the feed does next.
    expect(await w.run(15 * 60_000)).toMatchObject({ alerts: 0, pushed: 0 });
  });

  it('thirty new items of a topic are one alert, not thirty', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['daily'] } });
    w.pages[FEED_URL] = () => new Response(feed(...Array.from({ length: 30 }, (_, i) => item('peru', `e${i}`, `News ${i}`))));
    expect(await w.run()).toMatchObject({ alerts: 1, pushed: 1 });
    expect(sent()[0]).toMatchObject({ title: 'News 0', url: 'https://watchboard.dev/peru/', tag: 'peru-updates' });
    expect(sent()[0].body).toMatch(/^\+29: News 1 · News 2/);
  });

  it('old items are not news, and a feed of 500 is told only once', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['daily'] } });
    w.pages[FEED_URL] = () => new Response(feed(...Array.from({ length: 500 }, (_, i) => item('peru', `e${i}`, `News ${i}`, T0 - H - i * 1000))));
    await w.run();
    expect(await w.run()).toMatchObject({ alerts: 0 });
    const old = world({ ana: { trackers: ['peru'], categories: ['daily'] } });
    old.pages[FEED_URL] = () => new Response(feed(item('peru', 'x', 'X', T0 - 13 * H)));
    expect(await old.run()).toMatchObject({ alerts: 0, pushed: 0 });
  });

  it('what the cron before this one had told is not told again', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['daily'] } }, { 'last-seen-guids': ['https://watchboard.dev/peru/#event-a'] });
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A')));
    expect(await w.run()).toMatchObject({ alerts: 0 });
  });
});

describe('the picture of an alert', () => {
  const images = () => send.mock.calls.map(([, payload]) => (JSON.parse(payload) as { image: string }).image);
  const card = 'https://watchboard.dev/og/peru.png';
  it('is the photo of the news it tells, from the feed or the notice, with no request of its own', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['breaking', 'daily'] } });
    const media = '<media:content xmlns:media="http://search.yahoo.com/mrss/" url="https://img.example/a.jpg?w=640&amp;q=80" medium="image"></media:content>';
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A').replace('<category>', `${media}<category>`)));
    w.pages[NOTICES_URL] = () => Response.json({ version: 1, notices: [notice('n1', ['peru'], { image: 'https://img.example/n.jpg' })] });
    await w.run();
    expect(images()).toEqual(['https://img.example/n.jpg', 'https://img.example/a.jpg?w=640&q=80']);
    expect(w.asked).toHaveLength(2);
  });
  it("is the topic's card when the news has no photo, or not one over https", async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['breaking', 'daily'] } });
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A')));
    w.pages[NOTICES_URL] = () => Response.json({ version: 1, notices: [notice('n1', ['peru'], { image: 'http://img.example/n.jpg' })] });
    await w.run();
    expect(images()).toEqual([card, card]);
  });
});

describe('"Urgent news"', () => {
  it('is what the Telegram channel sent, at once, and its event is not told again as an update', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['breaking', 'daily'] }, leo: { trackers: ['latam'], categories: ['breaking'] }, eva: { trackers: ['peru'], categories: ['daily'] } });
    w.pages[NOTICES_URL] = () => Response.json({ version: 1, notices: [notice('n1', ['peru', 'latam'], { guids: ['https://watchboard.dev/peru/#event-a'] })] });
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A')));
    expect(await w.run()).toMatchObject({ alerts: 2, pushed: 2 });
    expect(sent()).toEqual([
      expect.objectContaining({ to: 'ana', title: '⚡ Title of n1', tag: 'n1', urgency: 'high' }),
      expect.objectContaining({ to: 'leo', title: '⚡ Title of n1', tag: 'n1', urgency: 'high' }),
    ]);
    expect(await w.run()).toMatchObject({ alerts: 0 });
  });

  it('a late notice, or one that is not a notice, wakes nobody', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['breaking'] } });
    w.pages[NOTICES_URL] = () => Response.json({ version: 1, notices: [
      notice('old', ['peru'], { at: iso(T0 - (URGENT_MAX_AGE_HOURS + 1) * H) }), notice('evil', ['peru'], { url: 'https://evil.example/' }), { id: 'x' }, null,
    ] });
    expect(await w.run()).toMatchObject({ alerts: 0, pushed: 0 });
  });

  it('a missing or broken file costs nothing but itself', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['breaking', 'daily'] } });
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A')));
    w.pages[NOTICES_URL] = () => new Response('404', { status: 404 });
    expect(await w.run()).toMatchObject({ pushed: 1 });
    w.pages[NOTICES_URL] = () => new Response('{"notices": [');
    expect(await w.run()).toMatchObject({ pushed: 0 });
    w.pages[NOTICES_URL] = () => Response.json({ version: 1, notices: [notice('n1', ['peru'])] });
    expect(await w.run()).toMatchObject({ pushed: 1 });
  });
});

describe('the free plan', () => {
  it('sends a batch a run and the rest in the next ones, each reader once', async () => {
    const readers = Object.fromEntries(Array.from({ length: PUSH_BATCH * 2 + 3 }, (_, i) => [`r${i}`, { trackers: ['peru'], categories: ['daily'] }]));
    // Who did not ask for it takes no place.
    const w = world({ ...readers, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`no${i}`, { trackers: ['peru'], categories: ['breaking'] }])) });
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A')));
    expect(await w.run()).toMatchObject({ pushed: PUSH_BATCH });
    expect(await w.run()).toMatchObject({ pushed: PUSH_BATCH });
    expect(await w.run()).toMatchObject({ pushed: 3 });
    expect(await w.run()).toMatchObject({ pushed: 0, waiting: 0 });
    expect(new Set(sent().map((s) => s.to)).size).toBe(PUSH_BATCH * 2 + 3);
    expect(JSON.parse(w.store.get(TOPICS_STATE_KEY)!)).toMatchObject({ alerts: [], queue: [] });
  });

  it('asks only whether the files changed, and writes nothing when they did not', async () => {
    const w = world({ ana: { trackers: ['peru'], categories: ['daily'] } });
    const tagged = (body: string, etag: string) => () => new Response(body, { headers: { etag } });
    w.pages[FEED_URL] = tagged(feed(item('peru', 'a', 'A')), '"f1"');
    w.pages[NOTICES_URL] = tagged('{"version":1,"notices":[]}', '"n1"');
    await w.run();
    w.pages[FEED_URL] = () => new Response(null, { status: 304 });
    w.pages[NOTICES_URL] = () => new Response(null, { status: 304 });
    w.puts.length = 0;
    await w.run();
    expect(w.asked.slice(-2).map((a) => a.etag).sort()).toEqual(['"f1"', '"n1"']);
    expect(w.puts).toEqual([]);
    expect(w.asked).toHaveLength(4);
  });
});

describe('how the last sends went', () => {
  it('says a refusal and its service, keeps the subscription, and forgets one that is gone', async () => {
    const w = world({
      ana: { trackers: ['peru'], categories: ['daily'], endpoint: 'https://web.push.apple.com/ana' },
      leo: { trackers: ['peru'], categories: ['daily'] },
      eva: { trackers: ['peru'], categories: ['daily'], endpoint: 'https://fcm.googleapis.com/fcm/send/eva' },
    });
    send.mockImplementation(async ({ endpoint }) => (endpoint.endsWith('ana') ? { success: false, status: 403, gone: false } : endpoint.endsWith('eva') ? { success: false, status: 410, gone: true } : { success: true, status: 201, gone: false }));
    w.pages[FEED_URL] = () => new Response(feed(item('peru', 'a', 'A')));
    expect(await w.run()).toMatchObject({ pushed: 1, failed: 1, cleaned: 1 });
    expect(await topicsStatus(w.env)).toEqual({ at: iso(T0), sent: { breaking: 0, daily: 1 }, failed: 1, gone: 1, waiting: 0, lastFailure: '403 web.push.apple.com' });
    expect(w.store.has('sub:ana')).toBe(true);
    expect(JSON.parse(w.store.get('tracker-subs:peru')!)).toEqual(['sub:ana', 'sub:leo']);
  });
});

describe('recentItems', () => {
  it('stops at the first old item', () => {
    const xml = feed(item('a', '1', 'New'), item('a', '2', 'Old', T0 - 20 * H), item('a', '3', 'New again'));
    expect(recentItems(xml, T0 - 12 * H).map((i) => i.title)).toEqual(['New']);
    expect(recentItems('<rss>', 0)).toEqual([]);
  });
});
