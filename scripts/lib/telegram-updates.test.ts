import { disclosureLine } from '../../src/lib/ai-disclosure';
import { describe, it, expect } from 'vitest';
import {
  hourlyUpdatesFor, selectUpdates, visibleLength, formatUpdateMessage, sendUpdate, runChannelUpdates, updateKey,
  CAPTION_LIMIT, MAX_PER_RUN, type TrackerLike, type SentLog, type HourlyUpdate,
} from './telegram-updates';

const NOW = new Date('2026-12-08T18:30:00Z');

const breaking = (generatedAt: string, summary = 'Something happened', pipeline = 'hourly-scan') => ({
  date: generatedAt.slice(0, 10), title: `Breaking: ${summary.slice(0, 80)}`, summary,
  sectionsUpdated: ['events', 'meta'], source: 'breaking',
  provenance: { method: 'llm', model: 'claude', generatedAt, pipeline },
});

const tracker = (slug: string, digests: unknown[], extra: Partial<TrackerLike> = {}): TrackerLike => ({
  slug, name: slug.toUpperCase(), domain: 'conflict', status: 'active',
  digests: digests as TrackerLike['digests'],
  kpis: [{ label: 'Killed', value: '1,200 (per ministry)', delta: '+40 (Saravan clash)' }, { label: 'Displaced', value: '3M', delta: '+50,000 since Jan 2026' }],
  ...extra,
});

describe('hourlyUpdatesFor', () => {
  it('takes breaking digests written by the hourly pipelines inside the window', () => {
    const t = tracker('iran-conflict', [
      breaking('2026-12-08T17:56:39.288Z', 'Iran nuclear chief says no permission for talks'),
      breaking('2026-12-08T09:00:00.000Z', 'local run', 'local-hourly'),
      breaking('2026-12-08T03:00:00.000Z', 'too old'),                       // > 12 h
      { ...breaking('2026-12-08T17:00:00.000Z'), source: 'daily' },          // nightly digest
      breaking('2026-12-08T17:00:00.000Z', 'heuristic', 'ensure-digests'),    // not hourly
      { date: '2026-12-08', title: 'Breaking: legacy', summary: 'no provenance', source: 'breaking' },
    ]);
    const u = hourlyUpdatesFor(t, NOW);
    expect(u.map((x) => x.summary)).toEqual(['Iran nuclear chief says no permission for talks', 'local run']);
    expect(u[0].key).toBe(updateKey('iran-conflict', '2026-12-08T17:56:39.288Z'));
  });

  it('never announces a draft tracker', () => {
    expect(hourlyUpdatesFor(tracker('x', [breaking('2026-12-08T18:00:00Z')], { status: 'draft' }), NOW)).toEqual([]);
  });

  it('falls back to the title without its "Breaking:" prefix', () => {
    const t = tracker('x', [{ ...breaking('2026-12-08T18:00:00Z'), summary: '' }]);
    expect(hourlyUpdatesFor(t, NOW)[0].summary).toBe('Something happened');
  });
});

describe('selectUpdates', () => {
  const u = (slug: string, at: string): HourlyUpdate => ({ key: updateKey(slug, at), tracker: slug, generatedAt: at, summary: 's' });
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => u(s, `2026-12-08T17:5${i}:00Z`));

  it('skips what the sent log already has, and caps one run', () => {
    const log: SentLog = { entries: [{ key: six[5].key, status: 'sent', sentAt: '2026-12-08T18:00:00Z' }] };
    const r = selectUpdates(six, log, NOW);
    expect(r.alreadySent).toBe(1);
    expect(r.toSend.map((x) => x.tracker)).toEqual(['e', 'd', 'c']);
    expect(r.toSend).toHaveLength(MAX_PER_RUN);
    expect(r.capped.map((x) => x.tracker)).toEqual(['b', 'a']);
  });

  it('counts sent and unknown posts of today against the daily cap, not rejected or capped ones', () => {
    const entries = [
      ...Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, status: 'sent' as const, sentAt: '2026-12-08T01:00:00Z' })),
      { key: 'u', status: 'unknown' as const, sentAt: '2026-12-08T02:00:00Z' },
      { key: 'r', status: 'rejected' as const, sentAt: '2026-12-08T02:00:00Z' },
      { key: 'c', status: 'capped' as const, sentAt: '2026-12-08T02:00:00Z' },
      { key: 'y', status: 'sent' as const, sentAt: '2026-12-07T23:00:00Z' },
    ];
    const r = selectUpdates(six, { entries }, NOW);
    expect(r.toSend).toHaveLength(1);
    expect(r.capped).toHaveLength(5);
  });
});

