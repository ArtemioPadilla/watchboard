/**
 * The daily edition's push notice (plan 4.3): who gets it, once a day and
 * never twice, and that asking for it needs no topic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../worker/web-push', () => ({ sendPushNotification: vi.fn(async () => ({ success: true, gone: false })) }));

import { sendPushNotification } from '../worker/web-push';
import { EDITION_BATCH, EDITION_NOTICE_URL, EDITION_STATE_KEY, sendEdition } from '../worker/handlers/edition';
import { handlePreferences } from '../worker/handlers/preferences';
import { handleSubscribe } from '../worker/handlers/subscribe';
import { handleUnsubscribe } from '../worker/handlers/unsubscribe';
import { subKeyForEndpoint } from '../worker/lib/push-subs';
import worker, { type Env } from '../worker/index';
import { EDITION_CATEGORIES, NOTICE_BODY_MAX, editionNotice } from '../src/lib/edition-alerts';

const NOON = Date.parse('2026-12-23T12:15:00Z');
const FCM = 'https://fcm.googleapis.com/fcm/send/';
const KEYS = { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) };
const url = (es: boolean) => `https://watchboard.dev/${es ? 'es/hoy' : 'today'}/2026-12-23/`;
const FILE = {
  date: '2026-12-23',
  en: editionNotice(['A flood kills 19', 'A vote passes'], 'en', url(false), 'https://watchboard.dev/og/today/2026-12-23.png'),
  es: editionNotice(['Una inundación mata a 19', 'Se aprueba un voto'], 'es', url(true), 'https://watchboard.dev/og/hoy/2026-12-23.png'),
};

function setup(readers: { en?: number; es?: number } = {}, file: unknown = FILE) {
  const store = new Map<string, string>();
  for (const lang of ['en', 'es'] as const) {
    const keys = Array.from({ length: readers[lang] ?? 0 }, (_, i) => `sub:${lang}${i}`);
    if (keys.length) store.set(`edition-subs:${EDITION_CATEGORIES[lang]}`, JSON.stringify(keys));
    for (const k of keys) store.set(k, JSON.stringify({ endpoint: `${FCM}${k.slice(4)}`, keys: KEYS, trackers: [], categories: [EDITION_CATEGORIES[lang]] }));
  }
  const kv = {
    get: vi.fn(async (k: string, type?: string) => { const v = store.get(k); return v === undefined ? null : type === 'json' ? JSON.parse(v) : v; }),
    put: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
    delete: vi.fn(async (k: string) => { store.delete(k); }),
  };
  const env = { PUSH_SUBSCRIPTIONS: kv, VAPID_PUBLIC_KEY: 'pub' } as unknown as Env;
  const fetch = vi.fn(async (_url: string) => Response.json(file));
  const run = (now = NOON) => sendEdition(env, { fetch, now: () => now });
  const json = (k: string) => (store.has(k) ? JSON.parse(store.get(k)!) : undefined);
  return { store, kv, env, fetch, run, json };
}
const sentTo = () => vi.mocked(sendPushNotification).mock.calls.map((c) => c[0].endpoint.slice(FCM.length));
const sentText = (i = 0) => JSON.parse(vi.mocked(sendPushNotification).mock.calls[i][1] as string);

beforeEach(() => { vi.mocked(sendPushNotification).mockReset().mockResolvedValue({ success: true, gone: false } as never); });

describe('the notice of the day', () => {
  it('goes once to each reader, in the language they chose, and opens that edition', async () => {
    const s = setup({ en: 1, es: 1 });
    expect(await s.run()).toMatchObject({ sent: 2, failed: 0 });
    expect(s.fetch).toHaveBeenCalledWith(EDITION_NOTICE_URL, expect.anything());
    expect(sentTo()).toEqual(['en0', 'es0']);
    expect(sentText(0)).toMatchObject({ title: 'A flood kills 19', body: "Today's edition, in 2 stories. Also: A vote passes.", url: url(false), tag: 'edition-2026-12-23' });
    expect(sentText(1)).toMatchObject({ title: 'Una inundación mata a 19', url: url(true) });
    expect(await s.run(NOON + 15 * 60_000)).toMatchObject({ sent: 0, why: 'done' });
    expect(sentTo()).toHaveLength(2);
  });

  it('says nothing while the site still has an earlier edition, and tries again', async () => {
    const s = setup({ es: 1 }, { ...FILE, date: '2026-12-22' });
    expect(await s.run()).toMatchObject({ sent: 0, why: 'not-out' });
    expect(s.store.has(EDITION_STATE_KEY)).toBe(false);
    s.fetch.mockResolvedValue(Response.json(FILE));
    expect((await s.run()).sent).toBe(1);
  });

  it.each([
    ['no edition yet', null, 'not-out'],
    ['a link out of the site', { ...FILE, es: { ...FILE.es, url: 'https://evil.example/' } }, 'unreadable'],
    ['a notice without a title', { ...FILE, en: { ...FILE.en, title: '' } }, 'unreadable'],
  ])('%s sends nothing', async (_name, file, why) => {
    const s = setup({ en: 1, es: 1 }, file);
    expect(await s.run()).toMatchObject({ sent: 0, why });
    expect(sendPushNotification).not.toHaveBeenCalled();
  });

  it('asks the site for nothing when nobody chose it', async () => {
    const s = setup();
    expect(await s.run()).toMatchObject({ why: 'nobody' });
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.kv.put).not.toHaveBeenCalled();
  });

  it('works in batches, telling every reader once although some have left', async () => {
    const s = setup({ en: EDITION_BATCH + 5, es: 10 });
    vi.mocked(sendPushNotification).mockImplementation((async (sub: { endpoint: string }) => (sub.endpoint.endsWith('/en3') ? { success: false, gone: true } : { success: true, gone: false })) as never);
    const first = await s.run();
    expect(first.sent).toBe(EDITION_BATCH - 1);
    expect(s.json(EDITION_STATE_KEY)).toMatchObject({ complete: false, done: { en: EDITION_BATCH - 1, es: 0 } });
    expect(s.store.has('sub:en3')).toBe(false);
    while ((await s.run()).why !== 'done');
    const told = sentTo();
    expect(new Set(told).size).toBe(told.length);
    expect(told).toHaveLength(EDITION_BATCH + 15);
  });

  it('records the batch before sending it: a run that dies does not repeat', async () => {
    const s = setup({ es: 2 });
    vi.mocked(sendPushNotification).mockImplementation((async () => { expect(s.json(EDITION_STATE_KEY).complete).toBe(true); throw new Error('boom'); }) as never);
    expect(await s.run()).toMatchObject({ sent: 0, failed: 2 });
    expect((await s.run()).why).toBe('done');
  });

  it('a failure in it does not stop the topics alerts', async () => {
    const s = setup({ es: 1 });
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { seen.push(String(u)); if (String(u) === EDITION_NOTICE_URL) throw new Error('down'); return new Response('<rss></rss>'); }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await worker.scheduled({ scheduledTime: NOON, cron: '*/15 * * * *' } as never, s.env, { waitUntil: () => {} } as never);
      expect(seen).toContain('https://watchboard.dev/rss.xml');
      expect(error).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });

  it('GET /health says when it last went out', async () => {
    const s = setup({ es: 1 });
    await s.run();
    const health = await (await worker.fetch(new Request('https://push.watchboard.dev/health'), s.env)).json() as { edition: unknown };
    expect(health.edition).toEqual({ date: '2026-12-23', done: { en: 0, es: 1 }, complete: true });
  });
});

