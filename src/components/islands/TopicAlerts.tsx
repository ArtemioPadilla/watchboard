import { useState } from 'react';
import AlertsList from './shared/AlertsList';
import { useAlerts } from './shared/useAlerts';
import { t, type Locale } from '../../i18n/translations';

/**
 * The keyword scan's automated alerts about this topic, in the last 72 hours.
 *
 * They arrive at runtime. The slot is one line of fixed height, there from the
 * server render on, whose text changes in place; the list opens only on a
 * press (inserting it moved the whole phone feed: CLS 0.29, audit 2026-12-19).
 *
 * With none, the slot stays and says nothing: that our keyword scan sent no
 * alert is no news about the topic, and it read as a denial right under two
 * armed attacks of the day before (Colombia, 24 Dec 2026). A story that ended
 * (`closed`) rarely has any, so there the line appears only when there is one.
 */
export default function TopicAlerts({ trackerSlug, locale = 'en', closed = false }: { trackerSlug: string; locale?: Locale; closed?: boolean }) {
  const alerts = useAlerts(true, trackerSlug);
  const [open, setOpen] = useState(false);
  const n = alerts.entries.length;
  if (closed && n === 0) return null;
  if (n === 0 && alerts.status !== 'loading' && alerts.status !== 'idle') {
    return <div className="topic-alerts" data-pagefind-ignore="" data-testid="topic-alerts-none"><span className="topic-alerts-status" /></div>;
  }
  return (
    <section className="topic-alerts" data-pagefind-ignore="" aria-label={t('alerts.forTracker', locale)} data-testid="topic-alerts">
      {n > 0 ? (
        <button type="button" className="topic-alerts-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="topic-alerts-title">{t('alerts.forTracker', locale)} · {n}</span>
          <span className="topic-alerts-action">{t(open ? 'alerts.hide' : 'alerts.show', locale)}</span>
        </button>
      ) : (
        <span className="topic-alerts-status">
          {t('alerts.checking', locale)}
        </span>
      )}
      {open && n > 0 && <div className="topic-alerts-list"><AlertsList entries={alerts.entries} filter="all" onFilter={() => {}} compact /></div>}
    </section>
  );
}
