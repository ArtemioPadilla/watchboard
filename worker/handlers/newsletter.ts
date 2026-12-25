/**
 * Newsletter routes of the Watchboard Push Worker — relaunched with double
 * opt-in (docs/proposals/newsletter.md).
 *
 * History: the first newsletter stored addresses in KV without a privacy
 * notice or a confirmation and never sent anything; #409 retired it. Those
 * records stay under the `newsletter:` prefix until the owner deletes them.
 * The new flow never reads, lists or writes that prefix — only the legacy
 * unsubscribe routes below touch it, so people can still remove themselves.
 *
 * The new flow (provider: Resend, free tier — the list lives there):
 *
 *   GET  /newsletter/status       { configured, locales, topics } — the site
 *                                 form shows "coming soon" until configured
 *   POST /newsletter/subscribe    { email, locale, topics[], stories[]?, consent, website }
 *                                 stories: topics of the site by slug, checked
 *                                 against its directory, at most MAX_NEWSLETTER_STORIES
 *                                 → 202 and a confirmation email. 503 while
 *                                 RESEND_API_KEY is unset (before reading the
 *                                 body: nothing is parsed, logged or stored)
 *   GET  /newsletter/confirm?token=…   page with a "Confirm" button. A GET
 *                                 never confirms: mail scanners open links
 *   POST /newsletter/confirm      token → contact created in Resend with the
 *                                 chosen topics; the pending record is deleted,
 *                                 so a token confirms once
 *   GET/POST /newsletter/cancel   drops a pending request and its address now
 *
 *   Unsubscribing from a confirmed subscription is Resend's one-click link
 *   ({{{RESEND_UNSUBSCRIBE_URL}}} in every issue, scripts/newsletter/issue.ts).
 *
 * Legacy (#409 behaviour, unchanged):
 *   POST /newsletter/send         410 Gone — the weekly issue is sent from CI
 *   POST /newsletter/unsubscribe  removes an address stored before #409
 *   GET  /newsletter/unsubscribe  same, from an HMAC link (?token=…)
 *
 * KV (PUSH_SUBSCRIPTIONS), all with a TTL:
 *   nl-pending:<sha256(token)>         { email, locale, topics, stories?, … } ≤ 48 h
 *   nl-cooldown:<sha256(email)>        "1", 1 h — one confirmation per hour
 *   nl-confirmations:<YYYY-MM-DD>      daily count, under Resend's 100/day
 *   nl-addr-day:<sha256(email)>:<day>  confirmations sent to one address
 *                                      that day (≤ ADDRESS_DAILY_CAP), 2 days
 *
 * Abuse limits on POST /newsletter/subscribe (security audit 2026-12-19,
 * step 12a), besides the honeypot and the global daily cap:
 *   - NEWSLETTER_IP_LIMIT requests per client per hour (lib/rate-limit.ts,
 *     counted in the edge cache, not KV) → 429;
 *   - one confirmation per address per hour and ADDRESS_DAILY_CAP per day,
 *     answered with the same 202 so the reply does not reveal whether an
 *     address is pending;
 *   - a SUBSCRIBE_BODY_MAX_BYTES body.
 * No CAPTCHA: Turnstile is free but needs a site key and a secret the owner
 * has to create, plus a widget and CSP change on the site; with double
 * opt-in, these caps bound the worst case at ADDRESS_DAILY_CAP unwanted
 * confirmation emails per victim per day and DAILY_CONFIRMATION_CAP in all.
 */

import type { Env } from '../index';
import { SLUG_RE, knownTrackerSlugs } from '../lib/push-subs';
import { resendClient, resolveByName, ResendError, type FetchLike } from '../lib/resend';
import {
  NEWSLETTER_IP_LIMIT,
  clientId,
  hitRateLimit,
  payloadTooLarge,
  readBodyCapped,
  tooManyRequests,
  type CounterStore,
} from '../lib/rate-limit';
import {
  DAILY_CONFIRMATION_CAP,
  DEFAULT_NEWSLETTER_FROM,
  MAX_NEWSLETTER_STORIES,
  NEWSLETTER_LOCALES,
  NEWSLETTER_TOPICS,
  PENDING_TTL_SECONDS,
  PRIVACY_NOTICE_VERSION,
  RESEND_COOLDOWN_SECONDS,
  TOPIC_LABELS,
  isNewsletterLocale,
  newsletterPath,
  privacyPath,
  resendSegmentName,
  resendStoryTopic,
  resendTopicName,
  storyOfResendName,
  type NewsletterLocale,
  type NewsletterTopic,
} from '../../src/lib/newsletter';

