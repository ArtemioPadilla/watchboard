/**
 * alerts-bell-client.ts — the bell of every page (static/AlertsBell.astro).
 *
 * It is a plain button. The panel it opens is React, 112 KB with its texts,
 * and until 2026-12-22 every page brought it along for a panel most readers
 * never open: on a phone it took its turn before the picture of the day. Now
 * the first press asks for it (or the pointer that comes near).
 */
import { getLocalPrefs, isPushSupported, keepSubscription, needsHomeScreen, PUSH_CHANGED_EVENT } from './push-client';
import { OPEN_ALERTS_EVENT, openAlerts } from './open-alerts';

export type MountPanel = () => Promise<unknown>;

export function installAlertsBell(doc: Document, win: Window, mount: MountPanel): void {
  // One per menu: the 404 page has four, and only the hidden first one was drawn.
  const bells = [...doc.querySelectorAll<HTMLButtonElement>('button[data-alerts-bell]')];
  if (!bells.length) return;
  const supported = isPushSupported();
  // On an iPhone's Safari the panel explains the Home Screen step.
  if (!supported && !needsHomeScreen()) return;

  const draw = () => {
    const on = supported && Notification.permission === 'granted' && getLocalPrefs() !== null;
    for (const bell of bells) {
      const label = (on ? bell.dataset.on : bell.dataset.off) ?? '';
      bell.title = label;
      bell.setAttribute('aria-label', label);
      bell.toggleAttribute('data-subscribed', on);
    }
  };
  draw();
  for (const bell of bells) bell.hidden = false;
  win.addEventListener(PUSH_CHANGED_EVENT, draw);
  void keepSubscription();

  // Once it is in the page the panel listens by itself; one that could not be
  // fetched is asked for again by the next press.
  let panel: Promise<unknown> | undefined;
  const load = () => {
    panel ??= mount().catch(() => { panel = undefined; });
  };
  for (const bell of bells) {
    bell.addEventListener('pointerenter', load, { once: true });
    bell.addEventListener('focus', load, { once: true });
    bell.addEventListener('click', () => openAlerts());
  }
  // "Alerts" in the menu and the footer, shown only where the bell is.
  for (const item of doc.querySelectorAll<HTMLElement>('[data-needs-alerts]')) {
    item.hidden = false;
    item.querySelector('[data-open-alerts]')?.addEventListener('click', () => openAlerts());
  }
  win.addEventListener(OPEN_ALERTS_EVENT, load);
  if (doc.documentElement.dataset.openAlerts !== undefined) load();
}
