/**
 * The relaunched newsletter's double opt-in (worker/handlers/newsletter.ts):
 * the no-op while RESEND_API_KEY is unset, the token lifecycle (create,
 * confirm once, expire, cancel), the abuse limits, and the legacy #409 routes,
 * which must keep working and must be the only code touching `newsletter:` keys.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  ADDRESS_DAILY_CAP,
  ADDRESS_DAY_PREFIX,
  COOLDOWN_PREFIX,
  DAILY_COUNT_PREFIX,
  SUBSCRIBE_BODY_MAX_BYTES,
  PENDING_PREFIX,
  addConfirmedContact,
  confirmationEmail,
  handleNewsletter,
  type PendingSubscription,
} from '../worker/handlers/newsletter';
import worker, { type Env } from '../worker/index';
import { TRACKER_DIRECTORY_URL } from '../worker/lib/push-subs';
import { NEWSLETTER_IP_LIMIT, memoryCounterStore } from '../worker/lib/rate-limit';
import {
  DAILY_CONFIRMATION_CAP,
  NEWSLETTER_TOPICS,
  PENDING_TTL_SECONDS,
  resendSegmentName,
  resendStoryName,
  resendTopicName,
} from '../src/lib/newsletter';

const T0 = Date.parse('2026-12-14T12:00:00Z');

function fakeKv(seed: Record<string, string> = {}) {
  const store = new Map(Object.entries(seed));
  const ttl = new Map<string, number | undefined>();
  const kv = {
    get: vi.fn(async (key: string, type?: string) => {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (key: string, value: string, opts?: { expirationTtl?: number }) => {
      store.set(key, value);
      ttl.set(key, opts?.expirationTtl);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    list: vi.fn(async ({ prefix }: { prefix?: string } = {}) => ({
      keys: [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    })),
  };
  return { kv, store, ttl };
}

/** A tiny Resend: segments, topics, contacts, emails. */
function fakeResend(opts: { existing?: string[]; failEmails?: boolean; noTopics?: boolean; failContacts?: boolean } = {}) {
  const calls: Array<{ method: string; path: string; body: unknown; headers: Record<string, string> }> = [];
  const contacts = new Map<string, { segments: string[]; topics: Record<string, string>; unsubscribed: boolean }>();
  for (const e of opts.existing ?? []) contacts.set(e, { segments: ['seg-en'], topics: {}, unsubscribed: true });
  const topics = opts.noTopics ? [] : NEWSLETTER_TOPICS.map((t, i) => ({ id: `top-${i}`, name: resendTopicName(t) }));
  const segments = [
    { id: 'seg-en', name: resendSegmentName('en') },
    { id: 'seg-es', name: resendSegmentName('es') },
  ];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname, body, headers: (init?.headers ?? {}) as Record<string, string> });
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
    const p = url.pathname;
    if (method === 'POST' && p === '/emails') return opts.failEmails ? json(500, { message: 'down' }) : json(200, { id: 'email-1' });
    if (method === 'GET' && p === '/segments') return json(200, { object: 'list', has_more: false, data: segments });
    if (method === 'GET' && p === '/topics') return json(200, { object: 'list', has_more: false, data: topics });
    if (method === 'POST' && p === '/contacts') {
      if (opts.failContacts) return json(500, { message: 'down' });
      if (contacts.has(body.email)) return json(409, { name: 'conflict', message: 'Contact already exists' });
      contacts.set(body.email, {
        segments: body.segments.map((s: { id: string }) => s.id),
        topics: Object.fromEntries(body.topics.map((t: { id: string; subscription: string }) => [t.id, t.subscription])),
        unsubscribed: body.unsubscribed,
      });
      return json(201, { id: 'c-1' });
    }
    const m = /^\/contacts\/([^/]+)(\/topics|\/segments\/([^/]+))?$/.exec(p);
    if (m) {
      const c = contacts.get(decodeURIComponent(m[1]));
      if (!c) return json(404, { message: 'not found' });
      if (method === 'PATCH' && !m[2]) c.unsubscribed = body.unsubscribed;
      else if (method === 'PATCH' && m[2] === '/topics') for (const t of body) c.topics[t.id] = t.subscription;
      else if (method === 'POST' && m[3]) c.segments.push(m[3]);
      else if (method === 'DELETE' && m[3]) c.segments = c.segments.filter((s) => s !== m[3]);
      return json(200, { id: 'c-1' });
    }
    return json(404, { message: `no route ${method} ${p}` });
  });
  return { fetch, calls, contacts };
}

