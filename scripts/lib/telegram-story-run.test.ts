/** One message per story, through the whole run: what is sent, what is edited and what the log keeps. */
import { describe, expect, it } from 'vitest';
import { buildPushNotices } from './push-notices';
import { runChannelUpdates, type EventLike, type SentLog, type TrackerLike } from './telegram-updates';

const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_CHANNEL_ID_ES: '-100publico', TELEGRAM_ALERT_CHAT_ID: '-100ops' };
type Reply = { status: number; body: unknown } | Error;
const ok = (id: number): Reply => ({ status: 200, body: { ok: true, result: { message_id: id } } });
const refused: Reply = { status: 400, body: { ok: false, description: "Bad Request: message can't be edited" } };

const digest = (generatedAt: string, summary: string, eventIds: string[], summaryEs?: string) => ({
  date: generatedAt.slice(0, 10), title: `Breaking: ${summary}`, summary, ...(summaryEs ? { summaryEs } : {}), eventIds, sectionsUpdated: ['events', 'meta'], source: 'breaking',
  provenance: { method: 'llm', model: 'm', generatedAt, pipeline: 'hourly-scan' },
});
const event = (id: string, title: string, url: string): EventLike => ({ id, year: 'Dec 8, 2026', partitionDate: '2026-12-08', title, sources: [{ name: 'AP', tier: 2, url }] });
const topic = (slug: string, digests: unknown[], events: EventLike[]): TrackerLike => ({
  slug, name: slug, domain: 'disaster', status: 'active', digests: digests as TrackerLike['digests'], kpis: [], events,
});
// Enough other headlines for the words of the story to weigh something.
const others = topic('others', [], ['Oil tankers hit mines in Hormuz', 'Pope delivers message in Rome', 'Starship lands in Texas', 'Truce holds in Sudan'].map((t, i) => event(`o${i}`, t, `https://apnews.com/o${i}`)));

const T1 = '2026-12-08T17:00:00Z';
const T2 = '2026-12-08T19:00:00Z';
const BUS = 'Landslide buries bus on Andean highway in Peru, killing at least 60';
const first = () => topic('peru', [digest(T1, BUS, ['bus'])], [event('bus', BUS, 'https://apnews.com/bus')]);
const later = (summary: string, title = BUS) => topic('peru', [digest(T2, summary, ['bus']), digest(T1, BUS, ['bus'])], [event('bus', title, 'https://apnews.com/bus')]);

function channel(replies: Reply[], lang: 'en' | 'es' = 'en') {
  let log: SentLog = { entries: [] };
  let trackers: TrackerLike[] = [];
  let clock = new Date(T1);
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const lines: string[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(url).split('/').pop()!, body: JSON.parse(String(init.body)) });
    const r = replies.shift();
    if (!r) throw new Error('unexpected call to Telegram');
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  const run = (now: string, t: TrackerLike[]) => {
    clock = new Date(now); trackers = [...t, others];
    return runChannelUpdates({
      env, lang, loadTrackers: () => trackers, loadSentLog: () => log, saveSentLog: (l) => { log = l; }, alert: () => {},
      fetchFn, now: () => clock, log: (m) => lines.push(m), sleep: async () => {}, isLive: async () => true,
    });
  };
  return { run, calls, lines, get log() { return log; } };
}
const SEARCH = 'Rescuers with dogs searched for nine missing passengers, the interior ministry said.';

