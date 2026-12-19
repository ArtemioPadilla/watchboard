/**
 * Security audit 2026-12-19, step 12a: the public push routes
 * (POST /subscribe, PUT /preferences, POST /unsubscribe) and the cron
 * fan-out. Pins: only browser push-service endpoints are stored or POSTed
 * to; tracker slugs must be well formed, bounded and on the site's
 * directory; bodies are capped; one client gets a bounded number of writes
 * an hour; and deleting a subscription removes its `tracker-subs:` entries.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../worker/web-push', () => ({
  sendPushNotification: vi.fn(async () => ({ success: true, gone: false })),
}));

import { sendPushNotification } from '../worker/web-push';
import { handleSubscribe } from '../worker/handlers/subscribe';
import { handlePreferences } from '../worker/handlers/preferences';
import { handleUnsubscribe } from '../worker/handlers/unsubscribe';
import { handleCron } from '../worker/handlers/cron';
import type { PushDeps } from '../worker/handlers/push-deps';
import {
  KNOWN_SLUGS_KEY,
  MAX_TRACKERS_PER_SUB,
  PUSH_BODY_MAX_BYTES,
  TRACKER_DIRECTORY_URL,
  isAllowedPushEndpoint,
  subKeyForEndpoint,
} from '../worker/lib/push-subs';
import {
  PUSH_KV_WRITES_PER_CLIENT,
  PUSH_WRITE_LIMIT,
  cacheCounterStore,
  hitRateLimit,
  memoryCounterStore,
  readBodyCapped,
} from '../worker/lib/rate-limit';
import {
  PUSH_DAILY_KEY_PREFIX,
  PUSH_DAILY_KV_WRITE_CAP,
  PUSH_DAILY_NEW_SUB_CAP,
} from '../worker/lib/push-budget';
import worker, { type Env } from '../worker/index';

const T0 = Date.parse('2026-12-19T12:00:00Z');
const URL_BASE = 'https://push.watchboard.dev';
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
// Fake, low-entropy keys of the right shape (65-byte point, 16-byte auth): a
// real-looking sample trips secret scanners, and the Worker only checks shape.
const KEYS = { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) };
const DIRECTORY = ['iran-conflict', 'israel', 'gaza-war', 'ukraine-war'];

function fakeKv(seed: Record<string, unknown> = {}) {
  const store = new Map<string, string>(Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const kv = {
    get: vi.fn(async (key: string, type?: string) => {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
    list: vi.fn(),
  };
  const json = (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : undefined);
  return { kv, store, json };
}

function directoryFetch(slugs = DIRECTORY, ok = true) {
  return vi.fn(async (input: string) => {
    expect(input).toBe(TRACKER_DIRECTORY_URL);
    if (!ok) return new Response('down', { status: 503 });
    return Response.json({ trackers: slugs.map((slug) => ({ slug })) });
  });
}

function setup(seed: Record<string, unknown> = {}, opts: { fetch?: PushDeps['fetch']; limiter?: PushDeps['limiter'] } = {}) {
  const k = fakeKv(seed);
  const env = { PUSH_SUBSCRIPTIONS: k.kv, VAPID_PUBLIC_KEY: 'pub' } as unknown as Env;
  const deps: PushDeps = { fetch: opts.fetch ?? directoryFetch(), now: () => T0, limiter: opts.limiter };
  return { ...k, env, deps };
}

function req(method: string, path: string, body: unknown, ip = '203.0.113.5') {
  return new Request(`${URL_BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const subscribeBody = (over: Record<string, unknown> = {}) => ({
  subscription: { endpoint: FCM, keys: KEYS },
  trackers: ['iran-conflict', 'israel'],
  categories: ['breaking'],
  ...over,
});

describe('push endpoint allowlist', () => {
  it.each([
    FCM,
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://web.push.apple.com/QABC',
    'https://api.push.apple.com/3/device/x',
    'https://wns2-by3p.notify.windows.com/w/?token=abc',
  ])('accepts %s', (url) => expect(isAllowedPushEndpoint(url)).toBe(true));

  it.each([
    'http://fcm.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com:8443/fcm/send/x',
    'https://user:pw@fcm.googleapis.com/x',
    'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.example/x',
    'https://notify.windows.com.evil.example/x',
    'https://169.254.169.254/latest/meta-data',
    'https://push.apple.com/x',
    'not a url',
    42,
  ])('refuses %s', (url) => expect(isAllowedPushEndpoint(url)).toBe(false));
});

describe('POST /subscribe', () => {
  it('stores a valid subscription and indexes each known tracker once', async () => {
    const s = setup();
    const res = await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['israel', 'israel', 'iran-conflict'] })), s.env, s.deps);
    expect(res.status).toBe(200);
    const subKey = await subKeyForEndpoint(FCM);
    expect(s.json(subKey)).toMatchObject({ endpoint: FCM, trackers: ['israel', 'iran-conflict'], categories: ['breaking'] });
    expect(s.json('tracker-subs:israel')).toEqual([subKey]);
    expect(s.json('tracker-subs:iran-conflict')).toEqual([subKey]);
    // The directory is cached for an hour, so the next request does not refetch it.
    expect(s.json(KNOWN_SLUGS_KEY).slugs).toEqual(DIRECTORY);
    await handleSubscribe(req('POST', '/subscribe', subscribeBody()), s.env, s.deps);
    expect(s.deps.fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses an endpoint that is not a browser push service, storing nothing', async () => {
    const s = setup();
    const res = await handleSubscribe(
      req('POST', '/subscribe', subscribeBody({ subscription: { endpoint: 'https://attacker.example/hook', keys: KEYS } })), s.env, s.deps,
    );
    expect(res.status).toBe(400);
    expect(s.kv.put).not.toHaveBeenCalled();
  });

  it.each([
    [{ trackers: [] }, 'At least one tracker required'],
    [{ trackers: ['../etc'] }, 'Invalid tracker slug'],
    [{ trackers: ['Israel'] }, 'Invalid tracker slug'],
    [{ trackers: Array.from({ length: MAX_TRACKERS_PER_SUB + 1 }, (_, i) => `t-${i}`) }, `At most ${MAX_TRACKERS_PER_SUB} trackers`],
    [{ categories: ['<script>'] }, 'Invalid categories'],
    [{ subscription: { endpoint: FCM, keys: { p256dh: 'x', auth: 'y' } } }, 'Invalid subscription'],
  ])('refuses %j', async (over, error) => {
    const s = setup();
    const res = await handleSubscribe(req('POST', '/subscribe', subscribeBody(over)), s.env, s.deps);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(error);
    expect(s.kv.put).not.toHaveBeenCalled();
  });

  it('drops slugs that are not on the site and refuses a request with none left', async () => {
    const s = setup();
    const res = await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['israel', 'made-up-slug'] })), s.env, s.deps);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ignored: string[] }).ignored).toEqual(['made-up-slug']);
    expect(s.store.has('tracker-subs:made-up-slug')).toBe(false);

    const none = await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['made-up-slug'] })), s.env, s.deps);
    expect(none.status).toBe(400);
  });

  it('falls back to the slug shape when the directory is unreachable', async () => {
    const s = setup({}, { fetch: directoryFetch(DIRECTORY, false) });
    const res = await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['brand-new-tracker'] })), s.env, s.deps);
    expect(res.status).toBe(200);
    expect(s.store.has(KNOWN_SLUGS_KEY)).toBe(false);
  });

  it('a re-subscribe with fewer trackers removes the old index entries', async () => {
    const s = setup();
    await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['israel', 'gaza-war'] })), s.env, s.deps);
    await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['israel'] })), s.env, s.deps);
    expect(s.store.has('tracker-subs:gaza-war')).toBe(false);
    expect(s.json('tracker-subs:israel')).toHaveLength(1);
  });

  it('refuses an oversized body with 413', async () => {
    const s = setup();
    const big = JSON.stringify(subscribeBody({ pad: 'x'.repeat(PUSH_BODY_MAX_BYTES) }));
    const res = await handleSubscribe(req('POST', '/subscribe', big), s.env, s.deps);
    expect(res.status).toBe(413);
    expect(s.kv.put).not.toHaveBeenCalled();
  });

  it(`answers 429 after ${PUSH_WRITE_LIMIT.limit} writes an hour from one client; another client is unaffected`, async () => {
    const limiter = memoryCounterStore();
    const s = setup({}, { limiter });
    const statuses: number[] = [];
    for (let i = 0; i <= PUSH_WRITE_LIMIT.limit; i++) {
      statuses.push((await handleSubscribe(req('POST', '/subscribe', subscribeBody()), s.env, s.deps)).status);
    }
    expect(statuses.filter((x) => x === 200)).toHaveLength(PUSH_WRITE_LIMIT.limit);
    const last = await handleSubscribe(req('POST', '/subscribe', subscribeBody()), s.env, s.deps);
    expect(last.status).toBe(429);
    expect(Number(last.headers.get('Retry-After'))).toBeGreaterThan(0);
    const other = await handleSubscribe(req('POST', '/subscribe', subscribeBody(), '198.51.100.1'), s.env, s.deps);
    expect(other.status).toBe(200);
    // The limiter never stores the address itself.
    expect([...limiter.data.keys()].some((key) => key.includes('203.0.113.5'))).toBe(false);
  });
});

describe('PUT /preferences and POST /unsubscribe', () => {
  async function subscribed() {
    const s = setup();
    await handleSubscribe(req('POST', '/subscribe', subscribeBody({ trackers: ['israel', 'gaza-war'] })), s.env, s.deps);
    return { ...s, subKey: await subKeyForEndpoint(FCM) };
  }

  it('moves the index entries and refuses unknown or malformed slugs', async () => {
    const s = await subscribed();
    const ok = await handlePreferences(req('PUT', '/preferences', { endpoint: FCM, trackers: ['gaza-war', 'ukraine-war', 'nope-not-real'] }), s.env, s.deps);
    expect(ok.status).toBe(200);
    expect(s.store.has('tracker-subs:israel')).toBe(false);
    expect(s.json('tracker-subs:ukraine-war')).toEqual([s.subKey]);
    expect(s.store.has('tracker-subs:nope-not-real')).toBe(false);
    expect(s.json(s.subKey).trackers).toEqual(['gaza-war', 'ukraine-war']);

    const bad = await handlePreferences(req('PUT', '/preferences', { endpoint: FCM, trackers: ['a/b'] }), s.env, s.deps);
    expect(bad.status).toBe(400);
  });

  it('unsubscribe deletes the record and all its index entries', async () => {
    const s = await subscribed();
    const res = await handleUnsubscribe(req('POST', '/unsubscribe', { endpoint: FCM }), s.env, s.deps);
    expect(res.status).toBe(200);
    expect([...s.store.keys()].filter((key) => key.startsWith('sub:') || key.startsWith('tracker-subs:'))).toEqual([]);
  });
});

describe('cron fan-out', () => {
  const rss = `<rss><channel><item><title>Israel update</title><link>https://watchboard.dev/israel/</link><guid>g-1</guid><description>d</description><category>breaking</category></item></channel></rss>`;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      if (String(input).endsWith('/rss.xml')) return new Response(rss);
      return new Response('{}', { status: 404 });
    }));
    vi.mocked(sendPushNotification).mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  function seeded(subs: Record<string, { endpoint: string; trackers: string[] }>) {
    const seed: Record<string, unknown> = {};
    const index: Record<string, string[]> = {};
    for (const [key, s] of Object.entries(subs)) {
      seed[key] = { ...s, keys: KEYS, categories: ['breaking'] };
      for (const t of s.trackers) (index[t] ??= []).push(key);
    }
    for (const [t, keys] of Object.entries(index)) seed[`tracker-subs:${t}`] = keys;
    return setup(seed);
  }

  it('never POSTs to a non-push endpoint stored before validation, and deletes it with its index entries', async () => {
    vi.mocked(sendPushNotification).mockResolvedValue({ success: true, gone: false } as never);
    const s = seeded({
      'sub:good': { endpoint: FCM, trackers: ['israel'] },
      'sub:evil': { endpoint: 'https://internal.example/hook', trackers: ['israel', 'gaza-war'] },
    });
    s.store.set('tracker-subs:israel', JSON.stringify(['sub:good', 'sub:evil', 'sub:dangling']));
    await handleCron(s.env);
    const called = vi.mocked(sendPushNotification).mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint);
    expect(called).toEqual([FCM]);
    expect(s.store.has('sub:evil')).toBe(false);
    expect(s.json('tracker-subs:israel')).toEqual(['sub:good']);
    expect(s.store.has('tracker-subs:gaza-war')).toBe(false);
  });

  it('a subscription the push service reports gone leaves no index entry behind', async () => {
    vi.mocked(sendPushNotification).mockResolvedValue({ success: false, gone: true } as never);
    const s = seeded({ 'sub:gone': { endpoint: FCM, trackers: ['israel', 'gaza-war'] } });
    const res = await handleCron(s.env);
    expect(((await res.json()) as { cleaned: number }).cleaned).toBe(1);
    expect([...s.store.keys()].filter((key) => key.startsWith('sub:') || key.startsWith('tracker-subs:'))).toEqual([]);
  });
});

describe('rate-limit helpers', () => {
  it('a full window costs reads only', async () => {
    const store = memoryCounterStore();
    const set = vi.spyOn(store, 'set');
    const rule = { scope: 't', limit: 2, windowSeconds: 3600 };
    expect((await hitRateLimit(store, rule, 'c', T0)).ok).toBe(true);
    expect((await hitRateLimit(store, rule, 'c', T0)).ok).toBe(true);
    expect((await hitRateLimit(store, rule, 'c', T0)).ok).toBe(false);
    expect(set).toHaveBeenCalledTimes(2);
    // Next window starts over.
    expect((await hitRateLimit(store, rule, 'c', T0 + 3600_000)).ok).toBe(true);
  });

  it('a failing counter store lets the request through', async () => {
    const broken = { get: async () => { throw new Error('boom'); }, set: async () => undefined };
    expect((await hitRateLimit(broken, PUSH_WRITE_LIMIT, 'c', T0)).ok).toBe(true);
  });

  it('the cache store round-trips a count with a max-age', async () => {
    const entries = new Map<string, Response>();
    const cache = {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, res: Response) => { entries.set(key, res); },
    };
    const store = cacheCounterStore(cache);
    await store.set('k', 3, 120);
    expect(await store.get('k')).toBe(3);
    expect([...entries.values()][0].headers.get('Cache-Control')).toBe('max-age=120');
  });

  it('readBodyCapped stops at the cap even without Content-Length', async () => {
    const stream = new ReadableStream({
      start(c) { for (let i = 0; i < 10; i++) c.enqueue(new Uint8Array(1000)); c.close(); },
    });
    const r = new Request(`${URL_BASE}/x`, { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    expect(await readBodyCapped(r, 4096)).toBeNull();
    expect(await readBodyCapped(req('POST', '/x', { a: 1 }), 4096)).toBe('{"a":1}');
  });

  it('the router applies the limit to /subscribe (KV fallback outside the edge)', async () => {
    const s = setup();
    vi.stubGlobal('fetch', directoryFetch());
    try {
      let last = 0;
      for (let i = 0; i <= PUSH_WRITE_LIMIT.limit; i++) {
        last = (await worker.fetch(req('POST', '/subscribe', subscribeBody(), '192.0.2.44'), s.env)).status;
      }
      expect(last).toBe(429);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/**
 * Security audit round 2, N3: the limiter used to count requests, not the KV
 * writes behind them. A POST /subscribe with every tracker writes ~140 keys,
 * so eight requests from one address spent the namespace's free daily 1,000
 * and starved POST /alerts and the dispatch log. These pin the per-client
 * write allowance and the namespace-wide daily caps.
 */
