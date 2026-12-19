/**
 * P-08: light-scan.yml publishes alerts.json to the Worker.
 *
 * Pins the no-secret no-op, the request the Worker receives, the read-back of
 * what the Worker reports storing, each failure's exit code and hint, and the
 * workflow step (after the commit, only after a successful scan, secret via env).
 */
import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishAlerts, ALERTS_ENDPOINT, type PublishDeps } from '../../scripts/ci/publish-alerts';

const GENERATED = '2026-12-08T10:00:00.000Z';

function file(body: unknown = { version: 1, generated: GENERATED, entries: [{ id: 'a', tracker: 't' }] }) {
  const dir = mkdtempSync(join(tmpdir(), 'publish-alerts-'));
  const p = join(dir, 'alerts.json');
  writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
  return p;
}

function deps(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  const lines: string[] = [];
  const summaries: string[] = [];
  const fetchMock = vi.fn(handler);
  const d: PublishDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    sleep: vi.fn(async () => {}),
    log: (l) => lines.push(l),
    summary: (m) => summaries.push(m),
  };
  return { d, lines, summaries, fetchMock };
}

const stored = { etag: '"e1"', generated: GENERATED, entries: 1, bytes: 10 };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe('publishAlerts', () => {
  it('without ALERTS_SECRET: warns, sends nothing, exits 0', async () => {
    const { d, lines, summaries, fetchMock } = deps(async () => json(200, {}));
    expect(await publishAlerts({ file: file(), secret: undefined }, d)).toBe(0);
    expect(await publishAlerts({ file: file(), secret: '  ' }, d)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines[0]).toMatch(/^::warning::ALERTS_SECRET is not set/);
    expect(summaries[0]).toMatch(/not published/);
  });

  it('POSTs the file verbatim with the bearer token, then reads it back', async () => {
    const path = file();
    const { d, lines, summaries, fetchMock } = deps(async (_u, init) =>
      init?.method === 'POST' ? json(200, { ok: true, stored }) : new Response('{}', { status: 200, headers: { ETag: '"e1"' } }),
    );
    expect(await publishAlerts({ file: path, secret: 's3cret' }, d)).toBe(0);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(ALERTS_ENDPOINT);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer s3cret');
    expect(init?.body).toBe(readFileSync(path, 'utf8'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lines.join('\n')).not.toContain('::');
    expect(lines.at(-1)).toMatch(/read back: matches/);
    expect(summaries[0]).toMatch(/Live alerts published/);
  });

  it('a weak ETag from the edge (W/"…", Cloudflare compression) is the same file', async () => {
    const { d, lines } = deps(async (_u, init) =>
      init?.method === 'POST' ? json(200, { ok: true, stored }) : new Response('{}', { status: 200, headers: { ETag: 'W/"e1"' } }),
    );
    expect(await publishAlerts({ file: file(), secret: 's' }, d)).toBe(0);
    expect(lines.join('\n')).not.toContain('::warning::');
    expect(lines.at(-1)).toMatch(/read back: matches/);
  });

  it('fails when the Worker reports storing a different file than this run wrote', async () => {
    const { d, lines } = deps(async () => json(200, { ok: true, stored: { ...stored, generated: '2026-12-08T09:00:00.000Z' } }));
    expect(await publishAlerts({ file: file(), secret: 's' }, d)).toBe(1);
    expect(lines.at(-1)).toMatch(/^::error::The Worker answered 200 but reports generated=/);
  });

  it('a read-back mismatch is only a warning (KV is eventually consistent)', async () => {
    const { d, lines } = deps(async (_u, init) =>
      init?.method === 'POST' ? json(200, { ok: true, stored }) : new Response('{}', { status: 200, headers: { ETag: '"old"' } }),
    );
    expect(await publishAlerts({ file: file(), secret: 's' }, d)).toBe(0);
    expect(lines.some((l) => l.startsWith('::warning::GET'))).toBe(true);
  });

  it.each([
    [401, /differs between the repo secret and the Worker secret/],
    [404, /no \/alerts route yet/],
    [503, /not on the Worker/],
    [400, /answered 400/],
  ])('HTTP %i fails the step with a hint, without retrying', async (status, hint) => {
    const { d, lines, fetchMock } = deps(async () => json(status, { error: 'x' }));
    expect(await publishAlerts({ file: file(), secret: 's' }, d)).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lines.at(-1)).toMatch(/^::error::/);
    expect(lines.at(-1)).toMatch(hint);
  });

  it('409 (a newer file is stored) is a warning, not a failure', async () => {
    const { d, lines } = deps(async () => json(409, { error: 'older', stored }));
    expect(await publishAlerts({ file: file(), secret: 's' }, d)).toBe(0);
    expect(lines.at(-1)).toMatch(/^::warning::The Worker already holds a newer alerts.json/);
  });

  it('retries a network error or 5xx three times, then fails', async () => {
    const { d, lines, fetchMock } = deps(async () => { throw new Error('ECONNRESET'); });
    expect(await publishAlerts({ file: file(), secret: 's' }, d)).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(d.sleep).toHaveBeenCalledTimes(2);
    expect(lines.at(-1)).toMatch(/^::error::Could not reach .* after 3 attempts \(ECONNRESET\)/);

    let n = 0;
    const r = deps(async (_u, init) => {
      if (init?.method !== 'POST') return new Response('{}', { headers: { ETag: '"e1"' } });
      n += 1;
      return n < 3 ? json(502, {}) : json(200, { ok: true, stored });
    });
    expect(await publishAlerts({ file: file(), secret: 's' }, r.d)).toBe(0);
    expect(n).toBe(3);
  });

  it('a missing or broken file fails without calling the Worker', async () => {
    const { d, fetchMock } = deps(async () => json(200, {}));
    expect(await publishAlerts({ file: '/nonexistent/alerts.json', secret: 's' }, d)).toBe(1);
    expect(await publishAlerts({ file: file('{nope'), secret: 's' }, d)).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('light-scan.yml publish step', () => {
  const src = readFileSync('.github/workflows/light-scan.yml', 'utf8');
  const steps = src.split(/\n\s+- name: /);
  const idx = (prefix: string) => steps.findIndex((s) => s.startsWith(prefix));

  it('runs after the commit step, only after a successful scan, with the secret from env', () => {
    const publish = steps[idx('Publish alerts.json to push.watchboard.dev\n')];
    expect(publish).toBeDefined();
    expect(idx('Publish alerts.json')).toBeGreaterThan(idx('Commit pending-candidates'));
    expect(publish).toMatch(/\n\s+if: always\(\) && steps\.scan\.outcome == 'success'\n/);
    expect(publish).toMatch(/\n\s+timeout-minutes: 2\n/);
    expect(publish).toContain('ALERTS_SECRET: ${{ secrets.ALERTS_SECRET }}');
    expect(publish).toContain('npx tsx scripts/ci/publish-alerts.ts public/_hourly/alerts.json');
    // The secret never appears on a command line.
    expect(publish).not.toMatch(/run:[^\n]*ALERTS_SECRET/);
  });

  it('the scan job budget covers the scan, the commit and the publish step', () => {
    const job = src.split('\n  scan:\n')[1].split('\n  notify-failure:\n')[0];
    expect(Number(job.match(/\n    timeout-minutes: (\d+)\n/)?.[1])).toBeGreaterThanOrEqual(4 + 3 + 2);
  });
});
