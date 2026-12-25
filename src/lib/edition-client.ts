/**
 * edition-client.ts — the little the edition page does in the browser: offer
 * an alert for the next one and count that the reader reached the end. The page
 * reads whole without it; the note of a late edition is edition-stale.ts.
 */
import { trackEvent } from './analytics';
import { dropBrokenImages } from './drop-broken-images';
import { EDITION_ALERT, editionCategoriesOf } from './edition-alerts';
import { canAlert } from './follow-client';
import { openAlerts } from './open-alerts';
import { getLocalPrefs, PUSH_CHANGED_EVENT } from './push-client';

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

export function installEditionPage(doc: Document): void {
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
