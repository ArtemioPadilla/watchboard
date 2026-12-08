/**
 * P-08: alerts.json served live by the Worker.
 *
 * The light scan POSTs the file (Bearer ALERTS_SECRET); the site GETs it.
 * Pins: auth and the unset-secret answer, payload validation, what lands in
 * KV, the GET contract (CORS for production, ETag/304, short cache, 404
 * before the first write, 503 once stale), out-of-order protection, and the
 * edge cache being refreshed by a POST.
 */
import { describe, it, expect, vi } from 'vitest';
import worker, { type Env } from '../worker/index';
import {
  ALERTS_KV_KEY,
  ALERTS_MAX_AGE_MS,
  ALERTS_MAX_BYTES,
  etagFor,
  etagMatches,
  handleAlerts,
  validateAlertsBody,
  type AlertsCache,
  type AlertsMeta,
} from '../worker/handlers/alerts';
import { ALERTS_WORKER_ALLOWED_ORIGIN } from '../src/lib/alerts-source';

const NOW = Date.parse('2026-12-08T10:00:00Z');
const SECRET = 'alerts-secret-value';

function fakeKv() {
  const store = new Map<string, { value: string; metadata: unknown }>();
  return {
    store,
    getWithMetadata: vi.fn(async (key: string) => {
      const v = store.get(key);
      return v ? { value: v.value, metadata: v.metadata } : { value: null, metadata: null };
    }),
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    put: vi.fn(async (key: string, value: string, opts?: { metadata?: unknown }) => {
      store.set(key, { value, metadata: opts?.metadata ?? null });
    }),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
  };
}

function makeEnv(extra: Partial<Env> = {}) {
  const kv = fakeKv();
  const env = { PUSH_SUBSCRIPTIONS: kv, VAPID_SUBJECT: 'mailto:x@example.org', ...extra } as unknown as Env;
  return { env, kv };
}

function fakeCache() {
  const m = new Map<string, Response>();
  const cache: AlertsCache & { m: Map<string, Response> } = {
    m,
    match: vi.fn(async (k: string) => m.get(k)?.clone()),
    put: vi.fn(async (k: string, r: Response) => { m.set(k, r); }),
    delete: vi.fn(async (k: string) => m.delete(k)),
  };
  return cache;
}

function alertsFile(generated: string, n = 2) {
  return JSON.stringify({
    version: 1,
    generated,
    windowHours: 72,
    entries: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, tracker: 'iran-conflict', title: `t${i}` })),
  });
}

const URL_ = 'https://push.watchboard.dev/alerts';
const post = (body: string, auth: string | null = SECRET) =>
  new Request(URL_, {
    method: 'POST',
    headers: auth === null ? {} : { Authorization: `Bearer ${auth}` },
    body,
  });

const deps = (cache?: AlertsCache) => ({ now: () => NOW, cache });

describe('validateAlertsBody', () => {
  it('accepts what buildAlertsFile writes', () => {
    expect(validateAlertsBody(alertsFile('2026-12-08T09:59:00Z'), NOW)).toEqual({
      ok: true, generated: '2026-12-08T09:59:00Z', entries: 2,
    });
  });

  it.each([
    ['not json', '{'],
    ['an array', '[]'],
    ['version 2', JSON.stringify({ version: 2, generated: '2026-12-08T09:00:00Z', entries: [] })],
    ['no generated', JSON.stringify({ version: 1, entries: [] })],
    ['a bad timestamp', JSON.stringify({ version: 1, generated: 'yesterday', entries: [] })],
    ['a future timestamp', JSON.stringify({ version: 1, generated: '2026-12-08T11:00:00Z', entries: [] })],
    ['entries not an array', JSON.stringify({ version: 1, generated: '2026-12-08T09:00:00Z', entries: {} })],
    ['an entry without tracker', JSON.stringify({ version: 1, generated: '2026-12-08T09:00:00Z', entries: [{ id: 'x' }] })],
  ])('rejects %s', (_label, body) => {
    expect(validateAlertsBody(body, NOW).ok).toBe(false);
  });
});

describe('etagMatches', () => {
  it('matches strong, weak, lists and *', () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true);
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", "abc"', '"abc"')).toBe(true);
    expect(etagMatches('*', '"abc"')).toBe(true);
    expect(etagMatches('"abd"', '"abc"')).toBe(false);
    expect(etagMatches(null, '"abc"')).toBe(false);
  });
});