describe('one message per story', () => {
  it('news of a story is written into its message; saying it again does nothing', async () => {
    const c = channel([ok(10), ok(10)]);
    expect(await c.run('2026-12-08T17:05:00Z', [first()])).toBe(0);
    expect(await c.run('2026-12-08T19:05:00Z', [later(SEARCH)])).toBe(0);
    expect(c.calls.map((x) => x.method)).toEqual(['sendPhoto', 'editMessageCaption']);
    expect(c.calls[1].body.message_id).toBe(10);
    expect(String(c.calls[1].body.caption)).toMatch(/· updated\n\n🔄 <b>Dec 8, 19:05 UTC<\/b>: Rescuers with dogs/);
    expect(String(c.calls[1].body.caption)).toContain('killing at least 60');
    expect(c.log.entries.map((e) => [e.status, e.telegramMessageId])).toEqual([['sent', 10], ['merged', 10]]);
    expect(c.log.entries[0].editedAt).toBe('2026-12-08T19:05:00.000Z');
    // Next run: settled.
    expect(await c.run('2026-12-08T19:20:00Z', [later(SEARCH)])).toBe(0);
    expect(c.calls).toHaveLength(2);
    // And the browser alerts tell it once.
    expect(buildPushNotices(c.log, new Date('2026-12-08T19:30:00Z')).notices).toHaveLength(1);
  });

  it('a toll that doubles is a new message that answers the first', async () => {
    const c = channel([ok(10), ok(11)]);
    await c.run('2026-12-08T17:05:00Z', [first()]);
    const title = BUS.replace('60', '140');
    expect(await c.run('2026-12-08T19:05:00Z', [later(title, title)])).toBe(0);
    expect(c.calls.map((x) => x.method)).toEqual(['sendPhoto', 'sendPhoto']);
    expect(c.calls[1].body.reply_parameters).toEqual({ message_id: 10, allow_sending_without_reply: true });
    expect(c.log.entries[1]).toMatchObject({ status: 'sent', replyTo: 10, post: { deaths: 140 } });
    expect(c.lines.some((l) => /reply to message 10 by toll from 60 to 140/.test(l))).toBe(true);
  });

  it('when Telegram refuses the edit, that message is closed and the news is judged like any other', async () => {
    const c = channel([ok(10), refused, ok(11)]);
    await c.run('2026-12-08T17:05:00Z', [first()]);
    const title = BUS.replace('60', '75');
    expect(await c.run('2026-12-08T19:05:00Z', [later(title, title)])).toBe(0);
    expect(c.log.entries[0].post!.closed).toBe('edit refused');
    expect(c.calls.filter((x) => x.method.startsWith('edit'))).toHaveLength(1);
    expect(c.lines.some((l) => l.startsWith('::warning::') && /refused to edit message 10/.test(l))).toBe(true);
    // It never tries that message again.
    await c.run('2026-12-08T19:20:00Z', [later(title, title)]);
    expect(c.calls.filter((x) => x.method.startsWith('edit'))).toHaveLength(1);
  });

  it.each<[string, Reply]>([['no answer', new Error('ETIMEDOUT')], ['a server error', { status: 502, body: null }], ['too many requests', { status: 429, body: { ok: false } }]])(
    '%s to an edit: it is tried again next run and nothing is posted meanwhile', async (_, reply) => {
      const c = channel([ok(10), reply, ok(10)]);
      await c.run('2026-12-08T17:05:00Z', [first()]);
      expect(await c.run('2026-12-08T19:05:00Z', [later(SEARCH)])).toBe(0);
      expect(c.log.entries).toHaveLength(1);
      expect(c.log.entries[0].post!.updates).toEqual([]);
      await c.run('2026-12-08T19:20:00Z', [later(SEARCH)]);
      expect(c.calls.map((x) => x.method)).toEqual(['sendPhoto', 'editMessageCaption', 'editMessageCaption']);
      expect(c.log.entries.map((e) => e.status)).toEqual(['sent', 'merged']);
    });

  it('two topics with the same new story in one run: one message', async () => {
    const c = channel([ok(10)]);
    const twin = 'Bus buried by landslide on Andean highway in Peru, at least 60 killed';
    const latam = topic('latin-america', [digest('2026-12-08T17:01:00Z', twin, ['b2'])], [event('b2', twin, 'https://www.reuters.com/bus')]);
    expect(await c.run('2026-12-08T17:05:00Z', [first(), latam])).toBe(0);
    expect(await c.run('2026-12-08T17:20:00Z', [first(), latam])).toBe(0);
    expect(c.calls.filter((x) => x.method.startsWith('send'))).toHaveLength(1);
  });

  it('the Spanish channel edits its own message, in Spanish', async () => {
    const c = channel([ok(20), ok(20)], 'es');
    const t = (more: unknown[]) => topic('peru', [...more, digest(T1, BUS, ['bus'], 'Un alud sepulta un autobús en Perú: al menos 60 muertos')], [event('bus', BUS, 'https://apnews.com/bus')]);
    await c.run('2026-12-08T17:05:00Z', [t([])]);
    const toll = BUS.replace('60', '66');
    await c.run('2026-12-08T19:05:00Z', [t([digest(T2, toll, ['bus'], 'Suben a 66 los muertos por el alud en Perú')])]);
    expect(c.calls.map((x) => x.method)).toEqual(['sendPhoto', 'editMessageCaption']);
    expect(c.calls[1].body.chat_id).toBe('-100publico');
    expect(String(c.calls[1].body.caption)).toMatch(/· actualizado\n\n🔄 <b>8 dic, 19:05 UTC<\/b>: Suben a 66/);
  });
});
