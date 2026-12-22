/**
 * mount-alerts.ts — puts the alerts panel in a page that has only its bell.
 * Not an Astro island: those bring React with the page, and this one comes
 * with the first press (src/lib/alerts-bell-client.ts).
 */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { localeFromPathname } from '../../i18n/locales';

export async function mountAlerts(): Promise<void> {
  if (import.meta.env.DEV) {
    // The dev server's refresh code expects what Astro adds with a page's first island; this page may have none.
    const w = window as unknown as { $RefreshReg$?: unknown; $RefreshSig$?: unknown };
    w.$RefreshReg$ ??= () => {};
    w.$RefreshSig$ ??= () => (type: unknown) => type;
  }
  const { default: Panel } = await import('./PushSubscriptionManager');
  const host = document.body.appendChild(document.createElement('div'));
  createRoot(host).render(createElement(Panel, { locale: localeFromPathname(window.location.pathname) }));
}
