import { describe, it, expect, vi } from 'vitest';
import { postVideoOnce, classifyTelegramResponse, runTelegramVideoPost, labelVideoCaption, VIDEO_CAPTION_LIMIT, type VideoRecordLike } from './telegram-video';
import { disclosureLine } from '../../src/lib/ai-disclosure';

function harness(initial: VideoRecordLike | null, response: { status: number; body: unknown } | Error) {
  let record = initial;
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(String(url));
    if (response instanceof Error) throw response;
    return new Response(JSON.stringify(response.body), { status: response.status });
  }) as unknown as typeof fetch;
  const run = () => postVideoOnce({
    recordPath: 'rec.json', date: '2026-09-24', videoPath: 'v.mp4', caption: 'cap', chatId: '-100public', token: 'T',
    fetchFn, readFile: () => Buffer.from('mp4'), now: () => new Date('2026-09-24T00:05:00Z'),
    loadRecord: () => record, saveRecord: (_p, r) => { record = r; },
  });
  return { run, calls, get record() { return record; } };
}

describe('classifyTelegramResponse', () => {
  it('2xx with ok:true and a message id is sent', () =>
    expect(classifyTelegramResponse(200, { ok: true, result: { message_id: 42 } })).toEqual({ status: 'sent', messageId: 42 }));
  it('4xx is rejected (Telegram did not publish)', () =>
    expect(classifyTelegramResponse(400, { ok: false })).toEqual({ status: 'rejected', httpStatus: 400 }));
  it('5xx is unknown (it may have published)', () => expect(classifyTelegramResponse(502, null).status).toBe('unknown'));
  it('2xx without ok:true or a message id is unknown', () => {
    expect(classifyTelegramResponse(200, { ok: true }).status).toBe('unknown');
    expect(classifyTelegramResponse(200, { ok: false, result: { message_id: 1 } }).status).toBe('unknown');
    expect(classifyTelegramResponse(200, null).status).toBe('unknown');
  });
});

describe('postVideoOnce', () => {
  it('sends once, records it, and skips on a re-run', async () => {
    const h = harness({ date: '2026-09-24', posted: { bluesky: { url: 'b', postedAt: 'x' } }, caption_en: 'keep' }, { status: 200, body: { ok: true, result: { message_id: 9 } } });
    expect(await h.run()).toBe('sent');
    expect(h.record!.posted.telegram).toEqual({ url: 'telegram:message/9', postedAt: '2026-09-24T00:05:00.000Z' });
    expect(h.record!.caption_en).toBe('keep');
    expect(h.record!.posted.bluesky).toEqual({ url: 'b', postedAt: 'x' });
    expect(await h.run()).toBe('skipped');
    expect(h.calls).toHaveLength(1);
  });
  it('a 4xx is rejected and not recorded', async () => {
    const h = harness(null, { status: 400, body: { ok: false, description: 'Bad Request' } });
    expect(await h.run()).toBe('rejected');
    expect(h.record?.posted.telegram).toBeUndefined();
  });
  it('a network error is recorded as uncertain so a re-run does not post again', async () => {
    const h = harness(null, new Error('ETIMEDOUT'));
    expect(await h.run()).toBe('unknown');
    expect(h.record!.posted.telegram).toMatchObject({ uncertain: true });
    expect(await h.run()).toBe('skipped');
    expect(h.calls).toHaveLength(1);
  });
  it('a 5xx is recorded as uncertain and never retried', async () => {
    const h = harness(null, { status: 502, body: null });
    expect(await h.run()).toBe('unknown');
    expect(h.record!.posted.telegram).toMatchObject({ uncertain: true });
    expect(await h.run()).toBe('skipped');
    expect(h.calls).toHaveLength(1);
  });
});

// The daily-video gate says "a re-run is safe" only on exit 1, so exit 1 must
// mean "rejected" and nothing else.
describe('runTelegramVideoPost exit codes', () => {
  const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public' };
  const args = ['v.mp4', '--record', 'rec.json'];
  const base = { fileExists: () => true, readText: () => 'cap', log: () => {}, today: () => '2026-09-24' };

  it('exits 2 (may be public) when saving the record throws after a confirmed send, and alerts privately', async () => {
    const fetchFn = (async () => new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 })) as unknown as typeof fetch;
    let sent = 0;
    const alerts: string[] = [];
    const post: typeof postVideoOnce = (d) => postVideoOnce({
      ...d, fetchFn: (async (...a: Parameters<typeof fetch>) => { sent++; return fetchFn(...a); }) as typeof fetch,
      readFile: () => Buffer.from('mp4'), loadRecord: () => null,
      saveRecord: () => { throw new Error('EROFS: read-only file system'); },
    });
    expect(await runTelegramVideoPost(args, env, { ...base, post, alert: m => alerts.push(m) })).toBe(2);
    expect(sent).toBe(1);
    expect(alerts).toHaveLength(1);
  });

  it('exits 2 on a corrupt record (JSON.parse throws) and on a usage error', async () => {
    const post: typeof postVideoOnce = () => { throw new SyntaxError('Unexpected token'); };
    expect(await runTelegramVideoPost(args, env, { ...base, post })).toBe(2);
    expect(await runTelegramVideoPost(['v.mp4'], env, { ...base, post })).toBe(2);
  });

  it('exits 1 only on rejected, 0 on sent / skipped / unknown', async () => {
    for (const [r, code] of [['rejected', 1], ['sent', 0], ['skipped', 0], ['unknown', 0]] as const) {
      expect(await runTelegramVideoPost(args, env, { ...base, post: async () => r })).toBe(code);
    }
  });
});