function envWith(kv: ReturnType<typeof fakeKv>['kv'], extra: Partial<Env> = {}): Env {
  return { PUSH_SUBSCRIPTIONS: kv, ...extra } as unknown as Env;
}

const URL_BASE = 'https://push.watchboard.dev';

function postJson(path: string, body: unknown) {
  return new Request(`${URL_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function postForm(path: string, token: string) {
  return new Request(`${URL_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
  });
}

const SIGNUP = { email: 'Reader@Example.com ', locale: 'es', topics: ['overview', 'conflict', 'bogus'], consent: true, website: '' };

async function subscribed(overrides: { now?: number; resend?: ReturnType<typeof fakeResend> } = {}) {
  const k = fakeKv();
  const resend = overrides.resend ?? fakeResend();
  const env = envWith(k.kv, { RESEND_API_KEY: 're_test' });
  const deps = { fetch: resend.fetch, now: () => overrides.now ?? T0, randomToken: () => 'tok-123' };
  const res = await handleNewsletter(postJson('/newsletter/subscribe', SIGNUP), env, '/newsletter/subscribe', deps);
  return { ...k, env, resend, deps, res };
}

describe('newsletter while the provider is not configured', () => {
  it('status says not configured, so the site form stays "coming soon"', async () => {
    const { kv } = fakeKv();
    const res = await handleNewsletter(new Request(`${URL_BASE}/newsletter/status`), envWith(kv), '/newsletter/status');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ configured: false, locales: ['en', 'es'] });
  });

  it('subscribe answers 503 (not 410), reads no body and stores nothing', async () => {
    const { kv, store } = fakeKv();
    const fetch = vi.fn();
    const req = postJson('/newsletter/subscribe', SIGNUP);
    const json = vi.spyOn(req, 'json');
    const res = await handleNewsletter(req, envWith(kv), '/newsletter/subscribe', { fetch });
    expect(res.status).toBe(503);
    expect((await res.json()) as { error: string }).toMatchObject({ error: 'not_configured' });
    expect(json).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a blank key counts as unset', async () => {
    const { kv } = fakeKv();
    const res = await handleNewsletter(postJson('/newsletter/subscribe', SIGNUP), envWith(kv, { RESEND_API_KEY: '  ' }), '/newsletter/subscribe');
    expect(res.status).toBe(503);
  });

  it('confirm answers 503 with a page', async () => {
    const { kv } = fakeKv();
    const res = await handleNewsletter(postForm('/newsletter/confirm', 'x'), envWith(kv), '/newsletter/confirm');
    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toMatch(/text\/html/);
  });

  it('the Worker router routes /newsletter/subscribe to the 503, with CORS', async () => {
    const { kv } = fakeKv();
    const res = await worker.fetch(postJson('/newsletter/subscribe', SIGNUP), envWith(kv));
    expect(res.status).toBe(503);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://watchboard.dev');
  });
});

