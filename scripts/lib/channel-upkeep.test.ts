import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { deleteBlueskyPost, deleteTelegramPost, parsePostList, parsePostUrl, setTelegramDescription, TELEGRAM_DESCRIPTION_MAX, type DeleteClient } from './channel-upkeep';
import { channelsFor, TELEGRAM_DESCRIPTION_EN } from '../../src/lib/channels';

const reply = (result: unknown, ok = true, description?: string) => new Response(JSON.stringify({ ok, result, description }), { status: ok ? 200 : 400 });
const tg = parsePostUrl('https://t.me/watchboard_es/85') as never;
const bs = parsePostUrl('https://bsky.app/profile/watchboard-es.bsky.social/post/3n555qne7h2x3') as never;

describe('deleting our own posts', () => {
  it('reads the URLs and names the ones that are not posts', () => {
    const { refs, bad } = parsePostList('https://t.me/watchboard_es/85, https://bsky.app/profile/a.b/post/3abc\nhttps://t.me/watchboard_es https://example.org/85 https://t.me/watchboard_es/85');
    expect(refs.map((r) => r.platform)).toEqual(['telegram', 'bluesky']);
    expect(bad).toEqual(['https://t.me/watchboard_es', 'https://example.org/85']);
  });

  it('Telegram: a dry run asks whose chat it is and deletes nothing', async () => {
    const f = vi.fn(async (_url: string, _init?: unknown) => reply({ username: 'watchboard_es' }));
    expect((await deleteTelegramPost(tg, { token: 't', chatIds: ['-1'], dryRun: true, fetchFn: f as never })).status).toBe('would-delete');
    expect(f.mock.calls.map((c) => String(c[0]).split('/').pop())).toEqual(['getChat']);
  });

  it('Telegram: a channel that is not ours is refused, ours is deleted by the id of the secret', async () => {
    const calls: [string, unknown][] = [];
    const f = async (url: string, init: { body: string }) => {
      const m = url.split('/').pop()!;
      const body = JSON.parse(init.body);
      calls.push([m, body]);
      return m === 'getChat' ? reply({ username: body.chat_id === '-2' ? 'Watchboard_es' : 'watchboard_dev' }) : reply(true);
    };
    expect((await deleteTelegramPost(tg, { token: 't', chatIds: ['-1'], dryRun: false, fetchFn: f as never })).status).toBe('refused');
    expect((await deleteTelegramPost(tg, { token: 't', chatIds: ['-1', '-2'], dryRun: false, fetchFn: f as never })).status).toBe('deleted');
    expect(calls.at(-1)).toEqual(['deleteMessage', { chat_id: '-2', message_id: 85 }]);
  });

  it('Telegram: a message too old to delete is edited to say it was withdrawn', async () => {
    const calls: [string, { text?: string }][] = [];
    const f = async (url: string, init: { body: string }) => {
      const m = url.split('/').pop()!;
      calls.push([m, JSON.parse(init.body)]);
      return m === 'getChat' ? reply({ username: 'watchboard_es' }) : m === 'deleteMessage' ? reply(null, false, "Bad Request: message can't be deleted") : reply(true);
    };
    expect((await deleteTelegramPost(tg, { token: 't', chatIds: ['-2'], dryRun: false, fetchFn: f as never })).status).toBe('corrected');
    expect(calls.at(-1)![0]).toBe('editMessageText');
    expect(calls.at(-1)![1].text).toMatch(/^Retirada:.*\/es\/corrections\/$/);
  });

  it('Bluesky: only the account of the session, and it looks again', async () => {
    let there = true;
    const client: DeleteClient = {
      did: 'did:plc:x', handle: 'watchboard-es.bsky.social',
      read: async () => { if (!there) throw new Error('RecordNotFound'); return 'Muere…'; },
      remove: async () => { there = false; },
    };
    expect((await deleteBlueskyPost(bs, { ...client, handle: 'other.org' }, false)).status).toBe('refused');
    expect((await deleteBlueskyPost(bs, client, true)).status).toBe('would-delete');
    expect(there).toBe(true);
    expect((await deleteBlueskyPost(bs, client, false)).status).toBe('deleted');
    expect((await deleteBlueskyPost(bs, client, false)).status).toBe('already-gone');
    expect((await deleteBlueskyPost(bs, { ...client, read: async () => 'x' }, false)).status).toBe('failed');
  });

  it('the workflow is manual, with a dry run by default, and the URLs travel through env', () => {
    const wf = readFileSync('.github/workflows/delete-posts.yml', 'utf8');
    const on = wf.split(/\njobs:/)[0];
    expect(on).not.toMatch(/^\s+(schedule|push|pull_request|workflow_run):/m);
    expect(on).toMatch(/dry_run:\n(\s+[^\n]+\n)*?\s+default: true\n/);
    expect(wf.split('run: |')[1]).not.toContain('${{');
  });
});

describe('the channels of each language', () => {
  it('Spanish pages point at the Spanish ones, the others at the English ones', () => {
    expect(channelsFor('es').telegram).toBe('https://t.me/watchboard_es');
    expect(channelsFor('fr')).toEqual(channelsFor('en'));
  });

  it('the description fits, counts no topics, and is set only when it differs', async () => {
    expect(TELEGRAM_DESCRIPTION_EN.length).toBeLessThanOrEqual(TELEGRAM_DESCRIPTION_MAX);
    expect(TELEGRAM_DESCRIPTION_EN).not.toMatch(/\d/);
    let current = 'for 51 world events';
    const f = async (url: string, init: { body: string }) => {
      if (url.endsWith('setChatDescription')) current = JSON.parse(init.body).description;
      return reply({ description: current });
    };
    const set = (dryRun: boolean) => setTelegramDescription({ token: 't', chatId: '-1', text: TELEGRAM_DESCRIPTION_EN, dryRun, fetchFn: f as never });
    expect((await set(true)).status).toBe('would-set');
    expect(current).toMatch(/51/);
    expect((await set(false)).status).toBe('set');
    expect((await set(false)).status).toBe('unchanged');
  });
});
