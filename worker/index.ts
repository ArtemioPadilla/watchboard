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
 *     The three writes accept only a browser push-service endpoint and
 *     slugs on the site's directory, cap the body, and share a per-client
 *     limit (429); see lib/push-subs.ts and lib/rate-limit.ts.
 *   POST /cron                   → manual RSS poll; requires
 *                                  `Authorization: Bearer <CRON_SECRET>`
 *                                  (401 otherwise, and always 401 while the
 *                                  secret is unset). The cron trigger runs the
 *                                  same poll on its own every 15 minutes.
 *   GET  /health                 → read-only status of the external scheduler
 *                                  (last workflow_dispatch per workflow)
 *   GET  /alerts                 → the light scan's latest alerts.json from KV
 *                                  (ETag, 60 s cache; 404 before the first
 *                                  write, 503 once it is 2 h old)
 *   POST /alerts                 → store a new alerts.json; requires
 *                                  `Authorization: Bearer <ALERTS_SECRET>`
 *                                  (sent by light-scan.yml, handlers/alerts.ts)
 *   POST /report                 → a reader's problem report, from the site's
 *                                  own pages only (handlers/report.ts)
 *   GET  /reports, POST /reports/ack → collect and delete the reports that
 *                                  wait; `Authorization: Bearer <ALERTS_SECRET>`
 *   GET  /newsletter/status      → { configured } — the site form shows
 *                                  "coming soon" until RESEND_API_KEY is set
 *   POST /newsletter/subscribe   → double opt-in: 202 + confirmation email;
 *                                  503 while RESEND_API_KEY is unset
 *   GET|POST /newsletter/confirm → confirm page / confirm once (POST)
 *   GET|POST /newsletter/cancel  → drop a pending request
 *   POST /newsletter/unsubscribe → remove an address stored before the
 *   GET  /newsletter/unsubscribe   newsletter was retired (HMAC link)
 *   POST /newsletter/send        → 410 Gone (the issue is sent from CI)
 *   See handlers/newsletter.ts.
 *
 * Scheduled (cron trigger, see wrangler.toml):
 *   - browser alerts of the topics: urgent news from push-notices.json, every
 *     update from the site's feed (handlers/cron.ts)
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
  /**
   * Worker secret shared with light-scan.yml (repo secret of the same name),
   * guarding POST /alerts. Unset = POST /alerts answers 503; GET keeps
   * serving whatever was stored last until it is ALERTS_MAX_AGE_MS old.
   */
  ALERTS_SECRET?: string;
  /**
   * Worker secret: Resend API key (full access) for the newsletter's double
   * opt-in. Unset = POST /newsletter/subscribe answers 503 and the site form
   * stays "coming soon" (handlers/newsletter.ts).
   */
  RESEND_API_KEY?: string;
  /** Optional [vars] entry; default "Watchboard <newsletter@watchboard.dev>". */
  NEWSLETTER_FROM?: string;
  /**
   * Optional Worker secrets: with both, a reader's report (POST /report) goes
   * straight to the private ops chat. Without them credential-canary.yml
   * collects the reports every 3 hours.
   */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ALERT_CHAT_ID?: string;
}

// Import handler modules
import { handleSubscribe } from './handlers/subscribe';
import { handleUnsubscribe } from './handlers/unsubscribe';
import { handlePreferences } from './handlers/preferences';
import { handleCron, topicsStatus } from './handlers/cron';
import { editionStatus, sendEdition } from './handlers/edition';
import { handleReport, handleReports } from './handlers/report';
import { handleNewsletter } from './handlers/newsletter';
import { dispatchStatus, runScheduledDispatch } from './handlers/dispatch';
import { handleAlerts, type AlertsCache } from './handlers/alerts';
import { isBearerAuthorized } from './auth';
import { cacheCounterStore, kvCounterStore, type CounterStore } from './lib/rate-limit';
import { DEFAULT_PUSH_DEPS, type PushDeps } from './handlers/push-deps';

/** True only when CRON_SECRET is set and the request carries it as a bearer token. */
export function isCronAuthorized(request: Request, env: Pick<Env, 'CRON_SECRET'>): boolean {
  return isBearerAuthorized(request, env.CRON_SECRET);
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

/** caches.default on the edge; absent under Node (tests), where nothing is cached. */
function edgeCache(): AlertsCache | undefined {
  return (globalThis as { caches?: { default?: AlertsCache } }).caches?.default;
}

/**
 * Counters for the public routes' per-client limits: the edge cache where it
 * exists (free, no daily quota), KV otherwise (local dev). See lib/rate-limit.ts.
 */
function rateLimitStore(env: Env): CounterStore {
  const cache = edgeCache();
  return cache ? cacheCounterStore(cache) : kvCounterStore(env.PUSH_SUBSCRIPTIONS);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return corsResponse(new Response(null, { status: 204 }));
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      const pushDeps: PushDeps = { ...DEFAULT_PUSH_DEPS, limiter: rateLimitStore(env) };
      switch (path) {
        case '/subscribe':
          return corsResponse(await handleSubscribe(request, env, pushDeps));
        case '/unsubscribe':
          return corsResponse(await handleUnsubscribe(request, env, pushDeps));
        case '/preferences':
          return corsResponse(await handlePreferences(request, env, pushDeps));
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
          return jsonResponse({ ok: true, dispatch: await dispatchStatus(env), edition: await editionStatus(env), topics: await topicsStatus(env) });
        case '/alerts':
          return corsResponse(await handleAlerts(request, env, {
            now: Date.now,
            cache: edgeCache(),
            waitUntil: ctx ? (p) => ctx.waitUntil(p) : undefined,
          }));
        case '/report':
          return corsResponse(await handleReport(request, env, { limiter: rateLimitStore(env), now: Date.now, fetch: (...a) => fetch(...a), id: () => crypto.randomUUID() }));
        case '/reports':
        case '/reports/ack':
          return corsResponse(await handleReports(request, env, path));
        case '/':
          return jsonResponse({
            service: 'Watchboard Push Notifications',
            endpoints: [
              '/subscribe', '/unsubscribe', '/preferences', '/cron', '/health', '/alerts', '/report',
              '/newsletter/status', '/newsletter/subscribe', '/newsletter/confirm', '/newsletter/cancel',
              '/newsletter/unsubscribe',
            ],
            retired: ['/newsletter/send'],
          });
        default:
          // Newsletter routes (all under /newsletter/*)
          if (path.startsWith('/newsletter')) {
            return corsResponse(await handleNewsletter(request, env, path, { limiter: pushDeps.limiter }));
          }
          return jsonResponse({ error: 'Not found' }, 404);
      }
    } catch (err) {
      console.error('Worker error:', err);
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  },

  // Cron handler — runs every 15 minutes. The jobs are independent: a
  // failing RSS poll must not stop the workflow dispatch or the edition's
  // notice, nor the reverse.
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runScheduledDispatch(event, env).catch((err) => {
        console.error('[dispatch] unexpected error:', err);
      }),
    );
    // First: its requests are bounded, the topics' alerts take what is left.
    await sendEdition(env).catch((err) => { console.error('[edition] unexpected error:', err); });
    await handleCron(env);
  },
};
