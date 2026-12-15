import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  introProblems, loadIntroPosts, linkFacets, sameText, pinTelegramIntro, pinBlueskyIntro, introTargets, parseAtUri,
  METHODOLOGY_URL, type IntroBskyClient,
} from './intro-posts';
import { graphemeLength } from './alert-format';

describe('src/data/intro-posts.json', () => {
  it('is publishable as committed: methodology link per language, plain text, Bluesky within 300 graphemes', () => {
    const raw = JSON.parse(readFileSync('src/data/intro-posts.json', 'utf8'));
    expect(introProblems(raw)).toEqual([]);
    const posts = loadIntroPosts();
    for (const lang of ['en', 'es'] as const) {
      expect(graphemeLength(posts[lang].bluesky)).toBeLessThanOrEqual(300);
      for (const text of [posts[lang].telegram, posts[lang].bluesky]) {
        expect(text).toContain(METHODOLOGY_URL[lang]);
        // What the intro has to say: tiers 1-4 and the AI label.
        expect(text).toMatch(/\b1\b[\s\S]*\b2\b[\s\S]*\b3\b[\s\S]*\b4\b/);
        expect(text).toMatch(lang === 'en' ? /AI/ : /IA/);
        // No hype.
        expect(text).not.toMatch(/!|revolutionary|best|ultimate|increíble|revolucionari/i);
      }
    }
    expect(posts.es.telegram).not.toContain('https://watchboard.dev/methodology/');
  });

  it('flags a text that is too long, unlinked or HTML', () => {
    const long = 'x '.repeat(200) + METHODOLOGY_URL.en;
    const ok = { telegram: `a ${METHODOLOGY_URL.en}`, bluesky: `b ${METHODOLOGY_URL.en}` };
    const okEs = { telegram: `a ${METHODOLOGY_URL.es}`, bluesky: `b ${METHODOLOGY_URL.es}` };
    expect(introProblems({ en: ok, es: okEs })).toEqual([]);
    expect(introProblems({ en: { ...ok, bluesky: long }, es: okEs })[0]).toMatch(/en\.bluesky: \d+ graphemes/);
    expect(introProblems({ en: ok, es: { ...okEs, telegram: 'sin enlace' } })[0]).toMatch(/es\.telegram: does not link/);
    expect(introProblems({ en: { ...ok, telegram: `<b>x</b> ${METHODOLOGY_URL.en}` }, es: okEs })[0]).toMatch(/HTML/);
    expect(introProblems({ en: ok })).toContain('es.telegram: missing');
  });
});

describe('linkFacets', () => {
  it('counts UTF-8 bytes, so text before the link with accents still lands on the URL', () => {
    const text = `Cómo funciona: ${METHODOLOGY_URL.es}`;
    const [f] = linkFacets(text);
    const bytes = Buffer.from(text, 'utf8');
    expect(bytes.subarray(f.index.byteStart, f.index.byteEnd).toString('utf8')).toBe(METHODOLOGY_URL.es);
    expect(f.features[0]).toEqual({ $type: 'app.bsky.richtext.facet#link', uri: METHODOLOGY_URL.es });
  });
});

describe('sameText', () => {
  it('ignores surrounding and repeated whitespace only', () => {
    expect(sameText(' a\n\nb ', 'a b')).toBe(true);
    expect(sameText('a b.', 'a b')).toBe(false);
    expect(sameText(undefined, 'a')).toBe(false);
  });
});