const KV_PREFIX = 'newsletter:';
export const PENDING_PREFIX = 'nl-pending:';
export const COOLDOWN_PREFIX = 'nl-cooldown:';
export const DAILY_COUNT_PREFIX = 'nl-confirmations:';
export const ADDRESS_DAY_PREFIX = 'nl-addr-day:';
/** Confirmation emails one address can receive in a UTC day. */
export const ADDRESS_DAILY_CAP = 3;
/** The sign-up body is an address, a locale, a few topics and two flags. */
export const SUBSCRIBE_BODY_MAX_BYTES = 2048;
const SITE = 'https://watchboard.dev';

/** Where readers can follow Watchboard besides the newsletter. */
export const NEWSLETTER_ALTERNATIVES = {
  rss: 'https://watchboard.dev/feeds/',
  telegram: 'https://t.me/watchboard_dev',
  bluesky: 'https://bsky.app/profile/watchboard.bsky.social',
  push: 'https://watchboard.dev/',
} as const;

export const NEWSLETTER_RETIRED_MESSAGE =
  'This endpoint is retired: the weekly issue is built and sent from CI, not through the Worker.';

export const NEWSLETTER_NOT_CONFIGURED_MESSAGE =
  'The Watchboard newsletter is coming soon: sign-ups open once the email provider is configured.';

export interface PendingSubscription {
  email: string;
  locale: NewsletterLocale;
  topics: NewsletterTopic[];
  /** Single stories by slug; absent in requests of before 2026-12-25. */
  stories?: string[];
  privacyNotice: string;
  requestedAt: string;
  expiresAt: string;
}

export interface NewsletterDeps {
  fetch: FetchLike;
  now: () => number;
  /** 32 random bytes, base64url. Injectable for tests. */
  randomToken: () => string;
  /** Per-client counters for NEWSLETTER_IP_LIMIT; absent = no per-client limit. */
  limiter?: CounterStore;
}

function defaultRandomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const DEFAULT_DEPS: NewsletterDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  randomToken: defaultRandomToken,
};

export function isNewsletterConfigured(env: Pick<Env, 'RESEND_API_KEY'>): boolean {
  return !!env.RESEND_API_KEY?.trim();
}

function newsletterGone(): Response {
  return Response.json(
    { error: 'gone', message: NEWSLETTER_RETIRED_MESSAGE, alternatives: NEWSLETTER_ALTERNATIVES },
    { status: 410 },
  );
}

function notConfigured(): Response {
  return Response.json(
    { error: 'not_configured', message: NEWSLETTER_NOT_CONFIGURED_MESSAGE, alternatives: NEWSLETTER_ALTERNATIVES },
    { status: 503, headers: { 'Retry-After': '86400' } },
  );
}

