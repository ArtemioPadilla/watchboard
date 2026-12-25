import { useEffect, useState } from 'react';
import { type Locale, t, tf } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import { ago, overdueHours } from '../../lib/ago';
import { dataDate } from '../../lib/kpi-freshness';

/**
 * "Updated X ago" pill with tier-colored staleness states. Used in the page
 * Header (replaces a vanilla-JS span that did the same thing) and on the
 * /breaking-news-audit/ page to surface "Last scan: …" prominently.
 *
 * Strings, thresholds, and class hooks intentionally match the previous
 * vanilla implementation (`.freshness-indicator`, `.freshness-text`, `.fresh`,
 * `.stale` — styled in `src/styles/global.css`) so the existing CSS keeps
 * working without an island-specific stylesheet.
 *
 * "Updated 5 min / 3h ago", "yesterday" or "2 days ago" by the reader's
 * calendar (src/lib/ago.ts); at `staleHours` and past it, also "— Data may be
 * outdated" (amber); "Last update time unknown" without a date.
 */

interface Props {
  /** ISO 8601 timestamp. Undefined / unparseable → "Last update time unknown". */
  lastUpdated?: string;
  /** Hours under which the badge renders fresh (green). Default 12. */
  freshHours?: number;
  /** Hours at or above which the badge renders stale (amber + warning). Default: a topic reviewed daily. */
  staleHours?: number;
  /** Optional label override. Defaults to nothing — the component renders only "Updated …". */
  label?: string;
  /** Locale override; falls back to the SSR-safe `useLocale()` hook (the
   *  page's URL locale). Pass it from server-rendered pages so the first
   *  paint is already in the page's language. */
  locale?: Locale;
  /** The topic is closed (historical, or past its end date): say when it was
   *  last reviewed, with the year, and never warn that it may be outdated. */
  closed?: boolean;
  /** Extra class names appended to the root `.freshness-indicator`. */
  className?: string;
}

type Tier = 'fresh' | 'neutral' | 'stale' | 'unknown';

export function classifyFreshness(diffMs: number, freshMs: number, staleMs: number): Tier {
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'unknown';
  // Boundary inclusivity per the spec: < 12h is fresh; the stale bound is inclusive; everything between is neutral.
  if (diffMs < freshMs) return 'fresh';
  if (diffMs >= staleMs) return 'stale';
  return 'neutral';
}

export function formatAgo(then: number, now: number, locale: Locale = 'en'): string {
  const a = ago(then, now);
  if (a.unit === 'yesterday') return t('freshness.yesterday', locale);
  return tf(`freshness.${a.unit}`, locale, { n: a.n });
}

/** "Updated X ago", plus the outdated warning when the tier is stale. */
export function freshnessText(then: number, now: number, tier: Tier, locale: Locale = 'en'): string {
  const base = formatAgo(then, now, locale);
  return tier === 'stale' ? `${base} — ${t('freshness.outdated', locale)}` : base;
}

const INTL_LOCALE: Record<Locale, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

/** Static SSR text — used until the first useEffect tick on the client. */
export function staticUpdatedText(lastUpdated: string, locale: Locale = 'en'): string {
  const parsed = new Date(lastUpdated);
  if (Number.isNaN(parsed.getTime())) return '';
  const date = parsed.toLocaleDateString(INTL_LOCALE[locale] ?? 'en-US', { month: 'short', day: 'numeric' });
  return tf('freshness.date', locale, { date });
}

/** "Reviewed Oct 15, 2026": the same on the server and in the browser. */
export function closedText(lastUpdated: string, locale: Locale = 'en'): string {
  return tf('freshness.closed', locale, { date: dataDate(lastUpdated, locale) ?? '' });
}

export default function FreshnessBadge({
  lastUpdated,
  freshHours = 12,
  staleHours = overdueHours(),
  label,
  locale,
  closed = false,
  className,
}: Props) {
  const [now, setNow] = useState<number | null>(null);
  const detectedLocale = useLocale();

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const effectiveLocale = locale ?? detectedLocale;
  const unknownText = t('freshness.unknown', effectiveLocale);

  const ts = lastUpdated ? Date.parse(lastUpdated) : NaN;
  const validTs = Number.isFinite(ts);

  if (closed && validTs) {
    return (
      <span className={joinClasses('freshness-indicator', className)} title={lastUpdated}>
        <span className="freshness-text">{closedText(lastUpdated!, effectiveLocale)}</span>
      </span>
    );
  }

  // First render (server + first client paint): emit a stable static string so
  // SSR HTML matches the first client render byte-for-byte (avoids React #418).
  if (now === null) {
    if (!lastUpdated || !validTs) {
      return (
        <span
          className={joinClasses('freshness-indicator', 'stale', className)}
          role="status"
          aria-live="polite"
          title={lastUpdated}
        >
          {label && <span className="freshness-label">{label}{' '}</span>}
          <span className="freshness-text">{unknownText}</span>
        </span>
      );
    }
    return (
      <span
        className={joinClasses('freshness-indicator', className)}
        role="status"
        aria-live="polite"
        title={lastUpdated}
        suppressHydrationWarning
      >
        {label && <span className="freshness-label">{label}{' '}</span>}
        <span className="freshness-text" suppressHydrationWarning>
          {staticUpdatedText(lastUpdated, effectiveLocale)}
        </span>
      </span>
    );
  }

  if (!lastUpdated || !validTs) {
    return (
      <span
        className={joinClasses('freshness-indicator', 'stale', className)}
        role="status"
        aria-live="polite"
        title={lastUpdated}
      >
        {label && <span className="freshness-label">{label}{' '}</span>}
        <span className="freshness-text">{unknownText}</span>
      </span>
    );
  }

  const diffMs = now - ts;
  const freshMs = freshHours * 3_600_000;
  const staleMs = staleHours * 3_600_000;
  const tier = classifyFreshness(diffMs, freshMs, staleMs);
  const text = freshnessText(ts, now, tier, effectiveLocale);

  const tierClass =
    tier === 'fresh' ? 'fresh' :
    tier === 'stale' ? 'stale' :
    tier === 'unknown' ? 'stale' :
    null;

  return (
    <span
      className={joinClasses('freshness-indicator', tierClass, className)}
      role="status"
      aria-live="polite"
      title={lastUpdated}
    >
      {label && <span className="freshness-label">{label}{' '}</span>}
      <span className="freshness-text">{text}</span>
    </span>
  );
}

function joinClasses(...parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