describe('double opt-in token lifecycle', () => {
  it('subscribe creates one pending record with a 48 h TTL and sends one confirmation email', async () => {
    const { res, store, ttl, resend } = await subscribed();
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, status: 'confirmation_sent' });

    const pendingKeys = [...store.keys()].filter((k) => k.startsWith(PENDING_PREFIX));
    expect(pendingKeys).toHaveLength(1);
    // The key is a hash of the token, never the token or the address itself.
    expect(pendingKeys[0]).not.toContain('tok-123');
    expect(pendingKeys[0]).not.toContain('reader');
    expect(ttl.get(pendingKeys[0])).toBe(PENDING_TTL_SECONDS);
    const record = JSON.parse(store.get(pendingKeys[0])!) as PendingSubscription;
    expect(record).toMatchObject({
      email: 'reader@example.com',
      locale: 'es',
      topics: ['overview', 'conflict'],
      requestedAt: '2026-12-14T12:00:00.000Z',
      expiresAt: '2026-12-16T12:00:00.000Z',
    });

    const emails = resend.calls.filter((c) => c.path === '/emails');
    expect(emails).toHaveLength(1);
    const mail = emails[0].body as { to: string[]; subject: string; text: string; html: string };
    expect(mail.to).toEqual(['reader@example.com']);
    expect(mail.subject).toBe('Confirma tu suscripción a Watchboard');
    expect(mail.text).toContain('https://push.watchboard.dev/newsletter/confirm?token=tok-123');
    expect(mail.text).toContain('https://push.watchboard.dev/newsletter/cancel?token=tok-123');
    expect(mail.text).toContain('https://watchboard.dev/es/privacidad/');
    expect(emails[0].headers['Idempotency-Key']).toMatch(/^nl-confirm-[0-9a-f]{40}$/);
    // Nothing is added to the list before confirmation.
    expect(resend.calls.some((c) => c.path === '/contacts')).toBe(false);
  });

  it('GET confirm only shows the button (a mail scanner must not confirm)', async () => {
    const { env, deps, store, resend } = await subscribed();
    const res = await handleNewsletter(new Request(`${URL_BASE}/newsletter/confirm?token=tok-123`), env, '/newsletter/confirm', deps);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<form method="post" action="/newsletter/confirm?lang=es">');
    expect(html).toContain('value="tok-123"');
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(true);
    expect(resend.contacts.size).toBe(0);
  });

  it('POST confirm adds the contact once, with its segment and topics, and deletes the record', async () => {
    const { env, deps, store, resend } = await subscribed();
    const res = await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), env, '/newsletter/confirm', deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Suscripción confirmada');

    const c = resend.contacts.get('reader@example.com')!;
    expect(c.unsubscribed).toBe(false);
    expect(c.segments).toEqual(['seg-es']);
    const optIn = Object.entries(c.topics).filter(([, v]) => v === 'opt_in').map(([k]) => k);
    expect(optIn).toEqual(['top-0', 'top-1']); // overview, conflict
    expect(Object.keys(c.topics)).toHaveLength(NEWSLETTER_TOPICS.length);
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(false);

    // Confirm once: the same token is now dead.
    const again = await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), env, '/newsletter/confirm', deps);
    expect(again.status).toBe(410);
    expect(resend.calls.filter((x) => x.method === 'POST' && x.path === '/contacts')).toHaveLength(1);
  });

  it('an expired token is refused, deleted, and reaches no provider', async () => {
    const { env, store, resend } = await subscribed();
    const later = { fetch: resend.fetch, now: () => T0 + PENDING_TTL_SECONDS * 1000 + 1, randomToken: () => 'x' };
    const before = resend.calls.length;
    const res = await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), env, '/newsletter/confirm', later);
    expect(res.status).toBe(410);
    expect(await res.text()).toContain('Enlace vencido o ya usado');
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(false);
    expect(resend.calls.length).toBe(before);
  });

  it('an unknown or missing token is refused', async () => {
    const { env, deps } = await subscribed();
    expect((await handleNewsletter(postForm('/newsletter/confirm', 'nope'), env, '/newsletter/confirm', deps)).status).toBe(410);
    expect((await handleNewsletter(postForm('/newsletter/confirm', ''), env, '/newsletter/confirm', deps)).status).toBe(400);
  });

  it('cancel deletes the pending address right away; the confirm link then dies', async () => {
    const { env, deps, store } = await subscribed();
    const page = await handleNewsletter(new Request(`${URL_BASE}/newsletter/cancel?token=tok-123`), env, '/newsletter/cancel', deps);
    expect(page.status).toBe(200);
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(true);
    const res = await handleNewsletter(postForm('/newsletter/cancel', 'tok-123'), env, '/newsletter/cancel', deps);
    expect(res.status).toBe(200);
    expect([...store.values()].some((v) => v.includes('reader@example.com'))).toBe(false);
    expect((await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), env, '/newsletter/confirm', deps)).status).toBe(410);
  });

  it('a provider failure on confirm keeps the token so the reader can retry', async () => {
    const resend = fakeResend({ failContacts: true });
    const { env, deps, store } = await subscribed({ resend });
    const res = await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), env, '/newsletter/confirm', deps);
    expect(res.status).toBe(502);
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(true);
  });

  it('topics missing in Resend answer 503 and keep the token (run send.ts --mode setup)', async () => {
    const resend = fakeResend({ noTopics: true });
    const { env, deps, store } = await subscribed({ resend });
    const res = await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), env, '/newsletter/confirm', deps);
    expect(res.status).toBe(503);
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(true);
  });

  it('a failed confirmation email leaves no address behind', async () => {
    const { res, store } = await subscribed({ resend: fakeResend({ failEmails: true }) });
    expect(res.status).toBe(502);
    expect([...store.keys()].some((k) => k.startsWith(PENDING_PREFIX))).toBe(false);
    expect([...store.keys()].some((k) => k.startsWith(COOLDOWN_PREFIX))).toBe(false);
  });

  it('re-subscribing an existing (unsubscribed) contact updates it and moves it to one segment', async () => {
    const resend = fakeResend({ existing: ['reader@example.com'] });
    const record: PendingSubscription = {
      email: 'reader@example.com', locale: 'es', topics: ['science'], privacyNotice: 'x',
      requestedAt: '', expiresAt: '',
    };
    await addConfirmedContact(record, 're_test', resend.fetch);
    const c = resend.contacts.get('reader@example.com')!;
    expect(c.unsubscribed).toBe(false);
    expect(c.segments).toEqual(['seg-es']);
    expect(c.topics['top-6']).toBe('opt_in'); // science
    expect(c.topics['top-0']).toBe('opt_out');
  });
});

