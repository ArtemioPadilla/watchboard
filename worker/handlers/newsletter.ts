/**
 * Newsletter handlers for the Watchboard Push Worker — RETIRED.
 *
 * The newsletter never had an email provider: `/newsletter/subscribe` stored
 * addresses in KV and `/newsletter/send` answered "queued" without sending
 * anything. Collecting emails nobody writes to is a trust and privacy problem,
 * so the sign-up is closed until a real provider exists (review 2026-12, C-02).
 *
 * Endpoints:
 *   POST /newsletter/subscribe   — 410 Gone; never writes to KV
 *   POST /newsletter/send        — 410 Gone; never reads the subscriber list
 *   POST /newsletter/unsubscribe — still removes an address, so anyone who
 *                                  signed up before the retirement can delete it
 *   GET  /newsletter/unsubscribe — same, from an HMAC link (?token=…)
 *
 * Addresses stored before the retirement stay under the `newsletter:` prefix of
 * the PUSH_SUBSCRIPTIONS namespace until the owner purges them; this Worker
 * does not delete them on its own.
 */

import type { Env } from '../index';

const KV_PREFIX = 'newsletter:';

/** Where former newsletter readers can follow Watchboard instead. */
export const NEWSLETTER_ALTERNATIVES = {
  rss: 'https://watchboard.dev/feeds/',
  telegram: 'https://t.me/watchboard_dev',
  bluesky: 'https://bsky.app/profile/watchboard.bsky.social',
  push: 'https://watchboard.dev/',
} as const;

export const NEWSLETTER_RETIRED_MESSAGE =
  'The Watchboard newsletter has been retired and no longer accepts sign-ups. ' +
  'Follow updates via RSS, Telegram, Bluesky or browser push notifications instead.';

function newsletterGone(): Response {
  return Response.json(
    { error: 'gone', message: NEWSLETTER_RETIRED_MESSAGE, alternatives: NEWSLETTER_ALTERNATIVES },
    { status: 410 },
  );
}