// E6-01: the daily video caption carries the AI label line.
describe('labelVideoCaption', () => {
  const workflowCaption = '🔴 <b>Watchboard Daily Brief</b> — 2026-12-08\n\n• <b>Iran</b>: Strikes resume\n\n🔗 watchboard.dev\n\n#IranConflict #Watchboard';

  it('puts the label with its methodology link before the hashtags', () => {
    const out = labelVideoCaption(workflowCaption);
    const paragraphs = out.split('\n\n');
    expect(paragraphs.at(-2)).toBe(disclosureLine({ format: 'html' }));
    expect(paragraphs.at(-1)).toBe('#IranConflict #Watchboard');
    expect(labelVideoCaption(out)).toBe(out);
  });

  it('drops the hashtags, never the label, when the caption would pass the limit', () => {
    const long = `Brief\n\n${'x'.repeat(VIDEO_CAPTION_LIMIT - 40)}\n\n#A #Watchboard`;
    const out = labelVideoCaption(long);
    expect(out).toContain('AI-generated summary from cited sources');
    expect(out).not.toContain('#Watchboard');
  });

  it('is what runTelegramVideoPost sends, for the caption file and for the fallback', async () => {
    const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public' };
    const sent: string[] = [];
    const post: typeof postVideoOnce = async (d) => { sent.push(d.caption); return 'sent'; };
    const deps = { log: () => {}, today: () => '2026-12-08', post };
    await runTelegramVideoPost(['v.mp4', '--record', 'r.json', '--caption-file', 'c.txt'], env, { ...deps, fileExists: () => true, readText: () => workflowCaption });
    await runTelegramVideoPost(['v.mp4', '--record', 'r.json'], env, { ...deps, fileExists: (p) => p === 'v.mp4' });
    expect(sent).toHaveLength(2);
    for (const c of sent) expect(c).toContain(disclosureLine({ format: 'html' }));
  });
});

// 2026-12-15: the separate Spanish channel.
describe('runTelegramVideoPost --channel es', () => {
  const deps = { log: () => {}, today: () => '2026-12-15', fileExists: () => true, readText: () => '🔴 <b>Resumen diario de Watchboard</b>\n\n#Watchboard' };
  const args = ['v-es.mp4', '--record', 'r.json', '--caption-file', 'c.txt', '--channel', 'es'];

  it('posts to TELEGRAM_CHANNEL_ID_ES, recorded as telegram-es, with the Spanish AI label', async () => {
    const calls: Array<{ chatId: string; recordKey?: string; caption: string }> = [];
    const post: typeof postVideoOnce = async (d) => { calls.push(d); return 'sent'; };
    const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100en', TELEGRAM_CHANNEL_ID_ES: '-100es' };
    expect(await runTelegramVideoPost(args, env, { ...deps, post })).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].chatId).toBe('-100es');
    expect(calls[0].recordKey).toBe('telegram-es');
    expect(calls[0].caption).toContain(disclosureLine({ format: 'html', locale: 'es' }));
    expect(calls[0].caption).not.toContain(disclosureLine({ format: 'html' }));
  });

  it('is a clean no-op with a warning without the secret: never the English channel', async () => {
    const lines: string[] = [];
    const post = vi.fn();
    expect(await runTelegramVideoPost(args, { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100en' }, { ...deps, post, log: (m) => lines.push(m) })).toBe(0);
    expect(post).not.toHaveBeenCalled();
    expect(lines[0]).toMatch(/^::warning::TELEGRAM_CHANNEL_ID_ES not set/);
  });

  it('refuses a Spanish channel equal to the English one', async () => {
    const post = vi.fn();
    expect(await runTelegramVideoPost(args, { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100en', TELEGRAM_CHANNEL_ID_ES: '-100en' }, { ...deps, post })).toBe(1);
    expect(post).not.toHaveBeenCalled();
  });

  it('the Spanish post has its own record key, so it is not skipped because the English one went out', async () => {
    const record: VideoRecordLike = { date: '2026-12-15', posted: { telegram: { url: 'telegram:message/1', postedAt: 'x' } } };
    const fetchFn = (async () => new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 })) as unknown as typeof fetch;
    const r = await postVideoOnce({
      recordPath: 'r.json', date: '2026-12-15', videoPath: 'v.mp4', caption: 'c', chatId: '-100es', token: 'T', recordKey: 'telegram-es',
      fetchFn, readFile: () => Buffer.from('mp4'), loadRecord: () => record, saveRecord: () => {},
    });
    expect(r).toBe('sent');
    expect(record.posted['telegram-es']).toMatchObject({ url: 'telegram:message/9' });
  });
});