// Simple email validation
function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function sha256(message: string): Promise<string> {
  const msgBuffer = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  return [...new Uint8Array(hashBuffer)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Double opt-in ──

const ACCEPTED = { ok: true, status: 'confirmation_sent' } as const;

/**
 * POST /newsletter/subscribe. Every accepted-looking request gets the same 202
 * (honeypot, cooldown, a new address), so the answer does not reveal whether
 * an address is already pending.
 */
async function subscribe(request: Request, env: Env, deps: NewsletterDeps): Promise<Response> {
  if (!isNewsletterConfigured(env)) return notConfigured();

  if (deps.limiter) {
    const rl = await hitRateLimit(deps.limiter, NEWSLETTER_IP_LIMIT, await clientId(request), deps.now());
    if (!rl.ok) return tooManyRequests(rl.retryAfter);
  }
  const text = await readBodyCapped(request, SUBSCRIBE_BODY_MAX_BYTES);
  if (text === null) return payloadTooLarge(SUBSCRIBE_BODY_MAX_BYTES);
  let body: Record<string, unknown> | null = null;
  try {
    body = JSON.parse(text) as Record<string, unknown> | null;
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ error: 'invalid_body' }, { status: 400 });
  }
  // Honeypot: a field people never see. Bots fill it; pretend success.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return Response.json(ACCEPTED, { status: 202 });
  }
  const email = typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
  if (!isValidEmail(email)) {
    return Response.json({ error: 'invalid_email' }, { status: 400 });
  }
  const locale: NewsletterLocale = isNewsletterLocale(body.locale) ? body.locale : 'en';
  const requested: unknown[] = Array.isArray(body.topics) ? body.topics : [];
  const topics = NEWSLETTER_TOPICS.filter((t) => requested.includes(t));
  const asked = Array.isArray(body.stories) ? [...new Set(body.stories.filter((s): s is string => typeof s === 'string' && SLUG_RE.test(s)))] : [];
  if (topics.length === 0 && asked.length === 0) {
    return Response.json({ error: 'no_topics' }, { status: 400 });
  }
  if (asked.length > MAX_NEWSLETTER_STORIES) {
    return Response.json({ error: 'too_many_topics', max: MAX_NEWSLETTER_STORIES }, { status: 400 });
  }
  if (body.consent !== true) {
    return Response.json({ error: 'consent_required' }, { status: 400 });
  }

  const kv = env.PUSH_SUBSCRIPTIONS;
  // A story becomes a topic in Resend, so only ones the site has, and none while its directory cannot be read.
  const known = asked.length ? await knownTrackerSlugs(kv, deps.fetch) : null;
  const stories = asked.filter((s) => known?.has(s));
  if (topics.length === 0 && stories.length === 0) {
    return known
      ? Response.json({ error: 'no_topics' }, { status: 400 })
      : Response.json({ error: 'directory_unavailable' }, { status: 503, headers: { 'Retry-After': '600' } });
  }
  const emailHash = await sha256(email);
  const cooldownKey = `${COOLDOWN_PREFIX}${emailHash}`;
  if (await kv.get(cooldownKey)) {
    return Response.json(ACCEPTED, { status: 202 });
  }

  const nowMs = deps.now();
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const addressDayKey = `${ADDRESS_DAY_PREFIX}${emailHash}:${day}`;
  const sentToAddress = Number((await kv.get(addressDayKey)) ?? 0) || 0;
  if (sentToAddress >= ADDRESS_DAILY_CAP) {
    return Response.json(ACCEPTED, { status: 202 });
  }
  const countKey = `${DAILY_COUNT_PREFIX}${day}`;
  const sentToday = Number((await kv.get(countKey)) ?? 0) || 0;
  if (sentToday >= DAILY_CONFIRMATION_CAP) {
    return Response.json(
      { error: 'daily_limit', message: 'Too many sign-ups today. Please try again tomorrow.' },
      { status: 503, headers: { 'Retry-After': '3600' } },
    );
  }

  const token = deps.randomToken();
  const tokenHash = await sha256(token);
  const pendingKey = `${PENDING_PREFIX}${tokenHash}`;
  const record: PendingSubscription = {
    email,
    locale,
    topics,
    ...(stories.length ? { stories } : {}),
    privacyNotice: PRIVACY_NOTICE_VERSION,
    requestedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + PENDING_TTL_SECONDS * 1000).toISOString(),
  };
  await kv.put(pendingKey, JSON.stringify(record), { expirationTtl: PENDING_TTL_SECONDS });

  const origin = new URL(request.url).origin;
  const mail = confirmationEmail(record, {
    confirmUrl: `${origin}/newsletter/confirm?token=${encodeURIComponent(token)}`,
    cancelUrl: `${origin}/newsletter/cancel?token=${encodeURIComponent(token)}`,
  });
  try {
    await resendClient({ apiKey: env.RESEND_API_KEY!, fetch: deps.fetch }).request(
      'POST',
      '/emails',
      {
        from: env.NEWSLETTER_FROM?.trim() || DEFAULT_NEWSLETTER_FROM,
        to: [email],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        tags: [{ name: 'kind', value: 'newsletter-confirmation' }],
      },
      { 'Idempotency-Key': `nl-confirm-${tokenHash.slice(0, 40)}` },
    );
  } catch (err) {
    // No email went out, so the address must not wait 48 h in KV.
    await kv.delete(pendingKey);
    console.error('[newsletter] confirmation email failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'send_failed' }, { status: 502 });
  }

  await kv.put(cooldownKey, '1', { expirationTtl: RESEND_COOLDOWN_SECONDS });
  await kv.put(addressDayKey, String(sentToAddress + 1), { expirationTtl: 2 * 86400 });
  await kv.put(countKey, String(sentToday + 1), { expirationTtl: 2 * 86400 });
  return Response.json(ACCEPTED, { status: 202 });
}

