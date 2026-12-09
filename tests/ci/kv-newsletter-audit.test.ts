import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  assertNoEmailAddress,
  containsEmailAddress,
  namespaceIdFromWrangler,
  renderSummary,
  runAudit,
  summarize,
} from '../../scripts/ci/kv-newsletter-audit';

const ROOT = path.resolve(__dirname, '..', '..');
const WRANGLER = readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');

const EMAILS = ['alice@example.com', 'Bob.Smith+news@sub.example.org', 'carol@example.co.uk'];
const hash = (e: string) => createHash('sha256').update(e.toLowerCase()).digest('hex');

/** A fake Cloudflare KV API holding the given records under `newsletter:`. */
function fakeCloudflare(records: Record<string, unknown>, opts: { pageSize?: number; failStatus?: number } = {}) {
  const names = Object.keys(records);
  const calls: string[] = [];
  const fetchImpl = async (url: string, init?: { method?: string; body?: string }) => {
    calls.push(`${init?.method ?? 'GET'} ${url.replace(/\?.*/, '')}`);
    if (opts.failStatus) {
      return { ok: false, status: opts.failStatus, json: async () => ({ success: false, errors: [{ code: 10000, message: `denied for ${EMAILS[0]}` }] }) };
    }
    if (url.includes('/keys?')) {
      const qs = new URL(url).searchParams;
      expect(qs.get('prefix')).toBe('newsletter:');
      const start = Number(qs.get('cursor') ?? 0);
      const size = opts.pageSize ?? 1000;
      const page = names.slice(start, start + size);
      const next = start + size < names.length ? String(start + size) : '';
      return { ok: true, status: 200, json: async () => ({ success: true, result: page.map(name => ({ name })), result_info: { cursor: next } }) };
    }
    if (url.endsWith('/bulk/get')) {
      const { keys, type } = JSON.parse(init!.body!);
      expect(type).toBe('json');
      expect(keys.length).toBeLessThanOrEqual(100);
      const values: Record<string, unknown> = {};
      for (const k of keys) if (records[k] !== undefined) values[k] = records[k];
      return { ok: true, status: 200, json: async () => ({ success: true, result: { values } }) };
    }
    throw new Error(`unexpected request ${url}`);
  };
  return { fetchImpl, calls };
}

function capture() {
  const out: string[] = [];
  return { out, writeSummary: (md: string) => out.push(md), log: (l: string) => out.push(l) };
}

const ENV = { CLOUDFLARE_API_TOKEN: 'test-token', CLOUDFLARE_ACCOUNT_ID: 'acc123' };

describe('redaction guard', () => {
  it('recognises addresses, including plus-tags and subdomains', () => {
    for (const e of EMAILS) expect(containsEmailAddress(`x ${e} y`)).toBe(true);
    expect(containsEmailAddress('| keys | **3** |')).toBe(false);
  });

  it('refuses to emit an address or a key hash', () => {
    expect(() => assertNoEmailAddress(`first: ${EMAILS[1]}`)).toThrow(/email-like/);
    expect(() => assertNoEmailAddress(`key newsletter:${hash(EMAILS[0])}`)).toThrow(/key hash/);
    expect(assertNoEmailAddress('keys=3')).toBe('keys=3');
  });
});

