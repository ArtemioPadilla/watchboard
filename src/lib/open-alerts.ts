/**
 * open-alerts.ts — how any part of a page opens the alerts panel on a topic,
 * or on the daily edition (`EDITION_ALERT`). The topic waits on <html> until the panel takes it, so a press made before
 * its island was ready is not lost.
 */
export const OPEN_ALERTS_EVENT = 'watchboard:open-alerts';

export function openAlerts(topic: string): void {
  document.documentElement.dataset.openAlerts = topic;
  window.dispatchEvent(new Event(OPEN_ALERTS_EVENT));
}

export function takePendingAlerts(): string | undefined {
  const topic = document.documentElement.dataset.openAlerts;
  delete document.documentElement.dataset.openAlerts;
  return topic || undefined;
}