describe('push KV write budget', () => {
  // A directory the size of the real one (139 on 2026-12-19).
  const BIG = Array.from({ length: 139 }, (_, i) => `tracker-${String(i).padStart(3, '0')}`);
  const endpoint = (i: number) => `https://fcm.googleapis.com/fcm/send/flood-${i}`;
  const kvWrites = (s: ReturnType<typeof setup>) => s.kv.put.mock.calls.length + s.kv.delete.mock.calls.length;

  it('charges one client by the writes a request makes, not by the request', async () => {
    const limiter = memoryCounterStore();
    const s = setup({}, { fetch: directoryFetch(BIG), limiter });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const body = { subscription: { endpoint: endpoint(i), keys: KEYS }, trackers: BIG };
      statuses.push((await handleSubscribe(req('POST', '/subscribe', body), s.env, s.deps)).status);
    }
    // 140 writes each: two fit in the client's 300, the third is refused whole.
    expect(statuses).toEqual([200, 200, 429, 429]);
    expect(PUSH_KV_WRITES_PER_CLIENT.limit).toBeLessThan(3 * 140);
    expect(s.store.has(await subKeyForEndpoint(endpoint(2)))).toBe(false);
    // Another address still gets its own allowance.
    const other = { subscription: { endpoint: endpoint(9), keys: KEYS }, trackers: ['tracker-000'] };
    expect((await handleSubscribe(req('POST', '/subscribe', other, '198.51.100.7'), s.env, s.deps)).status).toBe(200);
  });

  it(`caps the push routes at ${PUSH_DAILY_KV_WRITE_CAP} KV writes a day across rotating addresses`, async () => {
    const s = setup({}, { fetch: directoryFetch(BIG), limiter: memoryCounterStore() });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const body = { subscription: { endpoint: endpoint(i), keys: KEYS }, trackers: BIG };
      statuses.push((await handleSubscribe(req('POST', '/subscribe', body, `192.0.2.${i + 1}`), s.env, s.deps)).status);
    }
    expect(statuses.filter((x) => x === 200).length).toBe(2);
    expect(statuses.slice(2).every((x) => x === 503)).toBe(true);
    // Everything the routes wrote, the counter included, stays under the cap
    // (the directory cache is one more write, made before any charge).
    expect(kvWrites(s) - 1).toBeLessThanOrEqual(PUSH_DAILY_KV_WRITE_CAP);
    const day = s.json(`${PUSH_DAILY_KEY_PREFIX}2026-12-19`);
    expect(day.writes).toBeLessThanOrEqual(PUSH_DAILY_KV_WRITE_CAP);

    // A refused request writes nothing at all.
    const before = kvWrites(s);
    const body = { subscription: { endpoint: endpoint(99), keys: KEYS }, trackers: BIG };
    const res = await handleSubscribe(req('POST', '/subscribe', body, '192.0.2.200'), s.env, s.deps);
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('3600');
    expect(kvWrites(s)).toBe(before);

    // The next UTC day starts over.
    const tomorrow = { ...s.deps, now: () => T0 + 86_400_000 };
    expect((await handleSubscribe(req('POST', '/subscribe', body, '192.0.2.201'), s.env, tomorrow)).status).toBe(200);
  });

  it(`caps new subscriptions at ${PUSH_DAILY_NEW_SUB_CAP} a day; an existing one can still change`, async () => {
    const s = setup({}, { limiter: memoryCounterStore() });
    let ok = 0;
    let last = 0;
    for (let i = 0; i <= PUSH_DAILY_NEW_SUB_CAP; i++) {
      const body = { subscription: { endpoint: endpoint(i), keys: KEYS }, trackers: ['israel'] };
      last = (await handleSubscribe(req('POST', '/subscribe', body, `198.51.100.${i + 1}`), s.env, s.deps)).status;
      if (last === 200) ok++;
    }
    expect(ok).toBe(PUSH_DAILY_NEW_SUB_CAP);
    expect(last).toBe(503);
    const again = { subscription: { endpoint: endpoint(0), keys: KEYS }, trackers: ['israel', 'gaza-war'] };
    expect((await handleSubscribe(req('POST', '/subscribe', again, '198.51.100.1'), s.env, s.deps)).status).toBe(200);
    const prefs = await handlePreferences(req('PUT', '/preferences', { endpoint: endpoint(1), trackers: ['gaza-war'] }, '198.51.100.2'), s.env, s.deps);
    expect(prefs.status).toBe(200);
  });

  it('an unsubscribe of nothing stored writes and charges nothing', async () => {
    const s = setup({}, { limiter: memoryCounterStore() });
    const res = await handleUnsubscribe(req('POST', '/unsubscribe', { endpoint: endpoint(5) }), s.env, s.deps);
    expect(res.status).toBe(200);
    expect(kvWrites(s)).toBe(0);
  });

  it('hitRateLimit charges a cost in one go and refuses one that would cross the limit', async () => {
    const store = memoryCounterStore();
    const rule = { scope: 'w', limit: 10, windowSeconds: 86_400 };
    expect((await hitRateLimit(store, rule, 'c', T0, 6)).ok).toBe(true);
    expect((await hitRateLimit(store, rule, 'c', T0, 6)).ok).toBe(false);
    expect((await hitRateLimit(store, rule, 'c', T0, 4)).ok).toBe(true);
    expect((await hitRateLimit(store, rule, 'c', T0)).ok).toBe(false);
  });
});
