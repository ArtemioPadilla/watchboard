import { describe, it, expect } from 'vitest';
import {
  applyObservations,
  coerceHealthFile,
  emptyHealthFile,
  failedObservation,
  isSilent,
  mergeObservations,
  observeDates,
  planHealthAlert,
  silentSince,
  summarizeHealth,
  SILENT_DAYS,
  type SourceHealthFile,
  type SourceObservation,
} from './source-health';

const at = (iso: string) => new Date(iso);
const days = (n: number) => n * 24 * 3600_000;
const ok = (id: string, newest: string | null, extra: Partial<SourceObservation> = {}): SourceObservation =>
  ({ id, kind: 'rss', ok: true, items: 10, items24h: newest ? 3 : 0, newestItemAt: newest, ...extra });

describe('observeDates', () => {
  it('counts items, the last 24 h and the newest date; undated and far-future dates never count as fresh', () => {
    const now = at('2026-12-20T12:00:00Z');
    const r = observeDates(
      ['2026-12-20T11:00:00Z', '2026-12-19T13:00:00Z', '2026-12-10T00:00:00Z', null, 'garbage', '2026-12-21T12:00:00Z'],
      now,
    );
    expect(r).toEqual({ items: 6, items24h: 2, newestItemAt: '2026-12-20T11:00:00.000Z' });
  });

  it('returns a null newest date when nothing is dated', () => {
    expect(observeDates([null, undefined], at('2026-12-20T00:00:00Z'))).toEqual({ items: 2, items24h: 0, newestItemAt: null });
  });
});

describe('applyObservations', () => {
  const t0 = at('2026-12-20T00:00:00Z');

  it('creates a record, keeps the newest item ever seen and counts failures in a row', () => {
    let f = applyObservations(emptyHealthFile('heavy', t0), [ok('u', '2026-12-19T22:00:00Z')], t0);
    expect(f.sources.u).toMatchObject({ kind: 'rss', firstSeen: t0.toISOString(), lastSuccess: t0.toISOString(), lastItemAt: '2026-12-19T22:00:00.000Z'.replace('.000', ''), consecutiveFailures: 0 });

    const t1 = new Date(t0.getTime() + 3600_000);
    f = applyObservations(f, [failedObservation('u', 'rss', 'HTTP 404')], t1);
    f = applyObservations(f, [failedObservation('u', 'rss', 'HTTP 404')], new Date(t1.getTime() + 3600_000));
    expect(f.sources.u.consecutiveFailures).toBe(2);
    expect(f.sources.u.lastError).toBe('HTTP 404');
    expect(f.sources.u.lastSuccess).toBe(t0.toISOString());
    // The newest item is not forgotten by failures, nor moved back by an older one.
    f = applyObservations(f, [ok('u', '2026-12-01T00:00:00Z')], new Date(t1.getTime() + 7200_000));
    expect(f.sources.u.lastItemAt).toBe('2026-12-19T22:00:00Z');
    expect(f.sources.u.consecutiveFailures).toBe(0);
    expect(f.sources.u.lastError).toBeUndefined();
  });

  it('forgets a source no longer polled for 7 days and leaves the others alone', () => {
    let f = applyObservations(emptyHealthFile('light', t0), [ok('old', null), ok('kept', null)], t0);
    f = applyObservations(f, [ok('kept', null)], new Date(t0.getTime() + days(8)));
    expect(Object.keys(f.sources)).toEqual(['kept']);
  });

  it('merges several fetches of one URL in a run: one success is a success, the newest item wins', () => {
    const merged = mergeObservations([
      failedObservation('u', 'rss', 'timeout'),
      ok('u', '2026-12-19T00:00:00Z'),
      ok('u', '2026-12-19T05:00:00Z'),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ ok: true, newestItemAt: '2026-12-19T05:00:00Z' });
    expect(merged[0].error).toBeUndefined();
  });

  it('coerceHealthFile accepts a missing or foreign file and keeps alerted', () => {
    expect(coerceHealthFile(null, 'heavy', t0).sources).toEqual({});
    expect(coerceHealthFile({ version: 2 }, 'heavy', t0).sources).toEqual({});
    const f = coerceHealthFile({ version: 1, sources: { a: {} }, alerted: { 'light:a': 'x' } }, 'light', t0);
    expect(f.alerted).toEqual({ 'light:a': 'x' });
  });
});

