/** Shared helpers for event display across mobile components. */
import { t, tf, type Locale } from '../i18n/translations';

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
 * language ("4h ago", "hace 4 h", "il y a 4 h", "há 4 h").
 */
export function relativeTime(dateStr: string, locale: Locale = 'en', now: number = Date.now()): string {
  const diff = now - new Date(dateStr).getTime();
  const hours = Math.floor(diff / 3600_000);
  if (hours < 1) return t('time.agoJustNow', locale);
  if (hours < 24) return tf('time.agoHours', locale, { n: hours });
  const days = Math.floor(hours / 24);
  return tf('time.agoDays', locale, { n: days });
}
