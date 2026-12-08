/**
 * GET/POST /alerts — the light scan's alerts.json served live (review
 * 2026-12, P-08).
 *
 * The light scan commits public/_hourly/alerts.json every 15 minutes, but
 * deploy.yml ignores public/_hourly/**, so the copy on watchboard.dev only
 * changed when some other push triggered a deploy: a median of 200 minutes
 * late (docs/reviews/2026-12/audits/latencia.md). Now the workflow also POSTs
 * the file here right after the scan writes it, and the site reads it from
 * GET /alerts, falling back to the static copy when this route fails.
 *
 * Why an authenticated POST and not a workflow writing KV through the
 * Cloudflare API: the only Cloudflare token the repo holds deploys Workers
 * and edits every KV namespace, and the light scan runs `npm ci` and parses
 * third-party feeds 96 times a day. ALERTS_SECRET can do exactly one thing —
 * replace this one document, after the Worker has checked its shape and
 * size — and the KV namespace id stays out of the workflow.
 *
 * Storage: the existing PUSH_SUBSCRIPTIONS namespace under one key
 * (`alerts:latest`), so no new Cloudflare resource is needed. Nothing lists
 * that namespace without a prefix, so the extra key is invisible to the push
 * and newsletter code. One write per scan = ~96 writes a day.
 */

import type { KVNamespace } from '@cloudflare/workers-types';
import { isBearerAuthorized } from '../auth';

export const ALERTS_KV_KEY = 'alerts:latest';
/** alerts.json is capped at ~60 KB by the scan (src/lib/alerts-file.ts). */
export const ALERTS_MAX_BYTES = 256 * 1024;
export const ALERTS_MAX_ENTRIES = 500;
/**
 * A stored file older than this is not served: the scan runs every 15
 * minutes, so two hours of silence means the POST step is broken, and the
 * client should read the deployed static copy instead of a frozen one.
 */
export const ALERTS_MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** Browser and edge cache. The client polls every 5 minutes. */
export const ALERTS_CACHE_SECONDS = 60;
/** A `generated` this far in the future is a clock bug, not data. */
const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000;

export interface AlertsMeta {
  etag: string;
  generated: string;
  entries: number;
  bytes: number;
  storedAt: string;
}

export interface AlertsEnv {
  PUSH_SUBSCRIPTIONS: KVNamespace;
  /** Worker secret shared with the light-scan workflow. Unset = POST answers 503. */
  ALERTS_SECRET?: string;
}

/** The subset of the Workers Cache API this handler uses (caches.default). */
export interface AlertsCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
}

export interface AlertsDeps {
  now: () => number;
  cache?: AlertsCache;
  /** ctx.waitUntil, so the cache write does not delay the response. */
  waitUntil?: (p: Promise<unknown>) => void;
}

function json(data: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Strong ETag of the stored body. */
export async function etagFor(body: string): Promise<string> {
  return `"${(await sha256Hex(body)).slice(0, 32)}"`;
}

/** RFC 9110 weak comparison: `W/` is ignored, `*` matches anything. */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const bare = etag.replace(/^W\//, '');
  return ifNoneMatch.split(',').some((t) => {
    const tag = t.trim();
    return tag === '*' || tag.replace(/^W\//, '') === bare;
  });
}

export type ValidationResult =
  | { ok: true; generated: string; entries: number }
  | { ok: false; error: string };

/** Same contract the client's parser enforces (useAlerts.ts), checked before storing. */
export function validateAlertsBody(body: string, now: number): ValidationResult {
  let j: unknown;
  try {
    j = JSON.parse(body);
  } catch {
    return { ok: false, error: 'body is not JSON' };
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: 'body is not an object' };
  const o = j as Record<string, unknown>;
  if (o.version !== 1) return { ok: false, error: 'version must be 1' };
  if (typeof o.generated !== 'string' || Number.isNaN(Date.parse(o.generated))) {
    return { ok: false, error: 'generated must be an ISO timestamp' };
  }
  if (Date.parse(o.generated) > now + MAX_CLOCK_SKEW_MS) return { ok: false, error: 'generated is in the future' };
  if (!Array.isArray(o.entries)) return { ok: false, error: 'entries must be an array' };
  if (o.entries.length > ALERTS_MAX_ENTRIES) return { ok: false, error: `more than ${ALERTS_MAX_ENTRIES} entries` };
  for (const e of o.entries) {
    if (!e || typeof e !== 'object' || typeof (e as { id?: unknown }).id !== 'string'
      || typeof (e as { tracker?: unknown }).tracker !== 'string') {
      return { ok: false, error: 'every entry needs a string id and tracker' };
    }
  }
  return { ok: true, generated: o.generated, entries: o.entries.length };
}

function cacheKey(request: Request): string {
  return new URL('/alerts', request.url).toString();
}

function notModifiedOr(request: Request, res: Response): Response {
  const etag = res.headers.get('ETag');
  if (etag && etagMatches(request.headers.get('If-None-Match'), etag)) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': res.headers.get('Cache-Control') ?? '' },
    });
  }
  return res;
}

