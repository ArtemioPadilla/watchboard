import { describe, expect, it, vi } from 'vitest';
import { handleReport, handleReports, REPORT_BODY_MAX_BYTES, REPORT_DAILY_CAP, REPORT_PREFIX, type ReportEnv } from '../worker/handlers/report';
import { memoryCounterStore, REPORT_IP_LIMIT } from '../worker/lib/rate-limit';
import { forwardReports } from '../scripts/ci/forward-reports';
import { parseReport, REPORT_TTL_DAYS, reportPage } from '../src/lib/report';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const GOOD = { kind: 'data', page: 'https://watchboard.dev/es/mexico/?x=1#sec-figures', message: 'La cifra de inflación no coincide.', contact: '', locale: 'es', website: '' };

function setup(env: Partial<ReportEnv> = { ALERTS_SECRET: 's' }) {
  const store = new Map<string, string>(), ttl = new Map<string, number | undefined>();
  const kv = {
    get: async (k: string, type?: string) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
    put: async (k: string, v: string, o?: { expirationTtl?: number }) => { store.set(k, v); ttl.set(k, o?.expirationTtl); },
    delete: async (k: string) => { store.delete(k); },
    list: async ({ prefix = '', limit = 1000 }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((name) => ({ name })) }),
  };
  const full = { PUSH_SUBSCRIPTIONS: kv, ...env } as unknown as ReportEnv;
  const send = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('{"ok":true}'));
  let n = 0;
  const deps = { limiter: memoryCounterStore(), now: () => NOW, fetch: send as unknown as typeof fetch, id: () => `id${n++}` };
  const post = (body: unknown, headers: Record<string, string> = {}) => handleReport(new Request('https://push.watchboard.dev/report', {
    method: 'POST', headers: { Origin: 'https://watchboard.dev', 'CF-Connecting-IP': '1.2.3.4', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
  }), full, deps);
  const waiting = () => [...store.keys()].filter((k) => k.startsWith(REPORT_PREFIX));
  return { store, ttl, full, send, post, waiting };
}

describe('POST /report', () => {
  it('keeps the least it can, for 30 days at most', async () => {
    const t = setup();
    expect((await t.post(GOOD)).status).toBe(202);
    const [key] = t.waiting();
    expect(JSON.parse(t.store.get(key)!)).toEqual({ kind: 'data', page: '/es/mexico/#sec-figures', message: GOOD.message, contact: '', locale: 'es', at: '2026-12-24T12:00:00.000Z' });
    expect(t.ttl.get(key)).toBe(REPORT_TTL_DAYS * 86_400);
    expect([...t.store.values()].join()).not.toContain('1.2.3.4');
  });

  it('sends it at once and keeps nothing when the Worker has the bot', async () => {
    const t = setup({ TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_ALERT_CHAT_ID: '-1' });
    expect((await t.post(GOOD)).status).toBe(202);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.waiting()).toEqual([]);
    t.send.mockResolvedValue(new Response('', { status: 500 }));
    await t.post(GOOD);
    expect(t.waiting()).toHaveLength(1);
  });

  it('refuses other sites, other methods, nonsense and too much text', async () => {
    const t = setup();
    expect((await t.post(GOOD, { Origin: 'https://example.com' })).status).toBe(403);
    expect((await t.post({ ...GOOD, kind: 'x' })).status).toBe(400);
    expect((await t.post({ ...GOOD, message: 'corto' })).status).toBe(400);
    expect((await t.post('{', {})).status).toBe(400);
    expect((await t.post('x'.repeat(REPORT_BODY_MAX_BYTES + 1), { 'CF-Connecting-IP': '9.9.9.9' })).status).toBe(413);
    expect(t.waiting()).toEqual([]);
  });

  it('thanks a robot and keeps nothing of it', async () => {
    const t = setup();
    expect((await t.post({ ...GOOD, website: 'http://spam' })).status).toBe(202);
    expect(t.store.size).toBe(0);
  });

  it('has a limit per client and another for everybody', async () => {
    const t = setup();
    for (let i = 0; i < REPORT_IP_LIMIT.limit; i++) expect((await t.post(GOOD)).status).toBe(202);
    expect((await t.post(GOOD)).status).toBe(429);
    for (let i = REPORT_IP_LIMIT.limit; i < REPORT_DAILY_CAP; i++) await t.post(GOOD, { 'CF-Connecting-IP': `10.0.0.${i}` });
    expect((await t.post(GOOD, { 'CF-Connecting-IP': '10.0.1.1' })).status).toBe(503);
    expect(t.waiting()).toHaveLength(REPORT_DAILY_CAP);
  });

  it('says no when nobody would read it', async () => {
    expect((await setup({}).post(GOOD)).status).toBe(503);
  });
});

describe('taking the reports out', () => {
  const collector = (t: ReturnType<typeof setup>, telegramOk = true) => {
    const texts: string[] = [];
    const request = (async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://api.telegram.org')) { texts.push(JSON.parse(String(init!.body)).text); return new Response('', { status: telegramOk ? 200 : 500 }); }
      return handleReports(new Request(url, init), t.full, new URL(url).pathname);
    }) as unknown as typeof fetch;
    return { texts, request };
  };
  const SECRETS = { ALERTS_SECRET: 's', TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_ALERT_CHAT_ID: '-1', TELEGRAM_CHANNEL_ID: '-2' };

  it('delivers each one to the ops chat and then deletes it', async () => {
    const t = setup();
    await t.post(GOOD);
    const c = collector(t);
    expect(await forwardReports(SECRETS, c.request, () => {})).toBe(0);
    expect(c.texts).toEqual(['Reader report · data · es · 2026-12-24 12:00 UTC\nhttps://watchboard.dev/es/mexico/#sec-figures\n\nLa cifra de inflación no coincide.']);
    expect(t.waiting()).toEqual([]);
  });

  it('keeps what Telegram did not take, and never writes to the public channel', async () => {
    const t = setup();
    await t.post(GOOD);
    expect(await forwardReports(SECRETS, collector(t, false).request, () => {})).toBe(1);
    expect(t.waiting()).toHaveLength(1);
    const c = collector(t);
    expect(await forwardReports({ ...SECRETS, TELEGRAM_CHANNEL_ID: '-1' }, c.request, () => {})).toBe(1);
    expect(c.texts).toEqual([]);
  });

  it('needs the secret', async () => {
    const t = setup();
    expect((await handleReports(new Request('https://push.watchboard.dev/reports'), t.full, '/reports')).status).toBe(401);
  });
});

describe('what a report may say', () => {
  it('only names pages of this site', () => {
    expect(reportPage('/es/hoy/')).toBe('/es/hoy/');
    expect(reportPage('https://evil.example/x')).toBe('');
    expect(reportPage('javascript:alert(1)')).toBe('');
    expect(parseReport({ ...GOOD, contact: 'a@b.c\nX: y' })?.contact).toBe('a@b.c X: y');
  });
});