async function readToken(request: Request): Promise<string> {
  if (request.method === 'GET') return new URL(request.url).searchParams.get('token') ?? '';
  const type = request.headers.get('Content-Type') ?? '';
  if (type.includes('application/json')) {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    return typeof body?.token === 'string' ? body.token : '';
  }
  const form = await request.formData().catch(() => null);
  const v = form?.get('token');
  return typeof v === 'string' ? v : '';
}

/**
 * The pending record for a token. `record` is null when the token is unknown
 * or already used; an expired record is deleted and reported with its locale
 * only, so the "expired" page speaks the reader's language.
 */
async function loadPending(
  env: Env,
  token: string,
  nowMs: number,
): Promise<{ key: string; record: PendingSubscription | null; expiredLocale?: NewsletterLocale }> {
  const key = `${PENDING_PREFIX}${await sha256(token)}`;
  if (!token || token.length > 200) return { key, record: null };
  const record = (await env.PUSH_SUBSCRIPTIONS.get(key, 'json')) as PendingSubscription | null;
  if (!record) return { key, record: null };
  // KV expires the key on its own; this check covers KV's lazy expiry.
  if (!(Date.parse(record.expiresAt) > nowMs)) {
    await env.PUSH_SUBSCRIPTIONS.delete(key);
    return { key, record: null, expiredLocale: isNewsletterLocale(record.locale) ? record.locale : undefined };
  }
  return { key, record };
}

/** Thrown when the Resend account lacks the topics/segments send.ts --setup creates. */
export class NewsletterSetupMissing extends Error {}

/**
 * Creates (or re-subscribes) the contact in Resend: the locale's segment, the
 * chosen topics opted in and the others opted out.
 */
export async function addConfirmedContact(
  record: PendingSubscription,
  apiKey: string,
  fetchImpl: FetchLike,
): Promise<void> {
  const client = resendClient({ apiKey, fetch: fetchImpl });
  const [segments, topics] = await Promise.all([client.listSegments(), client.listTopics()]);
  const seg = resolveByName(segments, NEWSLETTER_LOCALES.map(resendSegmentName));
  const top = resolveByName(topics, NEWSLETTER_TOPICS.map(resendTopicName));
  const segmentId = seg.ids.get(resendSegmentName(record.locale));
  const missingChosen = record.topics.filter((t) => !top.ids.has(resendTopicName(t)));
  if (!segmentId || missingChosen.length > 0) {
    const missing = [...(segmentId ? [] : [resendSegmentName(record.locale)]), ...missingChosen.map(resendTopicName)];
    throw new NewsletterSetupMissing(`missing in Resend: ${missing.join(', ')}`);
  }
  const topicPrefs = NEWSLETTER_TOPICS
    .filter((t) => top.ids.has(resendTopicName(t)))
    .map((t) => ({
      id: top.ids.get(resendTopicName(t))!,
      subscription: record.topics.includes(t) ? 'opt_in' : 'opt_out',
    }));
  // Single stories: the ones the account has, and the first reader's choice makes the topic.
  const stories = new Map(topics.flatMap((r) => { const slug = storyOfResendName(r.name); return slug ? [[slug, r.id] as const] : []; }));
  const chosen = record.stories ?? [];
  for (const slug of chosen) {
    if (!stories.has(slug)) stories.set(slug, (await client.request<{ id: string }>('POST', '/topics', resendStoryTopic(slug))).id);
  }
  for (const [slug, id] of stories) topicPrefs.push({ id, subscription: chosen.includes(slug) ? 'opt_in' : 'opt_out' });

  try {
    await client.request('POST', '/contacts', {
      email: record.email,
      unsubscribed: false,
      segments: [{ id: segmentId }],
      topics: topicPrefs,
    });
    return;
  } catch (err) {
    // An existing contact (someone re-subscribing, or changing topics) is not
    // an error: update it instead. Anything else is.
    const exists = err instanceof ResendError && err.status >= 400 && err.status < 500
      && /exist|already|duplicate/i.test(err.body);
    if (!exists) throw err;
  }
  const who = encodeURIComponent(record.email);
  await client.request('PATCH', `/contacts/${who}`, { unsubscribed: false });
  await client.request('PATCH', `/contacts/${who}/topics`, topicPrefs);
  await client.request('POST', `/contacts/${who}/segments/${encodeURIComponent(segmentId)}`);
  for (const other of NEWSLETTER_LOCALES.filter((l) => l !== record.locale)) {
    const otherId = seg.ids.get(resendSegmentName(other));
    if (!otherId) continue;
    // One edition per reader: leave the other language's segment. 404 = was not in it.
    await client.request('DELETE', `/contacts/${who}/segments/${encodeURIComponent(otherId)}`).catch(() => undefined);
  }
}