describe('formatUpdateMessage', () => {
  const up: HourlyUpdate = { key: 'k', tracker: 'iran-conflict', generatedAt: '2026-12-08T17:56:39Z', summary: 'Strikes on <Isfahan> & Natanz' };

  it('escapes HTML, links the tracker with Telegram attribution and labels the summary as AI-written', () => {
    const m = formatUpdateMessage(up, tracker('iran-conflict', []));
    expect(m).toContain('<b>IRAN-CONFLICT</b> · tracker update');
    expect(m).toContain('Strikes on &lt;Isfahan&gt; &amp; Natanz');
    expect(m).toContain('📊 Killed: 1,200 (+40) · Displaced: 3M');
    expect(m).toContain('href="https://watchboard.dev/iran-conflict/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update"');
    expect(m).toContain('AI-generated summary');
    expect(m).toContain('#Watchboard #conflict');
    // E6-01: the one label line, with the methodology link.
    expect(m).toContain(disclosureLine({ format: 'html' }));
    expect(m).toContain('<a href="https://watchboard.dev/methodology/">Methodology</a>');
    // Not the light scan's unverified alert format, and no internals.
    expect(m).not.toMatch(/BREAKING|score/i);
  });

  it('always fits a photo caption', () => {
    const long = '&'.repeat(5000);
    const m = formatUpdateMessage({ ...up, summary: long }, {
      slug: 'a', name: long, domain: long,
      kpis: [{ label: long, value: long, delta: long }, { label: long, value: long }, { label: long, value: long }],
    });
    expect(visibleLength(m)).toBeLessThanOrEqual(CAPTION_LIMIT);
    expect(visibleLength(m)).toBeGreaterThan(500);
  });
});

function fakeFetch(replies: Array<{ status: number; body: unknown } | Error>) {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(url).split('/').pop()!, body: JSON.parse(String(init.body)) });
    const r = replies.shift() ?? { status: 200, body: { ok: true, result: { message_id: 1 } } };
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const ok = (id: number) => ({ status: 200, body: { ok: true, result: { message_id: id } } });

describe('sendUpdate', () => {
  const base = { token: 'T', chatId: '-100public', text: '<b>hi</b>', photoUrl: 'https://watchboard.dev/og/a.png' };

  it('sends the card as a photo with the text as an HTML caption', async () => {
    const f = fakeFetch([ok(7)]);
    expect(await sendUpdate({ ...base, fetchFn: f.fetchFn })).toMatchObject({ status: 'sent', messageId: 7, viaPhoto: true });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ method: 'sendPhoto', body: { chat_id: '-100public', caption: '<b>hi</b>', parse_mode: 'HTML' } });
  });

  it('falls back to text only when the photo is rejected (nothing went public)', async () => {
    const f = fakeFetch([{ status: 400, body: { ok: false } }, ok(8)]);
    expect(await sendUpdate({ ...base, fetchFn: f.fetchFn })).toMatchObject({ status: 'sent', messageId: 8 });
    expect(f.calls.map((c) => c.method)).toEqual(['sendPhoto', 'sendMessage']);
  });

  it('never retries as text after an unknown photo outcome (it may be public)', async () => {
    for (const reply of [{ status: 502, body: null }, new Error('ETIMEDOUT')]) {
      const f = fakeFetch([reply]);
      expect((await sendUpdate({ ...base, fetchFn: f.fetchFn })).status).toBe('unknown');
      expect(f.calls).toHaveLength(1);
    }
  });
});

