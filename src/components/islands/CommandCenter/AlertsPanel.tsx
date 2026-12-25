import { useMemo, useRef, useState } from 'react';
import AlertsList, { type AlertFilter, type QuakeAlert } from '../shared/AlertsList';
import { useAlerts } from '../shared/useAlerts';
import { useLiveSource } from '../../../lib/use-live-source';
import { usgsUrl, parseUsgs, type Earthquake } from '../../../lib/geo-sources';
import FreshnessBadge from '../FreshnessBadge';
import { t } from '../../../i18n/translations';
import type { Locale } from '../../../i18n/translations';
import type { AlertEntry } from '../../../lib/alerts-file';
import { usePanelFocus } from '../shared/usePanelFocus';

interface Props {
  open: boolean;
  onClose: () => void;
  onSelectTracker: (slug: string) => void;
  onLocate?: (lat: number, lon: number, label: string) => void;
  locale: Locale;
  /** A topic's name in the page's language; none for a topic that is not on the map. */
  topicName: (slug: string) => string | undefined;
  auditHref: string;
}

/**
 * Homepage alerts panel (plan E3.H2): the light scan's actionable
 * decisions from the last 72 h with severity, filters and click-to-fly.
 * Earthquakes tab reads today's USGS M≥4.5 feed through live-source.
 */
export default function AlertsPanel({ open, onClose, onSelectTracker, onLocate, locale, topicName, auditHref }: Props) {
  const [filter, setFilter] = useState<AlertFilter>('all');
  const { entries, hours, generated, status, error } = useAlerts(open);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Focus the heading on open; give it back to the ⚠ toggle (or whatever
  // opened the panel) on close — A11Y-02.
  usePanelFocus(open, headingRef, '[data-testid="alerts-toggle"]');

  const today = new Date().toISOString().slice(0, 10);
  const quakeSpec = useMemo(() => ({
    key: `quakes:${today}:world:4.5`,
    url: usgsUrl(today, null, 4.5),
    ttlMs: 10 * 60_000,
    parse: async (res: Response) => parseUsgs(await res.json()),
    isEmpty: () => false,
  }), [today]);
  // Fetched whenever the panel is open (10-min TTL) so the chip count is right before the tab is picked.
  const quakesRes = useLiveSource<Earthquake[]>(quakeSpec, { enabled: open });
  const quakes: QuakeAlert[] = useMemo(() => (quakesRes.data ?? []).map(q => ({ id: q.id, mag: q.mag, place: q.place, time: q.time, lat: q.lat, lon: q.lon })), [quakesRes.data]);

  if (!open) return null;

  const handleSelect = (e: AlertEntry): boolean => {
    if (!e.tracker || topicName(e.tracker) === undefined) return false;
    onSelectTracker(e.tracker);
    return true;
  };

  return (
    <aside className="alerts-panel" role="dialog" aria-labelledby="alerts-panel-heading" data-testid="alerts-panel">
      <header className="alerts-header">
        <h2 id="alerts-panel-heading" className="alerts-heading" ref={headingRef} tabIndex={-1}>{t('alerts.title', locale)}</h2>
        <FreshnessBadge
          lastUpdated={generated ?? undefined}
          label={t('alerts.lastScan', locale)}
          freshHours={1}
          staleHours={6}
          locale={locale}
        />
        <button type="button" className="wb-pill wb-pill--icon" onClick={onClose} aria-label={t('alerts.close', locale)}>×</button>
      </header>
      {status === 'error' && (
        <div className="alerts-empty" data-testid="alerts-error">{t('alerts.unavailable', locale)}{error ? ` (${error})` : ''}</div>
      )}
      <AlertsList
        entries={entries}
        hours={hours}
        topicName={topicName}
        quakes={quakes}
        filter={filter}
        onFilter={setFilter}
        onSelect={handleSelect}
        onLocate={onLocate}
      />
      <footer className="alerts-footer">
        {t('alerts.asWritten', locale) && <p>{t('alerts.asWritten', locale)}</p>}
        <a href={auditHref}>{t('alerts.audit', locale)} →</a>
      </footer>
    </aside>
  );
}