// Plan 4.3: a single story, not a whole field.
describe('single stories', () => {
  const setup = (known: string[] | null) => {
    const resend = fakeResend();
    const made: string[] = [];
    const fetch = async (input: string, init?: RequestInit) => {
      if (input === TRACKER_DIRECTORY_URL) return known ? new Response(JSON.stringify({ trackers: known.map((slug) => ({ slug })) })) : new Response('', { status: 500 });
      if (init?.method === 'POST' && new URL(input).pathname === '/topics') { made.push(JSON.parse(String(init.body)).name); return new Response(JSON.stringify({ id: 'story-new' }), { status: 201 }); }
      return resend.fetch(input, init);
    };
    const k = fakeKv();
    const env = envWith(k.kv, { RESEND_API_KEY: 're_test' });
    const deps = { fetch, now: () => T0, randomToken: () => 'tok-123' };
    const ask = (body: object) => handleNewsletter(postJson('/newsletter/subscribe', { ...SIGNUP, ...body }), env, '/newsletter/subscribe', deps);
    return { ...k, env, deps, resend, made, ask };
  };

  it('keeps the ones the site has, and confirming makes their topic and opts the reader in', async () => {
    const x = setup(['colombia', 'climate-solutions']);
    expect((await x.ask({ topics: [], stories: ['colombia', 'no-such-topic', '../x'] })).status).toBe(202);
    const record = JSON.parse([...x.store].find(([key]) => key.startsWith(PENDING_PREFIX))![1]) as PendingSubscription;
    expect(record).toMatchObject({ topics: [], stories: ['colombia'] });
    expect((await handleNewsletter(postForm('/newsletter/confirm', 'tok-123'), x.env, '/newsletter/confirm', x.deps)).status).toBe(200);
    expect(x.made).toEqual([resendStoryName('colombia')]);
    expect(x.resend.contacts.get('reader@example.com')!.topics['story-new']).toBe('opt_in');
  });

  it('refuses too many, none the site has, and any while its directory cannot be read', async () => {
    expect((await setup([]).ask({ stories: Array.from({ length: 11 }, (_, i) => `t-${i}`) })).status).toBe(400);
    expect((await setup(['colombia']).ask({ topics: [], stories: ['other'] })).status).toBe(400);
    expect((await setup(null).ask({ topics: [], stories: ['colombia'] })).status).toBe(503);
  });
});

