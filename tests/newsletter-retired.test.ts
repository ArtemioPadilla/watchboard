/**
 * The newsletter is retired (review 2026-12, C-02 / decision D3): it collected
 * email addresses that were never written to. These tests pin the three halves
 * of that retirement — the Worker stores no new address, the page is not built,
 * and nothing on the site links to it any more.
 */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  handleNewsletter,
  NEWSLETTER_ALTERNATIVES,
} from '../worker/handlers/newsletter';
import type { Env } from '../worker/index';

const ROOT = path.resolve(__dirname, '..');

function fakeEnv(seed: Record<string, string> = {}) {
  const store = new Map(Object.entries(seed));
  const kv = {
    get: vi.fn(async (key: string, type?: string) => {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    list: vi.fn(async ({ prefix }: { prefix?: string } = {}) => ({
      keys: [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    })),
  };
  return { env: { PUSH_SUBSCRIPTIONS: kv } as unknown as Env, kv, store };
}

function post(urlPath: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://push.watchboard.dev${urlPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('worker /newsletter/* after retirement', () => {
  it('POST /newsletter/subscribe answers 410 and stores nothing', async () => {
    const { env, kv, store } = fakeEnv();
    const res = await handleNewsletter(
      post('/newsletter/subscribe', { email: 'reader@example.com' }),
      env,
      '/newsletter/subscribe',
    );

    expect(res.status).toBe(410);
    const body = (await res.json()) as { error: string; message: string; alternatives: Record<string, string> };
    expect(body.error).toBe('gone');
    expect(body.message).toMatch(/retired/i);
    expect(body.alternatives).toEqual(NEWSLETTER_ALTERNATIVES);
    expect(kv.put).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it('POST /newsletter/send answers 410 instead of a false "queued", and never reads the list', async () => {
    const { env, kv } = fakeEnv({
      'newsletter:abc': JSON.stringify({ email: 'old@example.com', subscribedAt: '2026-01-01T00:00:00Z' }),
    });
    (env as unknown as Record<string, string>).NEWSLETTER_SECRET = 's3cret';
    const res = await handleNewsletter(
      post('/newsletter/send', { html: '<p>hi</p>' }, { Authorization: 'Bearer s3cret' }),
      env,
      '/newsletter/send',
    );

    expect(res.status).toBe(410);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBeUndefined();
    expect(kv.list).not.toHaveBeenCalled();
  });

  it('existing subscribers can still remove their address', async () => {
    const email = 'old@example.com';
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email)))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const key = `newsletter:${hash}`;
    const { env, store } = fakeEnv({ [key]: JSON.stringify({ email }) });

    const res = await handleNewsletter(post('/newsletter/unsubscribe', { email }), env, '/newsletter/unsubscribe');

    expect(res.status).toBe(200);
    expect(store.has(key)).toBe(false);
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('site after newsletter retirement', () => {
  const srcFiles = walk(path.join(ROOT, 'src'));

  it('builds no /newsletter page', () => {
    const pages = srcFiles.filter((f) => /(^|\/)newsletter(\.|\/|$)/.test(path.relative(path.join(ROOT, 'src/pages'), f)));
    expect(pages).toEqual([]);
    expect(existsSync(path.join(ROOT, 'src/pages/newsletter.astro'))).toBe(false);
  });

  it('nothing in src/ links or posts to a /newsletter URL', () => {
    const offenders = srcFiles
      .filter((f) => /\.(astro|tsx?|jsx?|md|mdx|json)$/.test(f))
      .filter((f) => /\/newsletter\b/.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });
});

describe('bots after newsletter retirement', () => {
  it('the weekly digest no longer builds or sends a newsletter', () => {
    const wf = readFileSync(path.join(ROOT, '.github/workflows/weekly-digest.yml'), 'utf8');
    expect(wf).not.toMatch(/newsletter/i);
    expect(existsSync(path.join(ROOT, 'scripts/newsletter-generate.ts'))).toBe(false);
  });
});
