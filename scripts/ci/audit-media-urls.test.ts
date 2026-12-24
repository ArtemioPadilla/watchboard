import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkAll, headStatus, inventory } from './audit-media-urls';

let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/ok') { res.writeHead(200); res.end(); return; }
    if (req.url === '/gone') { res.writeHead(404); res.end(); return; }
    // Never finishes its headers, but never goes silent either: a byte every
    // 20 ms resets a timeout that only counts silence.
    const socket = res.socket!;
    socket.write('HTTP/1.1 200 OK\r\nX-Slow: ');
    const drip = setInterval(() => { if (socket.destroyed) clearInterval(drip); else socket.write('.'); }, 20);
    socket.on('error', () => clearInterval(drip));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

const item = (path: string) => ({ slug: 't', event: 'e', url: `${base}${path}` });

describe('media audit', () => {
  it('ends a request at its limit even when the server keeps sending', async () => {
    const t0 = Date.now();
    expect(await headStatus(`${base}/drip`, 300)).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('counts what answers and what does not', async () => {
    const r = await checkAll([item('/ok'), item('/gone'), item('/ok')], { requestMs: 2000 });
    expect(r.ok).toBe(2);
    expect(r.broken.map((b) => b.status)).toEqual([404]);
    expect(r.skipped).toBe(0);
  });

  it('stops at its budget and says how many it did not ask', async () => {
    const t0 = Date.now();
    const r = await checkAll(Array.from({ length: 200 }, () => item('/drip')), { budgetMs: 300, requestMs: 200 });
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(r.skipped).toBeGreaterThan(0);
    expect(r.ok + r.broken.length + r.skipped).toBe(200);
  });

  it('reads media and sources from the event files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'media-audit-'));
    mkdirSync(join(dir, 'a', 'data', 'events'), { recursive: true });
    writeFileSync(join(dir, 'a', 'data', 'events', '2026-12-01.json'), JSON.stringify([
      { id: 'one', media: [{ type: 'image', url: 'https://x.test/p', thumbnail: 'https://x.test/p.jpg' }], sources: [{ url: 'https://x.test' }, {}] },
      { id: 'two', media: [{ type: 'image', url: 'https://x.test/q.png' }, { type: 'article', url: 'https://x.test/a' }] },
      { id: 'three' },
    ]));
    writeFileSync(join(dir, 'a', 'data', 'events', 'broken.json'), '{');
    const inv = inventory(dir);
    expect(inv).toMatchObject({ events: 3, withMedia: 2, thumbnails: 1, noThumbnail: 2, imageLike: 1, sources: 2, sourcesWithUrl: 1 });
    expect(inv.urls.map((u) => u.url)).toEqual(['https://x.test/p.jpg', 'https://x.test/q.png']);
  });
});