describe('subscribe validation and abuse limits', () => {
  async function attempt(body: unknown, kvSeed: Record<string, string> = {}) {
    const k = fakeKv(kvSeed);
    const resend = fakeResend();
    const res = await handleNewsletter(
      postJson('/newsletter/subscribe', body),
      envWith(k.kv, { RESEND_API_KEY: 're_test' }),
      '/newsletter/subscribe',
      { fetch: resend.fetch, now: () => T0, randomToken: () => 'tok' },
    );
    return { res, resend, ...k };
  }

  it.each([
    [{ ...SIGNUP, email: 'not-an-email' }, 'invalid_email'],
    [{ ...SIGNUP, topics: ['bogus'] }, 'no_topics'],
    [{ ...SIGNUP, consent: false }, 'consent_required'],
    [{ ...SIGNUP, consent: 'yes' }, 'consent_required'],
  ])('rejects %j with 400', async (body, error) => {
    const { res, store, resend } = await attempt(body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(error);
    expect(store.size).toBe(0);
    expect(resend.fetch).not.toHaveBeenCalled();
  });

  it('the honeypot answers like a success and does nothing', async () => {
    const { res, store, resend } = await attempt({ ...SIGNUP, website: 'http://spam' });
    expect(res.status).toBe(202);
    expect(store.size).toBe(0);
    expect(resend.fetch).not.toHaveBeenCalled();
  });

  it('one confirmation per address per hour, with the same answer', async () => {
    const first = await subscribed();
    const again = await handleNewsletter(postJson('/newsletter/subscribe', SIGNUP), first.env, '/newsletter/subscribe', first.deps);
    expect(again.status).toBe(202);
    expect(first.resend.calls.filter((c) => c.path === '/emails')).toHaveLength(1);
  });

  it('stops at the daily cap, under the free plan’s 100 emails a day', async () => {
    const { res, resend } = await attempt(SIGNUP, { [`${DAILY_COUNT_PREFIX}2026-12-14`]: String(DAILY_CONFIRMATION_CAP) });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe('daily_limit');
    expect(resend.fetch).not.toHaveBeenCalled();
  });

  it('never reads, lists or writes the legacy `newsletter:` keys', async () => {
    const legacy = { 'newsletter:abc': JSON.stringify({ email: 'old@example.com', subscribedAt: '2026-05-01' }) };
    const { kv, store } = fakeKv(legacy);
    const resend = fakeResend();
    const env = envWith(kv, { RESEND_API_KEY: 're_test' });
    const deps = { fetch: resend.fetch, now: () => T0, randomToken: () => 'tok-9' };
    await handleNewsletter(postJson('/newsletter/subscribe', SIGNUP), env, '/newsletter/subscribe', deps);
    await handleNewsletter(postForm('/newsletter/confirm', 'tok-9'), env, '/newsletter/confirm', deps);
    await handleNewsletter(new Request(`${URL_BASE}/newsletter/status`), env, '/newsletter/status', deps);
    const touched = [...kv.get.mock.calls, ...kv.put.mock.calls, ...kv.delete.mock.calls].map((c) => String(c[0]));
    expect(touched.filter((k) => k.startsWith('newsletter:'))).toEqual([]);
    expect(kv.list).not.toHaveBeenCalled();
    expect(store.get('newsletter:abc')).toBe(legacy['newsletter:abc']);
    // And the old address never received anything.
    expect(resend.calls.some((c) => JSON.stringify(c.body ?? '').includes('old@example.com'))).toBe(false);
  });
});

describe('per-client and per-address limits (security audit 2026-12-19)', () => {
  function req(ip: string, body: unknown = SIGNUP) {
    return new Request(`${URL_BASE}/newsletter/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  it(`answers 429 after ${NEWSLETTER_IP_LIMIT.limit} sign-ups an hour from one client, and sends nothing more`, async () => {
    const k = fakeKv();
    const resend = fakeResend();
    const limiter = memoryCounterStore();
    const env = envWith(k.kv, { RESEND_API_KEY: 're_test' });
    let n = 0;
    const deps = { fetch: resend.fetch, now: () => T0, randomToken: () => `tok-${n++}`, limiter };
    const statuses: number[] = [];
    for (let i = 0; i <= NEWSLETTER_IP_LIMIT.limit; i++) {
      const res = await handleNewsletter(
        req('203.0.113.7', { ...SIGNUP, email: `r${i}@example.com` }), env, '/newsletter/subscribe', deps,
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, -1).every((s) => s === 202)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect(resend.calls.filter((c) => c.path === '/emails')).toHaveLength(NEWSLETTER_IP_LIMIT.limit);
    // Another client is unaffected, and the address is never stored as an IP.
    const other = await handleNewsletter(req('198.51.100.9', { ...SIGNUP, email: 'x@example.com' }), env, '/newsletter/subscribe', deps);
    expect(other.status).toBe(202);
    expect([...limiter.data.keys()].some((key) => key.includes('203.0.113.7'))).toBe(false);
    // The over-limit request wrote nothing to KV.
    expect([...k.store.keys()].some((key) => key.startsWith('rl:'))).toBe(false);
  });

  it(`sends at most ${ADDRESS_DAILY_CAP} confirmations to one address a day, with the same 202`, async () => {
    const k = fakeKv();
    const resend = fakeResend();
    const env = envWith(k.kv, { RESEND_API_KEY: 're_test' });
    let n = 0;
    let now = T0;
    const deps = { fetch: resend.fetch, now: () => now, randomToken: () => `tok-${n++}` };
    for (let i = 0; i < ADDRESS_DAILY_CAP + 2; i++) {
      // Two hours apart: the 1 h cooldown alone would allow every one of them.
      now = T0 + i * 2 * 3600_000 - 10 * 3600_000;
      k.store.forEach((_v, key) => { if (key.startsWith(COOLDOWN_PREFIX)) k.store.delete(key); });
      const res = await handleNewsletter(postJson('/newsletter/subscribe', SIGNUP), env, '/newsletter/subscribe', deps);
      expect(res.status).toBe(202);
    }
    expect(resend.calls.filter((c) => c.path === '/emails')).toHaveLength(ADDRESS_DAILY_CAP);
    expect([...k.store.keys()].some((key) => key.startsWith(ADDRESS_DAY_PREFIX))).toBe(true);
  });

  it('refuses an oversized body with 413 before parsing it', async () => {
    const k = fakeKv();
    const resend = fakeResend();
    const big = JSON.stringify({ ...SIGNUP, pad: 'x'.repeat(SUBSCRIBE_BODY_MAX_BYTES) });
    const res = await handleNewsletter(req('203.0.113.8', big), envWith(k.kv, { RESEND_API_KEY: 're_test' }), '/newsletter/subscribe',
      { fetch: resend.fetch, now: () => T0, randomToken: () => 't' });
    expect(res.status).toBe(413);
    expect(k.store.size).toBe(0);
    expect(resend.fetch).not.toHaveBeenCalled();
  });
});

describe('legacy routes keep the #409 behaviour', () => {
  it('POST /newsletter/send is 410 configured or not', async () => {
    for (const extra of [{}, { RESEND_API_KEY: 're_test' }]) {
      const { kv } = fakeKv();
      const res = await handleNewsletter(postJson('/newsletter/send', {}), envWith(kv, extra), '/newsletter/send');
      expect(res.status).toBe(410);
      expect(kv.list).not.toHaveBeenCalled();
    }
  });

  it('an address stored before the retirement can still be removed', async () => {
    const email = 'old@example.com';
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email)))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const key = `newsletter:${hash}`;
    const { kv, store } = fakeKv({ [key]: JSON.stringify({ email }) });
    const res = await handleNewsletter(postJson('/newsletter/unsubscribe', { email }), envWith(kv), '/newsletter/unsubscribe');
    expect(res.status).toBe(200);
    expect(store.has(key)).toBe(false);
  });
});

describe('confirmation email', () => {
  it('names the topics, both links and the privacy notice (English)', () => {
    const m = confirmationEmail({ locale: 'en', topics: ['overview', 'human-rights'] }, { confirmUrl: 'https://c/', cancelUrl: 'https://x/' });
    expect(m.subject).toBe('Confirm your Watchboard subscription');
    expect(m.text).toContain('Weekly overview, Human rights');
    expect(m.text).toContain('https://c/');
    expect(m.text).toContain('https://x/');
    expect(m.text).toContain('https://watchboard.dev/privacy/');
    expect(m.html).toContain('href="https://c/"');
  });
});