// Simple email validation
function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function sha256(message: string): Promise<string> {
  const msgBuffer = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  return [...new Uint8Array(hashBuffer)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Generate HMAC-SHA256 token for unsubscribe links. */
async function hmacToken(email: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(email.toLowerCase().trim()));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Unsubscribe an email from the newsletter. */
async function unsubscribe(email: string, env: Env): Promise<Response> {
  const normalized = email.toLowerCase().trim();
  if (!isValidEmail(normalized)) {
    return Response.json({ error: 'Invalid email address' }, { status: 400 });
  }

  const hash = await sha256(normalized);
  const key = `${KV_PREFIX}${hash}`;

  // Remove subscriber record
  await env.PUSH_SUBSCRIPTIONS.delete(key);

  return Response.json({ ok: true, message: 'Unsubscribed successfully' });
}

/** Unsubscribe by HMAC token — iterate subscribers to find the matching email. */
async function unsubscribeByToken(token: string, env: Env): Promise<Response> {
  const secret = getUnsubscribeSecret(env);
  if (!secret) {
    return Response.json({ error: 'Unsubscribe not configured' }, { status: 501 });
  }

  const subscribers = await getAllSubscriberRecords(env);
  for (const { key, email } of subscribers) {
    const expected = await hmacToken(email, secret);
    if (expected === token) {
      await env.PUSH_SUBSCRIPTIONS.delete(key);
      return new Response(unsubscribeSuccessHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
  }

  return new Response(unsubscribeInvalidHtml, { status: 400, headers: { 'Content-Type': 'text/html' } });
}

function getUnsubscribeSecret(env: Env): string | undefined {
  const e = env as unknown as Record<string, string>;
  return e.UNSUBSCRIBE_SECRET || e.NEWSLETTER_SECRET;
}

/** Get all subscriber records (key + email) via KV prefix listing. */
async function getAllSubscriberRecords(env: Env): Promise<Array<{ key: string; email: string }>> {
  const results: Array<{ key: string; email: string }> = [];
  let cursor: string | undefined;

  do {
    const list = await env.PUSH_SUBSCRIPTIONS.list({ prefix: KV_PREFIX, cursor });
    for (const { name } of list.keys) {
      const data = await env.PUSH_SUBSCRIPTIONS.get(name, 'json') as { email: string } | null;
      if (data?.email) {
        results.push({ key: name, email: data.email });
      }
    }
    cursor = list.list_complete ? undefined : (list as unknown as { cursor: string }).cursor;
  } while (cursor);

  return results;
}

// --- HTML templates ---
const unsubscribeSuccessHtml = `<!DOCTYPE html>
<html><head><title>Unsubscribed — Watchboard</title>
<style>body{background:#0a0b0e;color:#e8e9ed;font-family:sans-serif;display:flex;justify-content:center;align-items:center;height:100vh;margin:0}
.card{background:#181b23;padding:32px;border-radius:8px;border:1px solid #2a2d3a;text-align:center;max-width:400px}
h1{font-size:20px;margin:0 0 12px;color:#2ecc71}p{color:#9498a8;font-size:14px}
a{color:#e74c3c;text-decoration:underline}</style></head>
<body><div class="card"><h1>Unsubscribed</h1><p>You've been removed from the Watchboard weekly digest. <a href="https://watchboard.dev">Return to Watchboard</a>.</p></div></body></html>`;

const unsubscribeInvalidHtml = `<!DOCTYPE html>
<html><head><title>Invalid Link — Watchboard</title>
<style>body{background:#0a0b0e;color:#e8e9ed;font-family:sans-serif;display:flex;justify-content:center;align-items:center;height:100vh;margin:0}
.card{background:#181b23;padding:32px;border-radius:8px;border:1px solid #2a2d3a;text-align:center;max-width:400px}
h1{font-size:20px;margin:0 0 12px}p{color:#9498a8;font-size:14px}
a{color:#e74c3c;text-decoration:underline}</style></head>
<body><div class="card"><h1>Invalid Link</h1><p>This unsubscribe link is invalid or expired. Return to <a href="https://watchboard.dev">Watchboard</a>.</p></div></body></html>`;

const unsubscribeMissingHtml = `<!DOCTYPE html>
<html><head><title>Unsubscribe — Watchboard</title>
<style>body{background:#0a0b0e;color:#e8e9ed;font-family:sans-serif;display:flex;justify-content:center;align-items:center;height:100vh;margin:0}
.card{background:#181b23;padding:32px;border-radius:8px;border:1px solid #2a2d3a;text-align:center;max-width:400px}
h1{font-size:20px;margin:0 0 12px}p{color:#9498a8;font-size:14px}
a{color:#e74c3c;text-decoration:underline}</style></head>
<body><div class="card"><h1>Unsubscribe</h1><p>Missing token parameter. Return to <a href="https://watchboard.dev">Watchboard</a>.</p></div></body></html>`;

/** Main handler for /newsletter/* routes */
export async function handleNewsletter(request: Request, env: Env, path: string): Promise<Response> {
  // POST /newsletter/subscribe — retired: answer 410 before reading the body,
  // so no address is parsed, logged or stored.
  if (path === '/newsletter/subscribe' && request.method === 'POST') {
    return newsletterGone();
  }

  // POST /newsletter/unsubscribe
  if (path === '/newsletter/unsubscribe' && request.method === 'POST') {
    const body = await request.json().catch(() => null) as { email?: string } | null;
    if (!body?.email) {
      return Response.json({ error: 'Email required' }, { status: 400 });
    }
    return unsubscribe(body.email, env);
  }

  // GET /newsletter/unsubscribe?token=... (from email link, HMAC-based)
  if (path === '/newsletter/unsubscribe' && request.method === 'GET') {
    const url = new URL(request.url);
    const token = url.searchParams.get('token');
    if (!token) {
      return new Response(unsubscribeMissingHtml, { status: 400, headers: { 'Content-Type': 'text/html' } });
    }
    return unsubscribeByToken(token, env);
  }

  // POST /newsletter/send — retired: there is no provider, and the old handler
  // answered "queued" for a send that never happened.
  if (path === '/newsletter/send' && request.method === 'POST') {
    return newsletterGone();
  }

  return Response.json({ error: 'Not found' }, { status: 404 });
}