type Reply = { status: number; body: unknown };
function fakeTelegram(replies: Record<string, Reply[]>) {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const method = String(url).split('/').pop()!;
    calls.push({ method, body: JSON.parse(String(init.body)) });
    const r = replies[method]?.shift() ?? { status: 200, body: { ok: true, result: {} } };
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

describe('pinTelegramIntro', () => {
  const text = `Watchboard intro. ${METHODOLOGY_URL.en}`;
  const base = { token: 'T', chatId: '-100public', text };

  it('does nothing when the pinned message already has the text', async () => {
    const f = fakeTelegram({ getChat: [{ status: 200, body: { ok: true, result: { pinned_message: { message_id: 3, text: `${text}\n` } } } }] });
    expect(await pinTelegramIntro({ ...base, dryRun: false, fetchFn: f.fetchFn })).toEqual({ status: 'unchanged' });
    expect(f.calls.map((c) => c.method)).toEqual(['getChat']);
  });

  it('a dry run only reads', async () => {
    const f = fakeTelegram({ getChat: [{ status: 200, body: { ok: true, result: {} } }] });
    expect(await pinTelegramIntro({ ...base, dryRun: true, fetchFn: f.fetchFn })).toEqual({ status: 'would-post' });
    expect(f.calls.map((c) => c.method)).toEqual(['getChat']);
  });

  it('posts plain text and pins it silently when the pinned text differs', async () => {
    const f = fakeTelegram({
      getChat: [{ status: 200, body: { ok: true, result: { pinned_message: { message_id: 3, text: 'older intro' } } } }],
      sendMessage: [{ status: 200, body: { ok: true, result: { message_id: 10 } } }],
      pinChatMessage: [{ status: 200, body: { ok: true, result: true } }],
    });
    expect(await pinTelegramIntro({ ...base, dryRun: false, fetchFn: f.fetchFn })).toEqual({ status: 'pinned', id: '10' });
    expect(f.calls.map((c) => c.method)).toEqual(['getChat', 'sendMessage', 'pinChatMessage']);
    expect(f.calls[1].body).toMatchObject({ chat_id: '-100public', text });
    expect(f.calls[1].body.parse_mode).toBeUndefined();
    expect(f.calls[2].body).toEqual({ chat_id: '-100public', message_id: 10, disable_notification: true });
  });

  it('reports a post it could not pin, so nobody posts it twice', async () => {
    const f = fakeTelegram({
      getChat: [{ status: 200, body: { ok: true, result: {} } }],
      sendMessage: [{ status: 200, body: { ok: true, result: { message_id: 11 } } }],
      pinChatMessage: [{ status: 400, body: { ok: false, description: 'Bad Request: not enough rights' } }],
    });
    const r = await pinTelegramIntro({ ...base, dryRun: false, fetchFn: f.fetchFn });
    expect(r).toMatchObject({ status: 'failed', posted: '11' });
  });
});

function fakeBsky(records: Record<string, { cid: string; value: Record<string, unknown> }>) {
  const did = 'did:plc:me';
  const writes: Array<{ op: string; input: Record<string, unknown> }> = [];
  const key = (i: { collection: string; rkey: string }) => `${i.collection}/${i.rkey}`;
  const client: IntroBskyClient = {
    did,
    getRecordValue: async (i) => {
      const r = records[key(i)];
      if (!r) throw new Error('RecordNotFound');
      return { uri: `at://${did}/${key(i)}`, cid: r.cid, value: r.value };
    },
    getRecord: async (i) => {
      const r = records[key(i)];
      if (!r) throw new Error('RecordNotFound');
      return { uri: `at://${did}/${key(i)}`, cid: r.cid };
    },
    createRecord: async (i) => {
      writes.push({ op: 'create', input: i as never });
      records[key(i)] = { cid: 'cidNew', value: i.record };
      return { uri: `at://${did}/${key(i)}`, cid: 'cidNew' };
    },
    putRecord: async (i) => {
      writes.push({ op: 'put', input: i as never });
      records[key(i)] = { cid: 'cidProfile2', value: i.record };
      return { uri: `at://${did}/${key(i)}`, cid: 'cidProfile2' };
    },
  };
  return { client, writes, records };
}

describe('pinBlueskyIntro', () => {
  const text = `Watchboard intro. ${METHODOLOGY_URL.en}`;
  const profile = (pinned?: string) => ({
    cid: 'cidProfile', value: {
      $type: 'app.bsky.actor.profile', displayName: 'Watchboard', description: 'Bio', avatar: { ref: 'blob' },
      ...(pinned ? { pinnedPost: { uri: pinned, cid: 'cidOld' } } : {}),
    },
  });

  it('does nothing when the pinned post already has the text', async () => {
    const b = fakeBsky({
      'app.bsky.actor.profile/self': profile('at://did:plc:me/app.bsky.feed.post/old'),
      'app.bsky.feed.post/old': { cid: 'cidOld', value: { text } },
    });
    expect(await pinBlueskyIntro({ client: b.client, text, lang: 'en', dryRun: false })).toEqual({ status: 'unchanged' });
    expect(b.writes).toEqual([]);
  });

  it('a dry run writes nothing', async () => {
    const b = fakeBsky({ 'app.bsky.actor.profile/self': profile() });
    expect(await pinBlueskyIntro({ client: b.client, text, lang: 'en', dryRun: true })).toEqual({ status: 'would-post' });
    expect(b.writes).toEqual([]);
  });

  it('posts with a link facet and the language, then pins it keeping every other profile field', async () => {
    const b = fakeBsky({
      'app.bsky.actor.profile/self': profile('at://did:plc:me/app.bsky.feed.post/old'),
      'app.bsky.feed.post/old': { cid: 'cidOld', value: { text: 'older intro' } },
    });
    const r = await pinBlueskyIntro({ client: b.client, text, lang: 'es', dryRun: false, now: () => new Date('2026-12-15T12:00:00Z') });
    expect(r.status).toBe('pinned');
    expect(b.writes.map((w) => w.op)).toEqual(['create', 'put']);
    const post = b.writes[0].input.record as Record<string, unknown>;
    expect(post).toMatchObject({ $type: 'app.bsky.feed.post', text, langs: ['es'], createdAt: '2026-12-15T12:00:00.000Z' });
    expect((post.facets as unknown[]).length).toBe(1);
    const put = b.writes[1].input as { record: Record<string, unknown>; swapRecord?: string; rkey: string; collection: string };
    expect(put).toMatchObject({ collection: 'app.bsky.actor.profile', rkey: 'self', swapRecord: 'cidProfile' });
    expect(put.record).toEqual({
      $type: 'app.bsky.actor.profile', displayName: 'Watchboard', description: 'Bio', avatar: { ref: 'blob' },
      pinnedPost: { uri: (r as { id: string }).id, cid: 'cidNew' },
    });

    // Run again: the new pinned post has the text, nothing more is written.
    expect(await pinBlueskyIntro({ client: b.client, text, lang: 'es', dryRun: false })).toEqual({ status: 'unchanged' });
    expect(b.writes).toHaveLength(2);
  });

  it('a pinned post that was deleted, or none, gets a new pinned intro', async () => {
    const b = fakeBsky({ 'app.bsky.actor.profile/self': profile('at://did:plc:me/app.bsky.feed.post/gone') });
    expect((await pinBlueskyIntro({ client: b.client, text, lang: 'en', dryRun: false })).status).toBe('pinned');
  });

  it('parseAtUri', () => {
    expect(parseAtUri('at://did:plc:x/app.bsky.feed.post/abc')).toEqual({ repo: 'did:plc:x', collection: 'app.bsky.feed.post', rkey: 'abc' });
    expect(parseAtUri('https://bsky.app')).toBeNull();
  });
});

describe('introTargets: public channels only', () => {
  const env = {
    TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_ALERT_CHAT_ID: '-100ops',
    BLUESKY_HANDLE: 'watchboard.bsky.social', BLUESKY_PASSWORD: 'pw',
  };

  it('English channels; Spanish ones skipped until their secrets exist', () => {
    const t = introTargets(env);
    expect(t.map((x) => [x.platform, x.lang, x.dest, x.skip ?? null, x.refuse ?? null])).toEqual([
      ['telegram', 'en', '-100public', null, null],
      ['bluesky', 'en', 'watchboard.bsky.social', null, null],
      ['telegram', 'es', null, 'TELEGRAM_CHANNEL_ID_ES not set', null],
      ['bluesky', 'es', null, 'BLUESKY_HANDLE_ES/BLUESKY_PASSWORD_ES not set', null],
    ]);
  });

  it('never the private ops chat, and never Spanish to an English destination', () => {
    const t = introTargets({
      ...env, TELEGRAM_CHANNEL_ID: '-100ops', TELEGRAM_CHANNEL_ID_ES: '-100ops',
      BLUESKY_HANDLE_ES: '@Watchboard.bsky.social', BLUESKY_PASSWORD_ES: 'pw2',
    });
    expect(t[0].refuse).toMatch(/TELEGRAM_ALERT_CHAT_ID/);
    expect(t[2].refuse).toMatch(/TELEGRAM_ALERT_CHAT_ID/);
    expect(t[3].refuse).toMatch(/English account/);
    const u = introTargets({ ...env, TELEGRAM_CHANNEL_ID_ES: '-100public' });
    expect(u[2].refuse).toMatch(/English channel/);
  });

  it('without the bot token Telegram is skipped, not attempted', () => {
    expect(introTargets({ ...env, TELEGRAM_BOT_TOKEN: '' })[0].skip).toBe('TELEGRAM_BOT_TOKEN not set');
  });
});
