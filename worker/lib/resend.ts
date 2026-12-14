/**
 * resend.ts — the few Resend API calls the newsletter needs, shared by the
 * Worker (double opt-in, worker/handlers/newsletter.ts) and the weekly sender
 * (scripts/newsletter/send.ts). Plain fetch, injectable, no SDK: the Worker
 * bundle stays small and the tests need no network.
 *
 * API reference (checked 2026-12-14): https://resend.com/docs/api-reference
 *   POST /emails                              transactional (the confirmation)
 *   GET  /segments, POST /segments            "Audiences are now called Segments"
 *   GET  /topics,   POST /topics              per-topic subscription
 *   POST /contacts                            create, with segments + topics
 *   PATCH /contacts/{email}                   e.g. unsubscribed: false
 *   PATCH /contacts/{email}/topics            [{ id, subscription }]
 *   POST/DELETE /contacts/{email}/segments/{segment_id}
 *   GET  /broadcasts, POST /broadcasts, GET /broadcasts/{id}
 */

export const RESEND_API = 'https://api.resend.com';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ResendClientOptions {
  apiKey: string;
  fetch?: FetchLike;
  base?: string;
}

export class ResendError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly path: string,
  ) {
    super(`Resend ${path} answered ${status}: ${body.slice(0, 300)}`);
    this.name = 'ResendError';
  }
}

export interface NamedResource {
  id: string;
  name: string;
}

export interface BroadcastSummary {
  id: string;
  name?: string | null;
  status?: string | null;
}

export interface ResendClient {
  request<T = unknown>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T>;
  listSegments(): Promise<NamedResource[]>;
  listTopics(): Promise<NamedResource[]>;
}

export function resendClient(opts: ResendClientOptions): ResendClient {
  const f = opts.fetch ?? ((input, init) => fetch(input, init));
  const base = (opts.base ?? RESEND_API).replace(/\/$/, '');

  async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await f(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': 'watchboard-newsletter',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new ResendError(res.status, text, `${method} ${path}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  async function listAll(path: string): Promise<NamedResource[]> {
    const out: NamedResource[] = [];
    let after: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = `?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`;
      const res = await request<{ data?: NamedResource[]; has_more?: boolean }>('GET', `${path}${q}`);
      const data = Array.isArray(res.data) ? res.data : [];
      out.push(...data.filter((d) => d && typeof d.id === 'string' && typeof d.name === 'string'));
      if (!res.has_more || data.length === 0) break;
      after = data[data.length - 1].id;
    }
    return out;
  }

  return {
    request,
    listSegments: () => listAll('/segments'),
    listTopics: () => listAll('/topics'),
  };
}

/** name → id for the names asked for; missing names are listed, not guessed. */
export function resolveByName(
  resources: readonly NamedResource[],
  names: readonly string[],
): { ids: Map<string, string>; missing: string[] } {
  const ids = new Map<string, string>();
  const missing: string[] = [];
  for (const name of names) {
    const hit = resources.find((r) => r.name === name);
    if (hit) ids.set(name, hit.id);
    else missing.push(name);
  }
  return { ids, missing };
}