async function handleGet(request: Request, env: AlertsEnv, deps: AlertsDeps): Promise<Response> {
  const key = cacheKey(request);
  const hit = deps.cache ? await deps.cache.match(key) : undefined;
  if (hit) return notModifiedOr(request, hit);

  const { value, metadata } = await env.PUSH_SUBSCRIPTIONS.getWithMetadata<AlertsMeta>(ALERTS_KV_KEY, 'text');
  if (value === null || !metadata) {
    return json({ error: 'no alerts stored yet' }, 404);
  }
  const age = deps.now() - Date.parse(metadata.generated);
  if (!(age <= ALERTS_MAX_AGE_MS)) {
    return json({ error: 'stored alerts are stale', generated: metadata.generated }, 503);
  }
  const res = new Response(value, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${ALERTS_CACHE_SECONDS}`,
      ETag: metadata.etag,
      'Last-Modified': new Date(Date.parse(metadata.generated)).toUTCString(),
    },
  });
  if (deps.cache) {
    const put = deps.cache.put(key, res.clone()).catch(() => undefined);
    if (deps.waitUntil) deps.waitUntil(put);
    else await put;
  }
  return notModifiedOr(request, res);
}

async function handlePost(request: Request, env: AlertsEnv, deps: AlertsDeps): Promise<Response> {
  // Say which side is misconfigured: a workflow that holds the secret while
  // the Worker does not would otherwise read as a wrong secret.
  if (!env.ALERTS_SECRET?.trim()) {
    return json({ error: 'ALERTS_SECRET is not set on the Worker' }, 503);
  }
  if (!isBearerAuthorized(request, env.ALERTS_SECRET)) {
    return json({ error: 'Unauthorized' }, 401);
  }
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > ALERTS_MAX_BYTES) return json({ error: 'payload too large' }, 413);
  const body = await request.text();
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > ALERTS_MAX_BYTES) return json({ error: 'payload too large' }, 413);

  const now = deps.now();
  const v = validateAlertsBody(body, now);
  if (!v.ok) return json({ error: v.error }, 400);

  const etag = await etagFor(body);
  const prev = await env.PUSH_SUBSCRIPTIONS.getWithMetadata<AlertsMeta>(ALERTS_KV_KEY, 'text');
  const prevMeta = prev.metadata;
  if (prevMeta) {
    if (prevMeta.etag === etag) {
      return json({ ok: true, unchanged: true, stored: prevMeta }, 200);
    }
    // A re-run of an old job must not replace a newer file.
    if (Date.parse(prevMeta.generated) > Date.parse(v.generated)) {
      return json({ error: 'older than the stored file', stored: prevMeta }, 409);
    }
  }

  const meta: AlertsMeta = {
    etag,
    generated: v.generated,
    entries: v.entries,
    bytes,
    storedAt: new Date(now).toISOString(),
  };
  await env.PUSH_SUBSCRIPTIONS.put(ALERTS_KV_KEY, body, { metadata: meta });
  // Only this location's copy; others expire within ALERTS_CACHE_SECONDS.
  if (deps.cache) await deps.cache.delete(cacheKey(request)).catch(() => false);
  return json({ ok: true, stored: meta }, 200);
}

export async function handleAlerts(request: Request, env: AlertsEnv, deps: AlertsDeps): Promise<Response> {
  if (request.method === 'GET') return handleGet(request, env, deps);
  if (request.method === 'POST') return handlePost(request, env, deps);
  return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST, OPTIONS' });
}
