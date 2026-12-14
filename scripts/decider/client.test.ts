import { describe, it, expect } from 'vitest';
import { askDecider, DeciderHttpError, isRetryable } from './client';

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const status = (s: number) => new Response('busy', { status: s });
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

function fake(...replies: (() => Response | Error)[]) {
  const calls: string[] = [];
  const waits: number[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    const r = replies[calls.length - 1]?.() ?? ok({});
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { calls, waits, opts: { fetchImpl, sleep: async (ms: number) => void waits.push(ms) } };
}

describe('askDecider', () => {
  it('posts to /v1/systemone and returns the answer', async () => {
    const f = fake(() => ok({ answers: { route: { choice: 'queue' } } }));
    const r = await askDecider('http://127.0.0.1:8011/', { state: {} }, f.opts);
    expect(f.calls).toEqual(['http://127.0.0.1:8011/v1/systemone']);
    expect(r.json.answers.route.choice).toBe('queue');
    expect(r.attempts).toBe(1);
  });

  it('retries a 503 (queue timeout) twice, 5 s then 10 s, and succeeds', async () => {
    const f = fake(() => status(503), () => status(503), () => ok({ a: 1 }));
    const r = await askDecider('http://x', {}, f.opts);
    expect(r).toMatchObject({ json: { a: 1 }, attempts: 3 });
    expect(f.waits).toEqual([5000, 10000]);
  });

  it('retries a client timeout', async () => {
    const f = fake(() => timeout(), () => ok({ a: 2 }));
    expect((await askDecider('http://x', {}, f.opts)).attempts).toBe(2);
  });

  it('gives up after two retries', async () => {
    const f = fake(() => status(503), () => timeout(), () => status(503));
    await expect(askDecider('http://x', {}, f.opts)).rejects.toThrow('HTTP 503');
    expect(f.calls).toHaveLength(3);
  });

  it('does not retry a refused connection or a server error', async () => {
    const a = fake(() => refused());
    await expect(askDecider('http://x', {}, a.opts)).rejects.toThrow('fetch failed');
    expect(a.calls).toHaveLength(1);
    const b = fake(() => status(500));
    await expect(askDecider('http://x', {}, b.opts)).rejects.toBeInstanceOf(DeciderHttpError);
    expect(b.calls).toHaveLength(1);
  });

  it('classifies undici timeouts as retryable', () => {
    expect(isRetryable(Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }))).toBe(true);
    expect(isRetryable(new DeciderHttpError(503))).toBe(true);
    expect(isRetryable(new DeciderHttpError(429))).toBe(false);
    expect(isRetryable(new Error('bad route answer'))).toBe(false);
  });
});
