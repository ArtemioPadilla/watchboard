import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshStatus } from './status-client';

afterEach(() => vi.restoreAllMocks());
const page = (night = false) => {
  const now = { textContent: 'Hay 1 problema abierto', dataset: { ok: 'false' } as Record<string, string>, hasAttribute: () => night };
  const at = { dateTime: '2026-12-31T18:49:00Z', textContent: '' };
  return { now, at, doc: { querySelector: (s: string) => (s === '[data-status]' ? now : at) } as unknown as Document };
};
const answer = (body: unknown, ok = true) => (async () => ({ ok, status: ok ? 200 : 403, json: async () => body })) as unknown as typeof fetch;

describe('refreshStatus', () => {
  it('a problem solved since the deploy is gone from the page', async () => {
    const p = page();
    await refreshStatus(p.doc, answer({ updatedAt: '2026-12-31T19:49:00Z', problems: {} }));
    expect(p.now).toMatchObject({ textContent: 'El sitio se está actualizando', dataset: { ok: 'true' } });
    expect(p.at.dateTime).toBe('2026-12-31T19:49:00Z');
  });
  it('a failed night is still one, and an older file changes nothing', async () => {
    const night = page(true);
    await refreshStatus(night.doc, answer({ updatedAt: '2026-12-31T19:49:00Z', problems: {} }));
    expect(night.now.textContent).toBe('La última actualización diaria falló');
    const old = page();
    await refreshStatus(old.doc, answer({ updatedAt: '2026-12-31T10:00:00Z', problems: {} }));
    expect(old.now.textContent).toBe('Hay 1 problema abierto');
  });
  it('when it cannot be read, the page keeps what it had, with its time', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const p = page();
    await refreshStatus(p.doc, answer({}, false));
    expect(p.now.textContent).toBe('Hay 1 problema abierto');
    expect(p.at.textContent).toMatch(/31 de diciembre/);
    expect(warn).toHaveBeenCalled();
  });
});
