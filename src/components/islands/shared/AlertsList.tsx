import { useEffect, useMemo, useRef, useState } from 'react';
import { safeHref, type AlertEntry } from '../../../lib/alerts-file';
import { alertRows } from '../../../lib/alert-rows';
import { SEVERITY_COLORS, SEVERITY_ORDER, type AlertSeverity } from '../../../lib/alert-severity';
import { t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';

export type AlertFilter = 'all' | 'critical' | 'new_tracker' | 'quakes';

export interface QuakeAlert {
  id: string;
  mag: number;
  place: string;
  time: number;
  lat: number;
  lon: number;
}

interface Props {
  entries: AlertEntry[];
  quakes?: QuakeAlert[];
  filter: AlertFilter;
  onFilter: (f: AlertFilter) => void;
  /** Opens the topic of an alert; false when it has none here, and the alert's details open instead. */
  onSelect?: (entry: AlertEntry) => boolean;
  onLocate?: (lat: number, lon: number, label: string) => void;
  /** Hide the filter row (mobile tracker feed shows one tracker only). */
  compact?: boolean;
  now?: number;
  /** Hours the list reaches back, for the line that says there are none. */
  hours?: number;
  /** The reader-facing name of a topic; without one the topic is not named. */
  topicName?: (slug: string) => string | undefined;
}

export function timeAgo(iso: string | number, now: number, locale: string): string {
  const ms = now - (typeof iso === 'number' ? iso : Date.parse(iso));
  if (!Number.isFinite(ms) || ms < 0) return '';
  const m = Math.round(ms / 60_000);
  if (m < 1) return t('source.justNow', locale as never);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

const basePath = `${(import.meta.env.BASE_URL ?? '/').replace(/\/$/, '')}/`;

/** "detected 3 h ago": the age of our finding it, not of what happened. */
function seenAgo(ago: string, locale: string): string {
  return !ago || ago === t('source.justNow', locale as never) ? ago : t('alerts.seen', locale as never).replace('{ago}', ago);
}

function quakeSeverity(mag: number): AlertSeverity {
  if (mag >= 6) return 'critical';
  if (mag >= 5) return 'high';
  if (mag >= 4.5) return 'elevated';
  return 'low';
}

/**
 * Severity-coloured list of light-scan alerts (and optionally M≥4.5
 * earthquakes). The label is the score and the tier; nothing is invented.
 */
export default function AlertsList({ entries, quakes = [], filter, onFilter, onSelect, onLocate, compact = false, now = Date.now(), hours = 72, topicName }: Props) {
  const locale = useLocale();
  const [expanded, setExpanded] = useState<string | null>(null);
  // Ids seen at mount; anything that arrives later (5-min poll) is "new" and
  // gets a brief highlight so the reader notices the list changed.
  const seenRef = useRef<Set<string> | null>(null);
  const [newIds, setNewIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const ids = entries.map(e => e.id);
    if (seenRef.current === null) { seenRef.current = new Set(ids); return; }
    const fresh = ids.filter(id => !seenRef.current!.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) seenRef.current.add(id);
    setNewIds(prev => new Set([...prev, ...fresh]));
    const timer = setTimeout(() => setNewIds(prev => { const n = new Set(prev); for (const id of fresh) n.delete(id); return n; }), 4000);
    return () => clearTimeout(timer);
  }, [entries]);

  const visible = useMemo(() => {
    if (filter === 'quakes') return [];
    return alertRows(entries.filter(e => {
      if (filter === 'critical') return e.severity === 'critical';
      if (filter === 'new_tracker') return e.decision === 'new_tracker';
      return true;
    }));
  }, [entries, filter]);

  const filters: { id: AlertFilter; label: string; count: number }[] = [
    { id: 'all', label: t('alerts.filterAll', locale), count: entries.length },
    { id: 'critical', label: t('alerts.filterCritical', locale), count: entries.filter(e => e.severity === 'critical').length },
    { id: 'new_tracker', label: t('alerts.filterNewTracker', locale), count: entries.filter(e => e.decision === 'new_tracker').length },
    { id: 'quakes', label: t('alerts.filterQuakes', locale), count: quakes.length },
  ];

  return (
    <div className="alerts-list">
      {!compact && (
        <div className="alerts-filters" role="tablist">
          {filters.map(f => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              className="wb-pill alerts-filter"
              onClick={() => onFilter(f.id)}
            >
              {f.label}
              <span className="wb-count">{f.count}</span>
            </button>
          ))}
        </div>
      )}

      {filter === 'quakes' ? (
        quakes.length === 0 ? (
          <div className="alerts-empty">{t('alerts.noQuakes', locale)}</div>
        ) : (
          <ul className="alerts-items">
            {quakes.map(q => {
              const sev = quakeSeverity(q.mag);
              return (
                <li key={q.id} className="alerts-item">
                  <button type="button" className="alerts-item-main" onClick={() => onLocate?.(q.lat, q.lon, q.place)}>
                    <span className="alerts-sev" style={{ color: SEVERITY_COLORS[sev] }}>M{q.mag.toFixed(1)}</span>
                    <span className="alerts-title">{q.place}</span>
                    <span className="alerts-meta">USGS · {timeAgo(q.time, now, locale)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : visible.length === 0 ? (
        <div className="alerts-empty">{t('alerts.none', locale).replace('{h}', String(hours))}</div>
      ) : (
        <ul className="alerts-items">
          {visible.map(e => {
            const open = expanded === e.id;
            return (
              <li key={e.id} className={`alerts-item sev-${e.severity}${newIds.has(e.id) ? ' alerts-item-new' : ''}`} data-severity={e.severity} data-new={newIds.has(e.id) ? 'true' : undefined}>
                <button
                  type="button"
                  className="alerts-item-main"
                  onClick={() => {
                    if (!onSelect?.(e)) setExpanded(open ? null : e.id);
                  }}
                  aria-expanded={open}
                >
                  <span className="alerts-sev" style={{ color: SEVERITY_COLORS[e.severity] }}>
                    {t(`alerts.sev.${e.severity}` as never, locale)}
                  </span>
                  <span className="alerts-title">{e.title}</span>
                  <span className="alerts-meta">
                    {[
                      e.tracker ? topicName?.(e.tracker) : t('alerts.newTracker', locale),
                      e.source.replace(/^bsky:/, '@') + (e.sourceTier ? ` · T${e.sourceTier}` : ''),
                      seenAgo(timeAgo(e.timestamp, now, locale), locale),
                      e.repeats > 0 && tf('alerts.repeats', locale, { n: e.repeats }),
                    ].filter(Boolean).join(' · ')}
                  </span>
                </button>
                {e.eventPath && (
                  <a className="alerts-filed" href={`${basePath}${e.eventPath.replace(/^\//, '')}`} hrefLang={locale === 'en' ? undefined : 'en'}>
                    {t('alerts.filed', locale)}
                  </a>
                )}
                <div className="alerts-item-actions">
                  {e.geo && onLocate && (
                    <button type="button" className="alerts-action" title={t('alerts.locate', locale)} onClick={() => onLocate(e.geo!.lat, e.geo!.lon, e.geo!.place ?? e.title)}>
                      ◎
                    </button>
                  )}
                  {safeHref(e.url) && (
                    <a className="alerts-action" href={safeHref(e.url)} target="_blank" rel="noopener noreferrer" title={t('alerts.openSource', locale)} data-testid="alert-open-source">↗</a>
                  )}
                </div>
                {open && (
                  <div className="alerts-item-detail">
                    <span>{t('alerts.score', locale)}: {e.score.toFixed(2)}</span>
                    <span>{t('alerts.decision', locale)}: {e.decision}</span>
                    <span>{t('alerts.scan', locale)}: {e.scanType}</span>
                    <span>{e.feedOrigin}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export { SEVERITY_ORDER };
