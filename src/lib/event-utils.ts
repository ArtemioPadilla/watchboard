/** Shared helpers for event display across mobile components. */
import { t, tf, type Locale } from '../i18n/translations';
import { ago } from './ago';

/** Map event type to its accent CSS variable. */
export function eventTypeColor(type: string): string {
  if (type === 'strike' || type === 'attack') return 'var(--accent-red)';
  if (type === 'retaliation' || type === 'response') return 'var(--accent-amber)';
  if (type === 'diplomatic' || type === 'politics') return 'var(--accent-blue)';
  if (type === 'ceasefire' || type === 'peace') return 'var(--accent-green)';
  return 'var(--border-light)';
}

/**
 * Human-readable relative time from an ISO date string, in the page's
 * language ("4h ago", "hace 4 h", "ayer"); src/lib/ago.ts.
 */
export function relativeTime(dateStr: string, locale: Locale = 'en', now: number = Date.now()): string {
  const a = ago(new Date(dateStr).getTime(), now);
  if (a.unit === 'yesterday') return t('time.yesterday', locale);
  return tf(a.unit === 'minutes' ? 'time.agoMinutes' : a.unit === 'hours' ? 'time.agoHours' : 'time.agoDays', locale, { n: a.n });
}
