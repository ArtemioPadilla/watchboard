/**
 * status-client.ts — /es/estado/ with the problems of this moment. The page
 * is written at a deploy, and on 31 Dec 2026 it said "1 problema abierto"
 * for an hour after it was solved: solving one deploys nothing. The
 * watchdog's file on `main` is what is true now. When it cannot be read the
 * page keeps what it had, and says of when it is.
 */
import { statusHeadline } from './status-page';

export const STATUS_URL = 'https://api.github.com/repos/ArtemioPadilla/watchboard/contents/public/_metrics/self-heal.json?ref=main';

const when = (iso: string): string => new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

export async function refreshStatus(doc: Document, get: typeof fetch = fetch): Promise<void> {
  const now = doc.querySelector<HTMLElement>('[data-status]');
  const at = doc.querySelector<HTMLTimeElement>('[data-status-at]');
  if (!now || !at) return;
  at.textContent = when(at.dateTime);
  try {
    const r = await get(STATUS_URL, { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const file = (await r.json()) as { updatedAt?: string; problems?: Record<string, unknown> };
    if (!file.problems || !file.updatedAt || file.updatedAt < at.dateTime) return;
    const s = statusHeadline(Object.keys(file.problems).length, now.hasAttribute('data-night-failed'));
    now.textContent = s.headline;
    now.dataset.ok = String(s.ok);
    at.dateTime = file.updatedAt;
    at.textContent = when(file.updatedAt);
  } catch (e) {
    console.warn('[estado] the state of this moment could not be read; the page shows the one of its deploy', e);
  }
}
