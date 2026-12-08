import { describe, it, expect, vi } from 'vitest';
import { alertsUrls, fetchWithFallback, ALERTS_STATIC_PATH } from './alerts-source';
import { getLiveLayer } from './live-layers';
import { fetchLiveSource, peekLiveSource } from './live-source';

const LAYER = getLiveLayer('pending-candidates');
const WORKER = 'https://push.watchboard.dev/alerts';

describe('alertsUrls', () => {
  it('production reads the Worker first and the static copy second', () => {
    expect(alertsUrls(LAYER, 'https://watchboard.dev', '/')).toEqual({ primary: WORKER, fallback: '/_hourly/alerts.json' });
  });

  it('any other origin reads the static copy only (the Worker answers CORS for production alone)', () => {
    for (const origin of ['http://localhost:4321', 'https://my-selfhost.example', '']) {
      expect(alertsUrls(LAYER, origin, '/')).toEqual({ primary: '/_hourly/alerts.json', fallback: null });
    }
  });

  it('prefixes same-origin paths with the base path', () => {
    expect(alertsUrls(LAYER, 'https://watchboard.dev', '/wb').fallback).toBe('/wb/_hourly/alerts.json');
    expect(alertsUrls(LAYER, 'http://localhost', '/wb/').primary).toBe('/wb/_hourly/alerts.json');
  });

  it('a missing registry entry still finds the static file', () => {
    expect(alertsUrls(undefined, 'https://watchboard.dev')).toEqual({ primary: ALERTS_STATIC_PATH, fallback: null });
  });
});

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('fetchWithFallback', () => {
  it('returns the primary response when it is ok, without touching the fallback', async () => {
    const f = vi.fn(async () => ok({ from: 'worker' }));
    const res = await fetchWithFallback('/static', f as unknown as typeof fetch)(WORKER);
    expect(await res.json()).toEqual({ from: 'worker' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('falls back on a non-2xx (404 before the first write, 503 when stale)', async () => {
    for (const status of [404, 503, 500]) {
      const f = vi.fn(async (u: string) => (u === WORKER ? new Response('', { status }) : ok({ from: 'static' })));
      const res = await fetchWithFallback('/static', f as unknown as typeof fetch)(WORKER);
      expect(await res.json()).toEqual({ from: 'static' });
      expect(f.mock.calls.map((c) => c[0])).toEqual([WORKER, '/static']);
    }
  });

  it('falls back on a network error (CORS refusal, DNS, offline)', async () => {
    const f = vi.fn(async (u: string) => {
      if (u === WORKER) throw new TypeError('Failed to fetch');
      return ok({ from: 'static' });
    });
    const res = await fetchWithFallback('/static', f as unknown as typeof fetch)(WORKER);
    expect(await res.json()).toEqual({ from: 'static' });
  });

  it('does not retry an aborted request', async () => {
    const ac = new AbortController();
    ac.abort();
    const f = vi.fn(async () => { throw new DOMException('aborted', 'AbortError'); });
    await expect(fetchWithFallback('/static', f as unknown as typeof fetch)(WORKER, { signal: ac.signal })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('names both failures when both copies fail', async () => {
    const f = vi.fn(async (u: string) => new Response('', { status: u === WORKER ? 503 : 404 }));
    await expect(fetchWithFallback('/static', f as unknown as typeof fetch)(WORKER))
      .rejects.toThrow('alerts: push.watchboard.dev HTTP 503; static copy HTTP 404');
  });

  it('with no fallback it is a plain fetch', async () => {
    const f = vi.fn(async () => new Response('', { status: 404 }));
    const res = await fetchWithFallback(null, f as unknown as typeof fetch)('/static');
    expect(res.status).toBe(404);
  });
});

describe('through live-source: stale-on-error when both copies fail', () => {
  it('keeps the last good file and reports stale', async () => {
    let t = 0;
    let down = false;
    const f = vi.fn(async (u: string) => {
      if (down) return new Response('', { status: 502 });
      return u === WORKER ? ok({ version: 1, generated: 'g1', entries: [] }) : ok({});
    });
    const spec = {
      key: 'alerts-source-test',
      url: WORKER,
      ttlMs: 1000,
      now: () => t,
      fetchImpl: fetchWithFallback('/static', f as unknown as typeof fetch),
      parse: (r: Response) => r.json() as Promise<{ generated: string }>,
      isEmpty: () => false,
    };
    const first = await fetchLiveSource(spec);
    expect(first.status).toBe('ok');
    expect(first.data?.generated).toBe('g1');
    down = true;
    t = 5000;
    const second = await fetchLiveSource(spec);
    expect(second.status).toBe('stale');
    expect(second.data?.generated).toBe('g1');
    expect(second.error).toMatch(/push\.watchboard\.dev HTTP 502; static copy HTTP 502/);
    expect(peekLiveSource('alerts-source-test', t).data).toEqual(first.data);
  });
});