async function confirm(request: Request, env: Env, deps: NewsletterDeps): Promise<Response> {
  const token = await readToken(request);
  const lang = langOf(request);
  if (!isNewsletterConfigured(env)) return page(lang, 'unavailable', 503);
  if (!token) return page(lang, 'missing', 400);

  const pending = await loadPending(env, token, deps.now());
  if (!pending.record) return page(pending.expiredLocale ?? lang, 'expired', 410);
  const record = pending.record;
  const l = record.locale;

  // A GET only shows the button; link scanners must not confirm for the reader.
  if (request.method === 'GET') return page(l, 'confirm', 200, { token });

  try {
    await addConfirmedContact(record, env.RESEND_API_KEY!, deps.fetch);
  } catch (err) {
    console.error('[newsletter] confirm failed:', err instanceof Error ? err.message : err);
    // The record stays, so the reader can press the button again later.
    const setup = err instanceof NewsletterSetupMissing;
    return page(l, setup ? 'unavailable' : 'error', setup ? 503 : 502);
  }
  // Confirmed once: the token (and the address in KV) are gone from here on.
  await env.PUSH_SUBSCRIPTIONS.delete(pending.key);
  return page(l, 'confirmed', 200);
}

async function cancel(request: Request, env: Env, deps: NewsletterDeps): Promise<Response> {
  const token = await readToken(request);
  const lang = langOf(request);
  if (!token) return page(lang, 'missing', 400);
  const pending = await loadPending(env, token, deps.now());
  if (!pending.record) return page(pending.expiredLocale ?? lang, 'expired', 410);
  if (request.method === 'GET') return page(pending.record.locale, 'cancel', 200, { token });
  await env.PUSH_SUBSCRIPTIONS.delete(pending.key);
  return page(pending.record.locale, 'cancelled', 200);
}

function status(env: Env): Response {
  return Response.json(
    {
      configured: isNewsletterConfigured(env),
      locales: NEWSLETTER_LOCALES,
      topics: NEWSLETTER_TOPICS,
      maxStories: MAX_NEWSLETTER_STORIES,
      privacyNotice: PRIVACY_NOTICE_VERSION,
    },
    { headers: { 'Cache-Control': 'public, max-age=300' } },
  );
}

// ── Confirmation email ──

