import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./analytics', () => ({ trackEvent: () => {} }));
import { keepSubscription, needsHomeScreen, PUSH_CHECK_DAYS, subscribeToPush } from './push-client';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-25T12:00:00Z');
let store: Map<string, string>;
let order: string[];
let current: { endpoint: string } | null;
let permission: string;
let serverOk: boolean;
const sub = (endpoint: string) => ({ endpoint, toJSON: () => ({ endpoint, keys: {} }), unsubscribe: async () => true });
const prefs = () => JSON.parse(store.get('watchboard-push-prefs') ?? 'null') as { endpoint: string; checkedAt?: number } | null;
const save = (p: object) => store.set('watchboard-push-prefs', JSON.stringify(p));

beforeEach(() => {
  store = new Map(); order = []; current = null; permission = 'granted'; serverOk = true;
  const manager = { getSubscription: async () => current && sub(current.endpoint), subscribe: async () => { order.push('subscribe'); current = { endpoint: 'https://push/new' }; return sub('https://push/new'); } };
  const notification = { get permission() { return permission; }, requestPermission: async () => { order.push('ask'); return permission; } };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { PushManager: class {}, Notification: notification }));
  vi.stubGlobal('Notification', notification);
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ pushManager: manager }) }, userAgent: '', maxTouchPoints: 0 });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
    order.push(init?.method === 'POST' ? `register ${JSON.parse(String(init.body)).trackers}` : 'key');
    return init?.method === 'POST' && !serverOk ? new Response('', { status: 500 }) : Response.json({ publicKey: 'AAAA' });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('turning alerts on', () => {
  it('asks for permission before anything else: Safari and Firefox want it in answer to the press', async () => {
    await subscribeToPush(['peru'], ['breaking']);
    expect(order).toEqual(['ask', 'key', 'subscribe', 'register peru']);
  });
});

describe('keepSubscription: a visit checks that the alerts still work', () => {
  const mine = { trackers: ['peru'], categories: ['breaking'] };
  it('asks nothing of who has no alerts or took the permission away', async () => {
    expect(await keepSubscription(NOW)).toBe('off');
    save({ endpoint: 'https://push/old', ...mine }); permission = 'denied';
    expect(await keepSubscription(NOW)).toBe('off');
    expect(order).toEqual([]);
  });

  it('leaves alone what was checked this week', async () => {
    current = { endpoint: 'https://push/old' }; save({ endpoint: 'https://push/old', ...mine, checkedAt: NOW - DAY });
    expect(await keepSubscription(NOW)).toBe('fine');
    expect(order).toEqual([]);
  });

  it('makes a new one, with the same topics, when the browser dropped it', async () => {
    save({ endpoint: 'https://push/old', ...mine, checkedAt: NOW - DAY });
    expect(await keepSubscription(NOW)).toBe('renewed');
    expect(order).toEqual(['key', 'subscribe', 'register peru']);
    expect(prefs()).toMatchObject({ endpoint: 'https://push/new', checkedAt: NOW, trackers: ['peru'] });
  });

  it('registers it again once a week, and tries again next visit when that fails', async () => {
    current = { endpoint: 'https://push/old' }; save({ endpoint: 'https://push/old', ...mine, checkedAt: NOW - (PUSH_CHECK_DAYS + 1) * DAY });
    serverOk = false;
    expect(await keepSubscription(NOW)).toBe('failed');
    serverOk = true;
    expect(await keepSubscription(NOW)).toBe('renewed');
    expect(order).toEqual(['register peru', 'register peru']);
  });
});

describe('needsHomeScreen', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Version/26.1 Safari/604.1';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.1 Safari/605.1.15';
  it('an iPhone or iPad in a tab; not a Mac, an Android phone or the installed site', () => {
    vi.stubGlobal('window', {}); vi.stubGlobal('navigator', {});
    expect(needsHomeScreen({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(needsHomeScreen({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
    expect(needsHomeScreen({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false);
    expect(needsHomeScreen({ userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/143', maxTouchPoints: 5 })).toBe(false);
    expect(needsHomeScreen({ userAgent: IPHONE, maxTouchPoints: 5, standalone: true })).toBe(false);
  });
  it('nor where the browser has alerts', () => expect(needsHomeScreen({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(false));
});