describe('summarize + renderSummary', () => {
  const records = [
    { value: { email: EMAILS[0], subscribedAt: '2026-04-12T10:00:00.000Z' } },
    { value: { email: EMAILS[1], subscribedAt: '2026-06-01T00:00:00.000Z' } },
    { value: { email: EMAILS[2], subscribedAt: 'not a date' } },
    { value: { email: 'dave@example.net', subscribedAt: '2026-06-20T08:00:00.000Z', [`${EMAILS[0]}`]: true } },
    { value: undefined },
    { value: 'just a string with eve@example.com' },
  ];

  it('counts, dates and field names without reading any address out', () => {
    const s = summarize(records);
    expect(s.keys).toBe(6);
    expect(s.parsed).toBe(4);
    expect(s.withEmail).toBe(4);
    expect(s.missing).toBe(1);
    expect(s.unparsable).toBe(1);
    expect(s.undated).toBe(1);
    expect(s.earliest).toBe('2026-04-12T10:00:00.000Z');
    expect(s.latest).toBe('2026-06-20T08:00:00.000Z');
    expect(s.byMonth).toEqual({ '2026-04': 1, '2026-06': 2 });
    expect(s.fields).toEqual({ email: 4, subscribedAt: 4, '(unexpected field name, not shown)': 1 });
  });

  it('renders markdown that contains no address', () => {
    const md = renderSummary(summarize(records));
    expect(md).toContain('| keys | **6** |');
    expect(md).toContain('- `email`: 4');
    expect(md).toContain('| 2026-06 | 2 |');
    expect(containsEmailAddress(md)).toBe(false);
    expect(md).not.toMatch(/@/);
  });

  it('drops the per-month table on request', () => {
    expect(renderSummary(summarize(records), { byMonth: false })).not.toContain('Sign-ups by month');
  });
});

describe('namespaceIdFromWrangler', () => {
  it('reads the PUSH_SUBSCRIPTIONS id from the real wrangler.toml', () => {
    expect(namespaceIdFromWrangler(WRANGLER)).toMatch(/^[0-9a-f]{32}$/);
  });
  it('returns null for another binding', () => {
    expect(namespaceIdFromWrangler(WRANGLER, 'NOPE')).toBeNull();
  });
});

describe('runAudit', () => {
  const stored: Record<string, unknown> = {};
  EMAILS.forEach((e, i) => {
    stored[`newsletter:${hash(e)}`] = { email: e, subscribedAt: `2026-0${4 + i}-15T12:00:00.000Z` };
  });

  it('is a visible no-op without the Cloudflare secrets, and makes no request', async () => {
    const { fetchImpl, calls } = fakeCloudflare(stored);
    const c = capture();
    const code = await runAudit({ env: {}, fetchImpl, wranglerToml: WRANGLER, ...c });
    expect(code).toBe(0);
    expect(calls).toEqual([]);
    expect(c.out.join('\n')).toContain('::warning::KV newsletter audit NOT run');
    expect(c.out.join('\n')).toContain('CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID');
  });

  it('reports aggregates across pages and batches, and nothing it emits is an address or key', async () => {
    const many: Record<string, unknown> = { ...stored };
    for (let i = 0; i < 230; i++) {
      const e = `reader${i}@example.com`;
      many[`newsletter:${hash(e)}`] = { email: e, subscribedAt: '2026-11-01T00:00:00.000Z' };
    }
    const { fetchImpl, calls } = fakeCloudflare(many, { pageSize: 100 });
    const c = capture();
    const code = await runAudit({ env: ENV, fetchImpl, wranglerToml: WRANGLER, ...c });
    expect(code).toBe(0);
    expect(calls.filter(x => x.startsWith('GET')).length).toBe(3);
    expect(calls.filter(x => x.startsWith('POST')).length).toBe(3);
    const all = c.out.join('\n');
    expect(all).toContain('| keys | **233** |');
    expect(all).toContain('| first `subscribedAt` | 2026-04-15T12:00:00.000Z |');
    expect(all).toContain('| last `subscribedAt` | 2026-11-01T00:00:00.000Z |');
    expect(all).not.toMatch(/@/);
    expect(all).not.toMatch(/[0-9a-f]{64}/);
    for (const e of Object.values(many)) expect(all).not.toContain((e as { email: string }).email);
  });

  it('fails without echoing a Cloudflare error body', async () => {
    const { fetchImpl } = fakeCloudflare(stored, { failStatus: 403 });
    const c = capture();
    const code = await runAudit({ env: ENV, fetchImpl, wranglerToml: WRANGLER, ...c });
    expect(code).toBe(1);
    const all = c.out.join('\n');
    expect(all).toContain('::error::KV newsletter audit failed: listing keys failed: HTTP 403, Cloudflare error code(s) 10000');
    expect(all).not.toMatch(/@/);
  });
});
