/**
 * Watchboard Push Notifications Worker
 * Standalone Cloudflare Worker at push.watchboard.dev
 *
 * Routes:
 *   GET  /subscribe              → returns VAPID public key
 *   POST /subscribe              → register push subscription
 *   POST /unsubscribe            → remove push subscription
 *   GET  /preferences            → get subscription preferences
 *   PUT  /preferences            → update subscription preferences
 *   POST /cron                   → manual RSS poll; requires
 *                                  `Authorization: Bearer <CRON_SECRET>`
 *                                  (401 otherwise, and always 401 while the
 *                                  secret is unset). The cron trigger runs the
 *                                  same poll on its own every 15 minutes.
 *   GET  /health                 → read-only status of the external scheduler
 *                                  (last workflow_dispatch per workflow)
 *   POST /newsletter/unsubscribe → remove an address stored before the
 *   GET  /newsletter/unsubscribe   newsletter was retired (HMAC link)
 *   /newsletter/subscribe, /newsletter/send → 410 Gone (newsletter retired)
 *
 * Scheduled (cron trigger, see wrangler.toml):
 *   - RSS poll → web push (handlers/cron.ts)
 *   - workflow_dispatch of the hard-coded workflow allowlist
 *     (handlers/dispatch.ts). No HTTP route can trigger a dispatch.
 *
 * Deployed by .github/workflows/deploy-worker.yml on every push to main that
 * touches worker/** or wrangler.toml.
 */

// Type-only imports, not a `/// <reference types="@cloudflare/workers-types" />`.
// The package is already a dependency, but the root tsconfig sets
// `types: ["node"]`, so these two names were simply unresolved and nothing
// noticed until the type check started running in CI. Referencing the package
// globally does fix them — and injects the Workers lib everywhere, which
// immediately produced three new errors in pwa-refresh.ts and radio-station.ts
// where Workers' Response and HTMLAudioElement shapes disagree with lib.dom.
// Importing the types keeps them scoped to this file.
import type { ExecutionContext, KVNamespace, ScheduledEvent } from '@cloudflare/workers-types';

export interface Env {
  PUSH_SUBSCRIPTIONS: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  /**
   * Fine-grained PAT, only `Actions: write` on this repo (decision D1).
   * Worker secret; unset = the scheduler logs a warning and dispatches nothing.
   */
  GITHUB_DISPATCH_TOKEN?: string;
  /** Worker secret guarding POST /cron. Unset = POST /cron always answers 401. */
  CRON_SECRET?: string;
}

// Import handler modules
import { handleSubscribe } from './handlers/subscribe';
import { handleUnsubscribe } from './handlers/unsubscribe';
import { handlePreferences } from './handlers/preferences';
import { handleCron } from './handlers/cron';
import { handleNewsletter } from './handlers/newsletter';
import { dispatchStatus, runScheduledDispatch } from './handlers/dispatch';

/** Constant-time comparison, so the response time does not leak the secret. */
function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  // Compare against a buffer of the expected length either way, so a length
  // mismatch costs the same as a content mismatch.
  let diff = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) diff |= (x[i] ?? 0) ^ y[i];
  return diff === 0;
}

/** True only when CRON_SECRET is set and the request carries it as a bearer token. */
export function isCronAuthorized(request: Request, env: Pick<Env, 'CRON_SECRET'>): boolean {
  const secret = env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return !!match && timingSafeEqual(match[1], secret);
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': 'https://watchboard.dev',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function corsResponse(response: Response): Response {
  const newHeaders = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    newHeaders.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: newHeaders,
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return corsResponse(new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  }));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return corsResponse(new Response(null, { status: 204 }));
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      switch (path) {
        case '/subscribe':
          return corsResponse(await handleSubscribe(request, env));
        case '/unsubscribe':
          return corsResponse(await handleUnsubscribe(request, env));
        case '/preferences':
          return corsResponse(await handlePreferences(request, env));
        case '/cron':
          if (request.method !== 'POST') {
            return jsonResponse({ error: 'Method not allowed' }, 405);
          }
          // Anyone could trigger a full RSS poll + push fan-out before (C-03).
          if (!isCronAuthorized(request, env)) {
            return jsonResponse({ error: 'Unauthorized' }, 401);
          }
          return corsResponse(await handleCron(env));
        case '/health':
          if (request.method !== 'GET') {
            return jsonResponse({ error: 'Method not allowed' }, 405);
          }
          // Read-only: reports the scheduler, never triggers it.
          return jsonResponse({ ok: true, dispatch: await dispatchStatus(env) });
        case '/':
          return jsonResponse({
            service: 'Watchboard Push Notifications',
            endpoints: ['/subscribe', '/unsubscribe', '/preferences', '/cron', '/health', '/newsletter/unsubscribe'],
            retired: ['/newsletter/subscribe', '/newsletter/send'],
          });
        default:
          // Newsletter routes (all under /newsletter/*)
          if (path.startsWith('/newsletter')) {
            return corsResponse(await handleNewsletter(request, env, path));
          }
          return jsonResponse({ error: 'Not found' }, 404);
      }
    } catch (err) {
      console.error('Worker error:', err);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  },

  // Cron handler — runs every 15 minutes. The two jobs are independent: a
  // failing RSS poll must not stop the workflow dispatch, nor the reverse.
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runScheduledDispatch(event, env).catch((err) => {
        console.error('[dispatch] unexpected error:', err);
      }),
    );
    await handleCron(env);
  },
};