describe('runChannelUpdates', () => {
  const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_ALERT_CHAT_ID: '-100ops' };
  const harness = (trackers: TrackerLike[], replies: Parameters<typeof fakeFetch>[0], initial: SentLog = { entries: [] }) => {
    let log = initial;
    const saves: SentLog[] = [];
    const alerts: string[] = [];
    const lines: string[] = [];
    const f = fakeFetch(replies);
    const run = (e: Record<string, string | undefined> = env) => runChannelUpdates({
      env: e, loadTrackers: () => trackers, loadSentLog: () => log,
      saveSentLog: (l) => { log = l; saves.push(l); }, alert: (m) => alerts.push(m),
      fetchFn: f.fetchFn, now: () => NOW, log: (m) => lines.push(m), sleep: async () => {},
    });
    return { run, f, alerts, lines, saves, get log() { return log; } };
  };

  it('posts each new hourly update once and a re-run posts nothing', async () => {
    const h = harness([
      tracker('iran-conflict', [breaking('2026-12-08T17:56:39Z', 'A')]),
      tracker('ukraine-war', [breaking('2026-12-08T17:56:36Z', 'B')]),
    ], [ok(11), ok(12)]);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
    expect(h.f.calls.every((c) => c.body.chat_id === '-100public')).toBe(true);
    expect(h.log.entries.map((e) => [e.key, e.status, e.telegramMessageId])).toEqual([
      ['hourly::iran-conflict::2026-12-08T17:56:39Z', 'sent', 11],
      ['hourly::ukraine-war::2026-12-08T17:56:36Z', 'sent', 12],
    ]);
    // Saved after each send, not once at the end.
    expect(h.saves).toHaveLength(2);
    expect(h.alerts).toEqual([]);

    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
  });

  it('a rejected post is recorded, alerted privately, fails the run and is not retried', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], [{ status: 400, body: {} }, { status: 400, body: {} }]);
    expect(await h.run()).toBe(1);
    expect(h.log.entries[0]).toMatchObject({ status: 'rejected', reason: 'HTTP 400' });
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0]).toMatch(/rejected.*\ba\b/);
    expect(h.lines.some((l) => l.startsWith('::error::'))).toBe(true);
    const calls = h.f.calls.length;
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(calls);
  });

  it('an unknown outcome is recorded as uncertain, alerted, and never retried', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], [new Error('ETIMEDOUT')]);
    expect(await h.run()).toBe(1);
    expect(h.log.entries[0]).toMatchObject({ status: 'unknown' });
    expect(h.alerts[0]).toMatch(/outcome unknown/);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(1);
  });

  it('records updates over the cap so they are never posted hours late', async () => {
    const trackers = ['a', 'b', 'c', 'd', 'e'].map((s, i) => tracker(s, [breaking(`2026-12-08T17:5${i}:00Z`)]));
    const h = harness(trackers, []);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(MAX_PER_RUN);
    expect(h.log.entries.filter((e) => e.status === 'capped').map((e) => e.key.split('::')[1]).sort()).toEqual(['a', 'b']);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(MAX_PER_RUN);
  });

  it('without secrets it warns and posts nothing', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], []);
    expect(await h.run({})).toBe(0);
    expect(h.f.calls).toHaveLength(0);
    expect(h.lines[0]).toMatch(/^::warning::.*not set/);
  });

  it('refuses to run when the ops chat and the public channel are the same chat', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], []);
    expect(await h.run({ ...env, TELEGRAM_ALERT_CHAT_ID: '-100public' })).toBe(1);
    expect(h.f.calls).toHaveLength(0);
  });
});
