/** The service worker, run for real in a sandbox with a cache of one page (24 Dec 2026). */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

let fetchHandler: (e: unknown) => void;
let store: Map<string, Response>;
let online: boolean;
let on: Record<string, (e: unknown) => void>;
let windows: unknown[];
let opened: string[];
let shown: unknown[][];

beforeEach(() => {
  store = new Map();
  online = true;
  on = {};
  windows = [];
  opened = [];
  shown = [];
  const at = (k: string | { url: string }) => (typeof k === 'string' ? k : k.url);
  const cache = { put: (k: string, r: Response) => { store.set(at(k), r); }, match: async (k: string) => store.get(at(k))?.clone() };
  const caches = {
    open: async () => cache,
    match: async (k: string, o: { ignoreSearch?: boolean } = {}) =>
      (o.ignoreSearch ? [...store].find(([key]) => key.split('?')[0] === at(k).split('?')[0])?.[1] : store.get(at(k)))?.clone(),
  };
  const self = {
    location: { origin: 'https://watchboard.dev' }, skipWaiting() {}, registration: { showNotification: async (...a: unknown[]) => { shown.push(a); } },
    addEventListener: (type: string, f: never) => { on[type] = f; if (type === 'fetch') fetchHandler = f; },
  };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self, caches, clients: { matchAll: async () => windows, openWindow: async (u: string) => { opened.push(u); } }, URL, Response, fetch: async (r: { url: string }) => { if (!online) throw new TypeError('offline'); return new Response(`page ${r.url}`); },
  });
});

async function visit(path: string): Promise<Response> {
  let out: Promise<Response> | undefined;
  fetchHandler({ request: { method: 'GET', mode: 'navigate', url: `https://watchboard.dev${path}`, headers: new Headers() }, respondWith: (p: Promise<Response>) => { out = p; } });
  return out!;
}

describe('without a network', () => {
  it('a topic already read opens though the map has changed its address', async () => {
    await visit('/sudan-conflict/');
    online = false;
    const r = await visit('/sudan-conflict/?lat=15.6865&lon=35.0244&zoom=6');
    expect(await r.text()).toBe('page https://watchboard.dev/sudan-conflict/');
  });

  it('and one read with the map moved opens by its clean address', async () => {
    await visit('/sudan-conflict/?lat=15&zoom=6');
    online = false;
    expect((await visit('/sudan-conflict/')).status).toBe(200);
  });

  it('a page never opened says so in its language, with a way back', async () => {
    online = false;
    const es = await (await visit('/es/ice-history/events/2026-12-20-x/')).text();
    expect(es).toContain('<html lang="es">');
    expect(es).toContain('Volver a lo que leía');
    expect(es).toContain('Reintentar');
    expect(await (await visit('/x/')).text()).toContain('Back to what I was reading');
  });
});

describe('an alert on the phone', () => {
  const run = async (type: string, e: Record<string, unknown>) => {
    let done: Promise<unknown> = Promise.resolve();
    on[type]({ ...e, waitUntil: (p: Promise<unknown>) => { done = p; } });
    await done;
  };
  const press = (url: string) => run('notificationclick', { notification: { close() {}, data: { url } } });
  const story = 'https://watchboard.dev/peru/events/x/';

  it('shows what the Worker sent', async () => {
    await run('push', { data: { json: () => ({ title: '⚡ Bus buried', body: 'b', url: story, tag: 'hourly::peru::1' }) } });
    expect(shown).toEqual([['⚡ Bus buried', expect.objectContaining({ body: 'b', tag: 'hourly::peru::1', data: { url: story } })]]);
  });

  it('opens its story in the tab of the site', async () => {
    const calls: string[] = [];
    const tab = { url: 'https://watchboard.dev/', focus: () => { calls.push('focus'); }, navigate: async (u: string) => { calls.push(u); return tab; } };
    windows = [{ url: 'https://example.com/?https://watchboard.dev', focus() {} }, tab];
    await press(story);
    expect(calls).toEqual([story, 'focus']);
    expect(opened).toEqual([]);
  });

  it('or in a new one when that tab refuses to move, or there is none', async () => {
    windows = [{ url: 'https://watchboard.dev/', focus() {}, navigate: async () => { throw new TypeError('not controlled'); } }];
    await press(story);
    windows = [];
    await press(story);
    expect(opened).toEqual([story, story]);
  });
});