export function confirmationEmail(
  record: Pick<PendingSubscription, 'locale' | 'topics' | 'stories'>,
  links: { confirmUrl: string; cancelUrl: string },
): { subject: string; html: string; text: string } {
  const es = record.locale === 'es';
  const names = [...record.topics.map((t) => TOPIC_LABELS[t][record.locale]), ...(record.stories ?? [])].join(', ');
  const privacy = `${SITE}${privacyPath(record.locale)}`;
  const hours = PENDING_TTL_SECONDS / 3600;
  const subject = es ? 'Confirma tu suscripción a Watchboard' : 'Confirm your Watchboard subscription';
  const lines = es
    ? [
        `Alguien (esperamos que tú) pidió el boletín de Watchboard en ${SITE}${newsletterPath('es')} para estos temas: ${names}.`,
        'Cada tema es un correo breve el domingo. Para confirmar:',
        links.confirmUrl,
        `Si no lo pediste, ignora este correo: sin confirmación no te escribiremos y borramos tu dirección en ${hours} horas. Para borrarla ya:`,
        links.cancelUrl,
        `Aviso de privacidad: ${privacy}`,
      ]
    : [
        `Someone (hopefully you) asked for the Watchboard newsletter at ${SITE}${newsletterPath('en')} for these topics: ${names}.`,
        'Each topic is one short email on Sunday. To confirm:',
        links.confirmUrl,
        `If this wasn't you, ignore this email: without confirmation we never write to you, and your address is deleted within ${hours} hours. To delete it now:`,
        links.cancelUrl,
        `Privacy notice: ${privacy}`,
      ];
  const text = lines.join('\n\n');
  const html = `<!DOCTYPE html><html lang="${record.locale}"><body style="font-family:sans-serif;line-height:1.5;color:#111;max-width:560px">
<p>${escapeHtml(lines[0])}</p>
<p>${escapeHtml(lines[1])}</p>
<p><a href="${escapeHtml(links.confirmUrl)}" style="display:inline-block;padding:10px 18px;background:#c0392b;color:#fff;text-decoration:none;border-radius:4px">${es ? 'Confirmar suscripción' : 'Confirm subscription'}</a></p>
<p style="color:#555;font-size:13px">${escapeHtml(lines[3])} <a href="${escapeHtml(links.cancelUrl)}">${es ? 'Borrar mi dirección' : 'Delete my address'}</a></p>
<p style="color:#555;font-size:13px"><a href="${escapeHtml(privacy)}">${es ? 'Aviso de privacidad' : 'Privacy notice'}</a></p>
</body></html>`;
  return { subject, html, text };
}

// ── Pages served on push.watchboard.dev ──

type PageKind = 'confirm' | 'confirmed' | 'cancel' | 'cancelled' | 'expired' | 'missing' | 'error' | 'unavailable';

const PAGE_TEXT: Record<NewsletterLocale, Record<PageKind, { title: string; body: string; button?: string }>> = {
  en: {
    confirm: { title: 'Confirm your subscription', body: 'Press the button to start receiving the Watchboard newsletter.', button: 'Confirm subscription' },
    confirmed: { title: 'Subscribed', body: 'You will get the next issue on Sunday. Every email has a one-click unsubscribe link.' },
    cancel: { title: 'Cancel this request', body: 'Press the button to delete your address now. Nothing will be sent to you.', button: 'Delete my address' },
    cancelled: { title: 'Request deleted', body: 'Your address has been deleted and you will receive nothing.' },
    expired: { title: 'Link expired or already used', body: 'This link is no longer valid. You can sign up again on the newsletter page.' },
    missing: { title: 'Missing link token', body: 'This link is incomplete. Open the link from the email again.' },
    error: { title: 'Something went wrong', body: 'We could not confirm right now. Your request is kept: try the link again later.' },
    unavailable: { title: 'Newsletter not open yet', body: 'Sign-ups are not open yet. Your request is kept until its link expires.' },
  },
  es: {
    confirm: { title: 'Confirma tu suscripción', body: 'Pulsa el botón para empezar a recibir el boletín de Watchboard.', button: 'Confirmar suscripción' },
    confirmed: { title: 'Suscripción confirmada', body: 'Recibirás el próximo número el domingo. Cada correo trae un enlace para darte de baja en un clic.' },
    cancel: { title: 'Cancelar esta solicitud', body: 'Pulsa el botón para borrar tu dirección ahora. No te enviaremos nada.', button: 'Borrar mi dirección' },
    cancelled: { title: 'Solicitud borrada', body: 'Borramos tu dirección y no recibirás nada.' },
    expired: { title: 'Enlace vencido o ya usado', body: 'Este enlace ya no es válido. Puedes suscribirte de nuevo en la página del boletín.' },
    missing: { title: 'Falta el código del enlace', body: 'El enlace está incompleto. Ábrelo de nuevo desde el correo.' },
    error: { title: 'Algo salió mal', body: 'No pudimos confirmar ahora. Tu solicitud sigue guardada: intenta con el enlace más tarde.' },
    unavailable: { title: 'El boletín aún no abre', body: 'Las suscripciones aún no están abiertas. Tu solicitud se guarda hasta que venza el enlace.' },
  },
};