describe('silence', () => {
  const now = at('2026-12-20T00:00:00Z');
  const rec = (over: object) => ({
    kind: 'rss' as const, firstSeen: '2026-12-01T00:00:00Z', lastAttempt: now.toISOString(), lastSuccess: now.toISOString(),
    lastItemAt: null, items24h: 0, consecutiveFailures: 0, ...over,
  });

  it('a feed that answers 200 with a 2020 item is silent (the old El País feed)', () => {
    const r = rec({ lastItemAt: '2020-07-14T00:00:00Z' });
    expect(silentSince(r)).toBe('2020-07-14T00:00:00Z');
    expect(isSilent(r, now)).toBe(true);
  });

  it('a feed polled for less than 3 days without an item is not yet silent; after 3 days it is', () => {
    expect(isSilent(rec({ firstSeen: '2026-12-18T00:00:01Z' }), now)).toBe(false);
    expect(isSilent(rec({ firstSeen: '2026-12-17T00:00:00Z' }), now)).toBe(true);
  });

  it('a failing feed whose last item is recent is not silent yet', () => {
    expect(isSilent(rec({ lastItemAt: '2026-12-19T00:00:00Z', consecutiveFailures: 9 }), now)).toBe(false);
  });
});

describe('planHealthAlert', () => {
  const now = at('2026-12-20T12:00:00Z');
  const file = (scan: 'light' | 'heavy', sources: SourceHealthFile['sources']): SourceHealthFile =>
    ({ version: 1, scan, updatedAt: now.toISOString(), sources });
  const silentRec = { kind: 'rss' as const, firstSeen: '2026-12-01T00:00:00Z', lastAttempt: now.toISOString(), lastSuccess: null, lastItemAt: null, items24h: 0, consecutiveFailures: 40, lastError: 'HTTP 404' };
  const liveRec = { ...silentRec, lastSuccess: now.toISOString(), lastItemAt: '2026-12-20T10:00:00Z', consecutiveFailures: 0, lastError: undefined };

  it('announces each silent source once, naming scan, kind, last item and the error', () => {
    const files = [file('heavy', { 'https://dead.example/feed': silentRec, 'https://ok.example/feed': liveRec }), file('light', {})];
    const first = planHealthAlert(files, {}, now);
    expect(first.newlySilent.map((s) => s.key)).toEqual(['heavy:https://dead.example/feed']);
    expect(first.text).toContain('[heavy rss] https://dead.example/feed');
    expect(first.text).toContain('HTTP 404');
    expect(first.text).toContain(`${SILENT_DAYS}+ days`);
    expect(Object.keys(first.alerted)).toEqual(['heavy:https://dead.example/feed']);

    // Next run: still silent, already announced -> nothing to send.
    const second = planHealthAlert(files, first.alerted, now);
    expect(second.text).toBeNull();
    expect(second.alerted).toEqual(first.alerted);
  });

  it('clears a source that delivers again, so its next outage is announced again', () => {
    const alerted = { 'heavy:https://dead.example/feed': '2026-12-15T00:00:00Z' };
    const recovered = planHealthAlert([file('heavy', { 'https://dead.example/feed': liveRec })], alerted, now);
    expect(recovered.alerted).toEqual({});
    expect(recovered.recovered).toEqual(['heavy:https://dead.example/feed']);
    expect(recovered.text).toBeNull();
  });

  it('drops alerted entries of sources that no longer exist, quietly', () => {
    const p = planHealthAlert([file('heavy', {})], { 'heavy:gone': '2026-12-01T00:00:00Z' }, now);
    expect(p.alerted).toEqual({});
    expect(p.recovered).toEqual([]);
  });

  it('counts silent per-tracker Google News searches without listing each one', () => {
    const gn = { ...silentRec, kind: 'gnews' as const, consecutiveFailures: 0, lastError: undefined, lastSuccess: now.toISOString() };
    const quiet = planHealthAlert([file('heavy', { 'https://news.google.com/rss/search?q=a': gn })], {}, now);
    expect(quiet.text).toBeNull();
    const mixed = planHealthAlert([file('heavy', { 'https://news.google.com/rss/search?q=a': gn, 'bsky:x.com': { ...silentRec, kind: 'bluesky' } })], {}, now);
    expect(mixed.newlySilent.map((s) => s.id)).toEqual(['bsky:x.com']);
    expect(mixed.text).toContain('1 per-tracker Google News search(es)');
  });

  it('keeps the message under Telegram\'s limit', () => {
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`https://dead${i}.example/${'x'.repeat(120)}`, silentRec]));
    const p = planHealthAlert([file('heavy', many)], {}, now);
    expect(p.text!.length).toBeLessThanOrEqual(3_500);
    expect(p.text).toMatch(/… and \d+ more/);
    expect(Object.keys(p.alerted)).toHaveLength(80);
  });
});

describe('summarizeHealth', () => {
  it('one line per kind', () => {
    const now = at('2026-12-20T00:00:00Z');
    const f = applyObservations(emptyHealthFile('light', now), [ok('a', '2026-12-19T23:00:00Z'), { ...failedObservation('bsky:x', 'bluesky', 'timeout') }], now);
    expect(summarizeHealth(f, now)).toEqual([
      'light bluesky: 1 source(s), 1 failing now, 0 silent 3+ days, 0 item(s) dated in the last 24 h',
      'light rss: 1 source(s), 0 failing now, 0 silent 3+ days, 3 item(s) dated in the last 24 h',
    ]);
  });
});
