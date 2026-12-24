import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fetchTrackerData, resetTrackerDataCache } from './tracker-data-client';
import { trackerDataUrl } from './tracker-data-payload';

function okResponse(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
}

describe('fetchTrackerData', () => {
  beforeEach(() => resetTrackerDataCache());

  it('makes one request per URL however many islands ask', async () => {
    const fetchImpl = vi.fn(() => okResponse({ timeline: [] }));
    const [a, b, c] = await Promise.all([
      fetchTrackerData('/api/data/x.json', fetchImpl),
      fetchTrackerData('/api/data/x.json', fetchImpl),
      fetchTrackerData('/api/data/x.json', fetchImpl),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
    await fetchTrackerData('/api/data/es/x.json', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('rejects on an HTTP error instead of resolving to nothing', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }));
    await expect(fetchTrackerData('/api/data/missing.json', fetchImpl)).rejects.toThrow('HTTP 404');
  });

  it('does not cache a failure, so the next mount retries', async () => {
    const fetchImpl = vi.fn()
      .mockImplementationOnce(() => Promise.reject(new Error('offline')))
      .mockImplementationOnce(() => okResponse({ timeline: [{ era: 'x', events: [{ id: 'a', year: 'Dec 24, 2026' }] }] }));
    await expect(fetchTrackerData('/api/data/x.json', fetchImpl)).rejects.toThrow('offline');
    await expect(fetchTrackerData('/api/data/x.json', fetchImpl)).resolves.toMatchObject({ events: [{ id: 'a', resolvedDate: '2026-12-24' }] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('trackerDataUrl', () => {
  it('uses the English payload unless the locale has its own', () => {
    expect(trackerDataUrl('/', 'iran-conflict', 'en', false)).toBe('/api/data/iran-conflict.json');
    expect(trackerDataUrl('/', 'iran-conflict', 'en', true)).toBe('/api/data/iran-conflict.json');
    expect(trackerDataUrl('/', 'iran-conflict', 'es', false)).toBe('/api/data/iran-conflict.json');
    expect(trackerDataUrl('/', 'syria', 'fr', true)).toBe('/api/data/fr/syria.json');
  });

  it('honours a base path', () => {
    expect(trackerDataUrl('/watchboard', 'syria', 'pt', true)).toBe('/watchboard/api/data/pt/syria.json');
  });
});
