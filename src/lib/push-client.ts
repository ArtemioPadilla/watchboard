/**
 * Client-side push notification utilities.
 * Handles subscription lifecycle with the service worker and backend API.
 */

import { trackEvent } from './analytics';
import { editionCategoriesOf } from './edition-alerts';

const API_BASE = 'https://push.watchboard.dev';
const PUSH_PREFS_KEY = 'watchboard-push-prefs';
/** Fired when what this browser is subscribed to changes, for the parts of a page that say so. */
export const PUSH_CHANGED_EVENT = 'watchboard:push-changed';
const changed = (): void => { window.dispatchEvent(new Event(PUSH_CHANGED_EVENT)); };

export interface PushPrefs {
  endpoint: string;
  trackers: string[];
  categories: string[];
  /** Last time the subscription was known to be registered (ms). */
  checkedAt?: number;
}

/** How often a visit registers the subscription again. */
export const PUSH_CHECK_DAYS = 7;

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/** Check if push notifications are supported in this browser */
export function isPushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * An iPhone or iPad where the site can have alerts only from the Home Screen:
 * Safari there has no Push API in a tab (WebKit, iOS 16.4). Until 25 Dec 2026
 * the bell just did not show, and nobody with an iPhone could know why.
 */
export function needsHomeScreen(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { standalone?: boolean } = navigator): boolean {
  if (isPushSupported() || nav.standalone) return false;
  // An iPad says it is a Mac; a Mac has no touch screen.
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/** Get the VAPID public key from the server */
export async function getVapidPublicKey(): Promise<string> {
  const res = await fetch(`${API_BASE}/subscribe`);
  if (!res.ok) throw new Error('Failed to fetch VAPID key');
  const data = await res.json();
  return data.publicKey;
}

/** Get the current push subscription from the service worker */
export async function getCurrentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** Subscribe to push notifications for the given trackers */
export async function subscribeToPush(
  trackers: string[],
  categories: string[] = ['breaking', 'daily']
): Promise<PushSubscription> {
  // First of all, while the reader's press still counts: Safari and Firefox
  // ask only in answer to it, and waiting for the network could outlast it.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission denied');
  }

  const vapidPublicKey = await getVapidPublicKey();
  const reg = await navigator.serviceWorker.ready;

  // Subscribe with the push manager
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
  });

  // Register with our backend
  const res = await fetch(`${API_BASE}/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      trackers,
      categories,
    }),
  });

  if (!res.ok) {
    // Undo browser subscription if backend fails
    await subscription.unsubscribe();
    throw new Error('Failed to register subscription with server');
  }

  // Save prefs locally for offline viewing
  const prefs: PushPrefs = { endpoint: subscription.endpoint, trackers, categories, checkedAt: Date.now() };
  localStorage.setItem(PUSH_PREFS_KEY, JSON.stringify(prefs));
  trackEvent('push_subscribed', { trackers: trackers.length, edition: editionCategoriesOf(categories).length > 0 });
  changed();

  return subscription;
}

/**
 * A browser may drop or change a subscription by itself, and the Worker forgets
 * one its push service calls gone. The bell went on saying "Your alerts" and
 * none came. So a visit with alerts on checks: with no subscription, or with
 * another address, or once a week, it registers what the reader had chosen.
 * Permission is already given, so nothing is asked. Returns what it did.
 */
export async function keepSubscription(now = Date.now()): Promise<'off' | 'fine' | 'renewed' | 'failed'> {
  const prefs = getLocalPrefs();
  if (!prefs || !isPushSupported() || Notification.permission !== 'granted') return 'off';
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const due = now - (prefs.checkedAt ?? 0) > PUSH_CHECK_DAYS * 86_400_000;
    if (sub && sub.endpoint === prefs.endpoint && !due) return 'fine';
    sub ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(await getVapidPublicKey()) as BufferSource,
    });
    const res = await fetch(`${API_BASE}/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), trackers: prefs.trackers, categories: prefs.categories }),
    });
    if (!res.ok) return 'failed';
    localStorage.setItem(PUSH_PREFS_KEY, JSON.stringify({ ...prefs, endpoint: sub.endpoint, checkedAt: now }));
    return 'renewed';
  } catch {
    return 'failed';
  }
}

/** Unsubscribe from all push notifications */
export async function unsubscribeFromPush(): Promise<void> {
  const subscription = await getCurrentSubscription();
  if (!subscription) return;

  await fetch(`${API_BASE}/unsubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });

  await subscription.unsubscribe();
  localStorage.removeItem(PUSH_PREFS_KEY);
  changed();
}

/** Update tracker preferences for an existing subscription */
export async function updatePreferences(
  trackers: string[],
  categories?: string[]
): Promise<void> {
  const subscription = await getCurrentSubscription();
  if (!subscription) {
    throw new Error('No active subscription');
  }

  const body: Record<string, unknown> = { endpoint: subscription.endpoint, trackers };
  if (categories) body.categories = categories;

  const res = await fetch(`${API_BASE}/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error('Failed to update preferences');

  // Update local prefs
  const prefs = getLocalPrefs();
  if (prefs) {
    prefs.trackers = trackers;
    if (categories) prefs.categories = categories;
    localStorage.setItem(PUSH_PREFS_KEY, JSON.stringify(prefs));
  }
  changed();
}

/** Get locally cached preferences (works offline) */
export function getLocalPrefs(): PushPrefs | null {
  try {
    const raw = localStorage.getItem(PUSH_PREFS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
