/**
 * edition-client.ts — the little the edition page does in the browser: say
 * when the latest edition is not of the reader's day, and count that the
 * reader reached the end. The page reads whole without it.
 */
import { trackEvent } from './analytics';
import { EDITION_ALERT, editionCategoriesOf } from './edition-alerts';
import { canAlert } from './follow-client';
import { openAlerts } from './open-alerts';
import { getLocalPrefs, PUSH_CHANGED_EVENT } from './push-client';

/** Minutes between the workflow's start and the page being up. */
const PUBLISH_DELAY_MIN = 27;

/**
 * Whether to show the "latest edition" note: the edition is of an earlier day
 * than the reader's. Around midnight UTC the reader's own calendar decides.
 */
export function isStale(edition: string, now: Date): boolean {
  const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return edition < local;
}

/** When today's edition is up, in the reader's own clock; `null` once that hour has passed. */
export function publishTime(utc: string, now: Date): Date | null {
  const [h, m] = utc.split(':').map(Number);
  const at = new Date(now);
  at.setUTCHours(h, m + PUBLISH_DELAY_MIN, 0, 0);
  return at > now ? at : null;
}

/** A picture its publisher no longer serves leaves no gap (an onerror attribute would be refused by the CSP). */
export function dropBrokenImages(doc: Document, images: string, holder: string, onDrop?: (holder: Element) => void): void {
  for (const img of doc.querySelectorAll<HTMLImageElement>(images)) {
    const drop = () => {
      const el = img.closest(holder);
      if (!el) return;
      onDrop?.(el);
      el.remove();
    };
    if (img.complete && img.naturalWidth === 0) drop();
    else img.addEventListener('error', drop, { once: true });
  }
}

/** "Tell me when the next one is out": opens the alerts panel, or says it is already on. */
function installAlertOffer(doc: Document, win: Window): void {
  const box = doc.querySelector<HTMLElement>('[data-edition-alert]');
  const button = box?.querySelector('button');
  if (!box || !button || !canAlert(win)) return;
  const draw = () => {
    const on = editionCategoriesOf(getLocalPrefs()?.categories ?? []).length > 0;
    button.textContent = (on ? button.dataset.on : button.dataset.off) ?? '';
    box.toggleAttribute('data-alerting', on);
  };
  draw();
  box.hidden = false;
  button.addEventListener('click', () => openAlerts(EDITION_ALERT));
  win.addEventListener(PUSH_CHANGED_EVENT, draw);
}

export function installEditionPage(doc: Document, now: Date = new Date()): void {
  const note = doc.querySelector<HTMLElement>('[data-edition-stale]');
  if (note && isStale(note.dataset.editionStale ?? '', now)) {
    const at = publishTime(note.dataset.publish ?? '', now);
    const time = note.querySelector('[data-edition-time]');
    if (at && time) {
      time.textContent = at.toLocaleTimeString(doc.documentElement.lang === 'es' ? 'es-MX' : undefined, { hour: 'numeric', minute: '2-digit' });
      time.setAttribute('datetime', at.toISOString());
    } else {
      // Past the hour: today's is late or was not made. Promise nothing.
      note.textContent = doc.documentElement.lang === 'es' ? 'Esta es la edición más reciente; la de hoy todavía no sale.' : "This is the latest edition; today's is not out yet.";
    }
    note.hidden = false;
  }
  dropBrokenImages(doc, '.ed-image img', 'figure');
  if (doc.defaultView) installAlertOffer(doc, doc.defaultView);
  const end = doc.querySelector('[data-edition-end]');
  const date = doc.querySelector<HTMLElement>('[data-edition-date]')?.dataset.editionDate;
  if (!end || !date || typeof IntersectionObserver === 'undefined') return;
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    trackEvent('edition_finished', { edition: date });
  }, { threshold: 0.2 });
  seen.observe(end);
}
