/**
 * Per-client rate limits for the Worker's public, unauthenticated routes
 * (POST /subscribe, PUT /preferences, POST /unsubscribe, POST
 * /newsletter/subscribe). Security audit 2026-12-19, step 12a.
 *
 * Where the counters live, and why not KV first: the free Workers plan
 * allows 1,000 KV writes a day for the whole namespace, and the alerts feed
 * (~96/day), the scheduler state and the push index already spend part of
 * it. A limiter that wrote a KV counter on every request would hand a
 * flood the one budget whose exhaustion takes the alerts and the
 * dispatcher down with it. So the counters go to the Workers Cache API
 * (caches.default on push.watchboard.dev, a custom domain): free, no daily
 * quota, per data centre. A client normally reaches one data centre, so a
 * per-location count is the right granularity for a per-IP limit; the
 * worst case is a limit that is N× looser for a client spread across N
 * locations, and a cache eviction that forgets a counter early (fails open).
 * KV is only the fallback where no cache exists (local dev); tests inject
 * an in-memory store.
 *
 * The client is identified by a truncated SHA-256 of CF-Connecting-IP —
 * the address itself is never stored — and the count lives at most one
 * window (an hour).
 *
 * Cloudflare's Rate Limiting binding was not used: its periods are 10 or 60
 * seconds (too short for "N per hour") and the docs do not say it is on the
 * free plan.
 */

import type { KVNamespace } from '@cloudflare/workers-types';

/** Fixed-window counter storage. */
export interface CounterStore {
  get(key: string): Promise<number>;
  set(key: string, value: number, ttlSeconds: number): Promise<void>;
}

/** The subset of the Workers Cache API the cache store uses (caches.default). */
export interface CounterCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
}

const CACHE_KEY_BASE = 'https://push.watchboard.dev/__ratelimit/';

export function cacheCounterStore(cache: CounterCache): CounterStore {
  return {
    async get(key) {
      const hit = await cache.match(CACHE_KEY_BASE + encodeURIComponent(key));
      if (!hit) return 0;
      const n = Number(await hit.text());
      return Number.isFinite(n) && n > 0 ? n : 0;
    },
    async set(key, value, ttlSeconds) {
      await cache.put(
        CACHE_KEY_BASE + encodeURIComponent(key),
        new Response(String(value), {
          headers: { 'Cache-Control': `max-age=${Math.max(1, Math.ceil(ttlSeconds))}` },
        }),
      );
    },
  };
}

export function kvCounterStore(kv: KVNamespace): CounterStore {
  return {
    async get(key) {
      const n = Number((await kv.get(`rl:${key}`)) ?? 0);
      return Number.isFinite(n) && n > 0 ? n : 0;
    },
    async set(key, value, ttlSeconds) {
      // KV refuses an expirationTtl under 60 s.
      await kv.put(`rl:${key}`, String(value), { expirationTtl: Math.max(60, Math.ceil(ttlSeconds)) });
    },
  };
}

/** In-memory store for tests. */
export function memoryCounterStore(): CounterStore & { data: Map<string, number> } {
  const data = new Map<string, number>();
  return {
    data,
    async get(key) {
      return data.get(key) ?? 0;
    },
    async set(key, value) {
      data.set(key, value);
    },
  };
}

export interface RateLimitRule {
  /** Route family; requests in one scope share a counter. */
  scope: string;
  limit: number;
  windowSeconds: number;
}

/** POST /subscribe, PUT /preferences, POST /unsubscribe together. */
export const PUSH_WRITE_LIMIT: RateLimitRule = { scope: 'push-write', limit: 20, windowSeconds: 3600 };
/**
 * KV writes the push routes may spend for one client in a day (security
 * audit round 2, N3). PUSH_WRITE_LIMIT counts requests, but one POST
 * /subscribe with "Select all" writes the record plus one `tracker-subs:`
 * index entry per tracker (~140), so eight requests from one address used
 * to spend the namespace's whole free-plan day (1,000 writes) and take the
 * alerts feed and the dispatch log down with it. Charged by cost (the
 * request's upper bound of KV writes) in the same per-location counter
 * store; 300 leaves room for two full subscriptions and some changes.
 */
export const PUSH_KV_WRITES_PER_CLIENT: RateLimitRule = { scope: 'push-kv-writes', limit: 300, windowSeconds: 86_400 };
/** POST /newsletter/subscribe. Each accepted one sends an email. */
export const NEWSLETTER_IP_LIMIT: RateLimitRule = { scope: 'nl-subscribe', limit: 5, windowSeconds: 3600 };
/** POST /report. */
export const REPORT_IP_LIMIT: RateLimitRule = { scope: 'report', limit: 5, windowSeconds: 3600 };

export interface RateLimitResult {
  ok: boolean;
  /** Seconds until the current window ends. */
  retryAfter: number;
}

export async function sha256Hex(message: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A short, non-reversible client id from CF-Connecting-IP ("unknown" without it). */
export async function clientId(request: Request): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP')?.trim();
  if (!ip) return 'unknown';
  return (await sha256Hex(`watchboard-rl:${ip}`)).slice(0, 32);
}

/**
 * Counts one request (or `cost` units) against `rule` for this client. Over
 * the limit nothing is written (a flood costs reads only). A storage failure lets the request
 * through: the limiter must never be what takes the routes down.
 */
export async function hitRateLimit(
  store: CounterStore,
  rule: RateLimitRule,
  client: string,
  nowMs: number,
  cost = 1,
): Promise<RateLimitResult> {
  const windowMs = rule.windowSeconds * 1000;
  const window = Math.floor(nowMs / windowMs);
  const retryAfter = Math.max(1, Math.ceil(((window + 1) * windowMs - nowMs) / 1000));
  const key = `${rule.scope}:${client}:${window}`;
  const units = Math.max(1, Math.ceil(cost));
  try {
    const n = await store.get(key);
    // `cost` units at once: a request that would cross the limit is refused
    // whole, even when the window is not yet full.
    if (n + units > rule.limit) return { ok: false, retryAfter };
    await store.set(key, n + units, retryAfter);
  } catch (err) {
    console.warn(`[rate-limit] ${rule.scope}: counter unavailable, allowing:`, err instanceof Error ? err.message : err);
  }
  return { ok: true, retryAfter };
}

export function tooManyRequests(retryAfter: number): Response {
  return Response.json(
    { error: 'rate_limited', message: 'Too many requests from this address. Try again later.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } },
  );
}

/** Reads a request body as text, refusing (null) anything over `maxBytes`. */
export async function readBodyCapped(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('Content-Length') ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function payloadTooLarge(maxBytes: number): Response {
  return Response.json({ error: 'payload_too_large', maxBytes }, { status: 413 });
}
