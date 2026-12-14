/**
 * HTTP client for a strands-decider server (`POST /v1/systemone`), shared by
 * the shadow run (scripts/decider-shadow.ts) and the heavy scan's prefilter
 * (scripts/decider/prefilter.ts).
 *
 * The server answers one request at a time and returns 503 when a request
 * waited too long in its queue; on a cold CPU a forward pass can also run past
 * the client's timeout. Both are transient, so they are retried with backoff
 * (5 s, then 10 s). Anything else — a refused connection, a 4xx/500, a
 * malformed body — fails at once: retrying a dead server only makes the run
 * slower before it reports the same failure.
 */

export class DeciderHttpError extends Error {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`);
    this.name = 'DeciderHttpError';
  }
}

/** 503 (queue timeout) and client-side timeouts are worth another attempt. */
export function isRetryable(err: unknown): boolean {
  if (err instanceof DeciderHttpError) return err.status === 503;
  const e = err as { name?: string; cause?: { code?: string; name?: string } } | null;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return true;
  const code = e?.cause?.code ?? '';
  return /^UND_ERR_(HEADERS|BODY|CONNECT)_TIMEOUT$/.test(code) || e?.cause?.name === 'TimeoutError';
}

export interface AskOptions {
  timeoutMs?: number;
  /** Delays before each retry; its length is the number of retries. */
  backoffMs?: number[];
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (attempt: number, err: unknown, waitMs: number) => void;
}

export const DEFAULT_BACKOFF_MS = [5_000, 10_000];

export async function askDecider(
  url: string,
  body: unknown,
  opts: AskOptions = {},
): Promise<{ json: any; ms: number; attempts: number }> {
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const backoff = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
  const endpoint = `${url.replace(/\/$/, '')}/v1/systemone`;
  for (let attempt = 1; ; attempt++) {
    const t = Date.now();
    try {
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      });
      if (!res.ok) throw new DeciderHttpError(res.status);
      return { json: await res.json(), ms: Date.now() - t, attempts: attempt };
    } catch (err) {
      const wait = backoff[attempt - 1];
      if (wait === undefined || !isRetryable(err)) throw err;
      opts.onRetry?.(attempt, err, wait);
      await sleep(wait);
    }
  }
}