function langOf(request: Request): NewsletterLocale {
  const q = new URL(request.url).searchParams.get('lang');
  if (isNewsletterLocale(q)) return q;
  return /^es\b/i.test(request.headers.get('Accept-Language') ?? '') ? 'es' : 'en';
}

function page(locale: NewsletterLocale, kind: PageKind, statusCode: number, opts: { token?: string } = {}): Response {
  const t = PAGE_TEXT[locale][kind];
  const action = `${kind === 'cancel' ? '/newsletter/cancel' : '/newsletter/confirm'}?lang=${locale}`;
  const form = t.button && opts.token
    ? `<form method="post" action="${action}"><input type="hidden" name="token" value="${escapeHtml(opts.token)}"><button type="submit">${escapeHtml(t.button)}</button></form>`
    : '';
  const back = `${SITE}${newsletterPath(locale)}`;
  const html = `<!DOCTYPE html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(t.title)} — Watchboard</title>
<style>body{background:#0a0b0e;color:#e8e9ed;font-family:sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0}
.card{background:#181b23;padding:32px;border-radius:8px;border:1px solid #2a2d3a;text-align:center;max-width:420px}
h1{font-size:20px;margin:0 0 12px}p{color:#9498a8;font-size:14px}
button{background:#c0392b;color:#fff;border:0;border-radius:4px;padding:10px 18px;font-size:15px;cursor:pointer}
a{color:#e74c3c;text-decoration:underline}</style></head>
<body><main class="card"><h1>${escapeHtml(t.title)}</h1><p>${escapeHtml(t.body)}</p>${form}<p><a href="${back}">Watchboard</a> · <a href="${SITE}${privacyPath(locale)}">${locale === 'es' ? 'Privacidad' : 'Privacy'}</a></p></main></body></html>`;
  return new Response(html, {
    status: statusCode,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

// ── Legacy (#409): addresses stored before the retirement ──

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

/** Unsubscribe an email stored before the retirement. */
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

/** Get all legacy subscriber records (key + email) via KV prefix listing. */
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
export async function handleNewsletter(
  request: Request,
  env: Env,
  path: string,
  deps: Partial<NewsletterDeps> = {},
): Promise<Response> {
  const d: NewsletterDeps = { ...DEFAULT_DEPS, ...deps };

  if (path === '/newsletter/status' && request.method === 'GET') return status(env);

  // While RESEND_API_KEY is unset this answers 503 before reading the body,
  // so no address is parsed, logged or stored.
  if (path === '/newsletter/subscribe' && request.method === 'POST') return subscribe(request, env, d);

  if (path === '/newsletter/confirm' && (request.method === 'GET' || request.method === 'POST')) {
    return confirm(request, env, d);
  }
  if (path === '/newsletter/cancel' && (request.method === 'GET' || request.method === 'POST')) {
    return cancel(request, env, d);
  }

  // POST /newsletter/unsubscribe (legacy addresses)
  if (path === '/newsletter/unsubscribe' && request.method === 'POST') {
    const body = await request.json().catch(() => null) as { email?: string } | null;
    if (!body?.email) {
      return Response.json({ error: 'Email required' }, { status: 400 });
    }
    return unsubscribe(body.email, env);
  }

  // GET /newsletter/unsubscribe?token=... (legacy HMAC link)
  if (path === '/newsletter/unsubscribe' && request.method === 'GET') {
    const url = new URL(request.url);
    const token = url.searchParams.get('token');
    if (!token) {
      return new Response(unsubscribeMissingHtml, { status: 400, headers: { 'Content-Type': 'text/html' } });
    }
    return unsubscribeByToken(token, env);
  }

  // POST /newsletter/send — retired (#409); the issue is sent from CI.
  if (path === '/newsletter/send' && request.method === 'POST') {
    return newsletterGone();
  }

  return Response.json({ error: 'Not found' }, { status: 404 });
}
