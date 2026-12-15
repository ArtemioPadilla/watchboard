import { describe, it, expect } from 'vitest';
import { checkSpanishChannels } from './check-spanish-channels';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('check-spanish-channels: read-only, sends nothing', () => {
  it('not configured: both missing, no request at all', async () => {
    const calls: string[] = [];
    const r = await checkSpanishChannels({ TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100en' }, (async (u: string) => { calls.push(u); return json({}); }) as never);
    expect(r.map((x) => x.status)).toEqual(['missing', 'missing']);
    expect(calls).toEqual([]);
  });

  it('configured: only getMe, getChatMember and a Bluesky login — never sendMessage or a post', async () => {
    const calls: string[] = [];
    const fetchFn = (async (u: string) => {
      calls.push(u.replace(/bot[^/]+\//, 'bot…/'));
      if (u.endsWith('/getMe')) return json({ ok: true, result: { id: 42 } });
      if (u.includes('/getChatMember')) return json({ ok: true, result: { status: 'administrator', can_post_messages: true } });
      return json({ did: 'did:plc:es' });
    }) as never;
    const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100en', TELEGRAM_CHANNEL_ID_ES: '-100es', BLUESKY_HANDLE_ES: 'es.bsky.social', BLUESKY_PASSWORD_ES: 'pw' };
    const r = await checkSpanishChannels(env, fetchFn);
    expect(r.map((x) => x.status)).toEqual(['ok', 'ok']);
    expect(calls.every((u) => /\/getMe$|\/getChatMember\?|createSession$/.test(u))).toBe(true);
  });

  it('broken: the bot is not an admin of the channel, or the Spanish id is the English channel', async () => {
    const fetchFn = (async (u: string) => (u.endsWith('/getMe') ? json({ ok: true, result: { id: 42 } }) : json({ ok: true, result: { status: 'member' } }))) as never;
    const r = await checkSpanishChannels({ TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID_ES: '-100es' }, fetchFn);
    expect(r[0]).toMatchObject({ status: 'broken', detail: expect.stringContaining('not an administrator') });
    const same = await checkSpanishChannels({ TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-1', TELEGRAM_CHANNEL_ID_ES: '-1' }, fetchFn);
    expect(same[0].status).toBe('broken');
  });
});
