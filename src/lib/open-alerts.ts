/**
 * open-alerts.ts — how any part of a page opens the alerts panel: on a topic,
 * on the daily edition (`EDITION_ALERT`), or on nothing in particular (the
 * bell). The request waits on <html> until the panel takes it, because the
 * panel's code is only asked for by the first press (alerts-bell-client.ts).
 */
export const OPEN_ALERTS_EVENT = 'watchboard:open-alerts';

export function openAlerts(topic = ''): void {
  document.documentElement.dataset.openAlerts = topic;
  window.dispatchEvent(new Event(OPEN_ALERTS_EVENT));
}

/** What the panel was asked for ('' = nothing in particular), or undefined when nobody asked. */
export function takePendingAlerts(): string | undefined {
  const topic = document.documentElement.dataset.openAlerts;
  delete document.documentElement.dataset.openAlerts;
  return topic;
}