describe('POST /alerts', () => {
  it('answers 503 while ALERTS_SECRET is unset on the Worker, and stores nothing', async () => {
    const { env, kv } = makeEnv();
    const res = await worker.fetch(post(alertsFile('2026-12-08T09:59:00Z')), env);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/ALERTS_SECRET/);
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('answers 401 without the bearer token or with a wrong one', async () => {
    const { env, kv } = makeEnv({ ALERTS_SECRET: SECRET });
    expect((await worker.fetch(post(alertsFile('2026-12-08T09:59:00Z'), null), env)).status).toBe(401);
    expect((await worker.fetch(post(alertsFile('2026-12-08T09:59:00Z'), 'nope'), env)).status).toBe(401);
    // The CRON_SECRET does not open this route.
    const { env: env2 } = makeEnv({ ALERTS_SECRET: SECRET, CRON_SECRET: 'cron' });
    expect((await worker.fetch(post(alertsFile('2026-12-08T09:59:00Z'), 'cron'), env2)).status).toBe(401);
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('rejects an invalid or oversized payload', async () => {
    const { env, kv } = makeEnv({ ALERTS_SECRET: SECRET });
    expect((await worker.fetch(post('{"version":1}'), env)).status).toBe(400);
    const big = JSON.stringify({ version: 1, generated: '2026-12-08T09:59:00Z', entries: [], pad: 'x'.repeat(ALERTS_MAX_BYTES) });
    expect((await worker.fetch(post(big), env)).status).toBe(413);
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('stores the body verbatim under alerts:latest with its metadata', async () => {
    const { env, kv } = makeEnv({ ALERTS_SECRET: SECRET });
    const body = alertsFile('2026-12-08T09:59:00Z', 3);
    const res = await handleAlerts(post(body), env, deps());
    expect(res.status).toBe(200);
    const out = await res.json();
    const stored = kv.store.get(ALERTS_KV_KEY)!;
    expect(stored.value).toBe(body);
    const meta = stored.metadata as AlertsMeta;
    expect(meta).toEqual({
      etag: await etagFor(body),
      generated: '2026-12-08T09:59:00Z',
      entries: 3,
      bytes: body.length,
      storedAt: new Date(NOW).toISOString(),
    });
    expect(out).toEqual({ ok: true, stored: meta });
  });

  it('does not rewrite KV for an identical file, and refuses an older one', async () => {
    const { env, kv } = makeEnv({ ALERTS_SECRET: SECRET });
    const newer = alertsFile('2026-12-08T09:59:00Z');
    await handleAlerts(post(newer), env, deps());
    const again = await handleAlerts(post(newer), env, deps());
    expect(again.status).toBe(200);
    expect((await again.json()).unchanged).toBe(true);
    const older = await handleAlerts(post(alertsFile('2026-12-08T09:30:00Z')), env, deps());
    expect(older.status).toBe(409);
    expect(kv.put).toHaveBeenCalledTimes(1);
    expect(kv.store.get(ALERTS_KV_KEY)!.value).toBe(newer);
  });
});

describe('GET /alerts', () => {
  async function seeded(generated = '2026-12-08T09:59:00Z') {
    const { env, kv } = makeEnv({ ALERTS_SECRET: SECRET });
    const body = alertsFile(generated);
    await handleAlerts(post(body), env, { now: () => Date.parse(generated) });
    return { env, kv, body };
  }

  it('404 before the first write, with the production CORS header', async () => {
    const { env } = makeEnv();
    const res = await worker.fetch(new Request(URL_), env);
    expect(res.status).toBe(404);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALERTS_WORKER_ALLOWED_ORIGIN);
  });

  it('serves the stored file with ETag, a short cache and CORS for watchboard.dev', async () => {
    const { env, body } = await seeded(new Date(Date.now() - 60_000).toISOString());
    const res = await worker.fetch(new Request(URL_), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(body);
    expect(res.headers.get('ETag')).toBe(await etagFor(body));
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(res.headers.get('Content-Type')).toMatch(/^application\/json/);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://watchboard.dev');
  });

  it('answers 304 to a matching If-None-Match', async () => {
    const { env, body } = await seeded();
    const etag = await etagFor(body);
    const res = await handleAlerts(new Request(URL_, { headers: { 'If-None-Match': etag } }), env, deps());
    expect(res.status).toBe(304);
    expect(res.headers.get('ETag')).toBe(etag);
    const miss = await handleAlerts(new Request(URL_, { headers: { 'If-None-Match': '"other"' } }), env, deps());
    expect(miss.status).toBe(200);
  });

  it('answers 503 once the stored copy is older than ALERTS_MAX_AGE_MS, so the client falls back', async () => {
    const { env } = await seeded();
    const later = Date.parse('2026-12-08T09:59:00Z') + ALERTS_MAX_AGE_MS + 1;
    const res = await handleAlerts(new Request(URL_), env, { now: () => later });
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('a POST replaces the edge-cached copy in this location', async () => {
    const { env, kv } = await seeded('2026-12-08T09:45:00Z');
    const cache = fakeCache();
    const first = await handleAlerts(new Request(URL_), env, deps(cache));
    expect(first.status).toBe(200);
    expect(cache.put).toHaveBeenCalledTimes(1);
    // Served from cache: KV is not read again.
    kv.getWithMetadata.mockClear();
    await handleAlerts(new Request(URL_), env, deps(cache));
    expect(kv.getWithMetadata).not.toHaveBeenCalled();

    const next = alertsFile('2026-12-08T09:59:00Z', 5);
    await handleAlerts(post(next), env, deps(cache));
    expect(cache.delete).toHaveBeenCalledWith(URL_);
    const after = await handleAlerts(new Request(URL_), env, deps(cache));
    expect(await after.text()).toBe(next);
  });

  it('rejects other methods', async () => {
    const { env } = makeEnv();
    expect((await worker.fetch(new Request(URL_, { method: 'PUT' }), env)).status).toBe(405);
  });
});