describe('asking for it', () => {
  const req = (method: string, path: string, body: unknown) => new Request(`https://push.watchboard.dev${path}`, { method, body: JSON.stringify(body) });
  const deps = { fetch: async () => Response.json({ trackers: [{ slug: 'israel' }] }), now: () => NOON };
  const endpoint = `${FCM}me`;

  it('needs no topic, and leaves no trace when it ends', async () => {
    const s = setup();
    const me = await subKeyForEndpoint(endpoint);
    const ok = await handleSubscribe(req('POST', '/subscribe', { subscription: { endpoint, keys: KEYS }, trackers: [], categories: ['edition-es'] }), s.env, deps);
    expect(ok.status).toBe(200);
    expect(s.json('edition-subs:edition-es')).toEqual([me]);

    // It moves to English and adds a topic.
    const put = await handlePreferences(req('PUT', '/preferences', { endpoint, trackers: ['israel'], categories: ['edition-en', 'breaking'] }), s.env, deps);
    expect(put.status).toBe(200);
    expect(s.store.has('edition-subs:edition-es')).toBe(false);
    expect(s.json('edition-subs:edition-en')).toEqual([me]);
    expect(s.json('tracker-subs:israel')).toEqual([me]);

    // Without the edition a topic is needed again.
    expect((await handlePreferences(req('PUT', '/preferences', { endpoint, trackers: [], categories: ['breaking'] }), s.env, deps)).status).toBe(400);

    await handleUnsubscribe(req('POST', '/unsubscribe', { endpoint }), s.env, deps);
    expect([...s.store.keys()].filter((k) => /^(sub|tracker-subs|edition-subs):/.test(k))).toEqual([]);
  });

  it('a list with no topic and no edition is still refused', async () => {
    const s = setup();
    const res = await handleSubscribe(req('POST', '/subscribe', { subscription: { endpoint, keys: KEYS }, trackers: [], categories: ['breaking'] }), s.env, deps);
    expect(res.status).toBe(400);
  });
});

describe('its words', () => {
  it('leaves out the titles that do not fit whole', () => {
    const long = `${'word '.repeat(40)}end`;
    const n = editionNotice(['Lead.', long, 'Short one', 'Another'], 'es', 'u', 'i');
    expect(n.title).toBe('Lead');
    expect(n.body).toBe('La edición de hoy, en 4 historias. También: Short one. Another.');
    expect(n.body.length).toBeLessThanOrEqual(NOTICE_BODY_MAX);
  });

  it('counts every story of the edition, also those whose headline is left out for being in English', () => {
    expect(editionNotice(['Uno', 'Dos', 'Tres'], 'es', 'u', 'i', 5).body).toBe('La edición de hoy, en 5 historias. También: Dos. Tres.');
  });
});
