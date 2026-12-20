// src/components/islands/mobile/MobileFeedTab.tsx
import { useState, useRef, useCallback, useEffect } from 'react';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { tierClass, tierLabelShort } from '../../../lib/tier-utils';
import { haptic } from '../../../lib/haptic';
import { eventTypeColor, relativeTime } from '../../../lib/event-utils';
import { t, formatShortDate, type Locale } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import AlertsList from '../shared/AlertsList';
import { useAlerts } from '../shared/useAlerts';
import { firstThumbnail, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';
import { eventTypeBadge } from '../../../lib/ontology/event-types';
import { englishLookup, fallbackLang } from '../../../lib/fallback-lang';
import type { PayloadEnglishFallback } from '../../../lib/tracker-data-payload';
import { eventPermalink } from '../../../lib/event-slug';
import { methodologyPath } from '../../../lib/ai-disclosure';

const BASE: string = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';

interface Props {
  heroSubtitle: string;
  events: FlatEvent[];
  /** Filters the light-scan alert feed to this tracker (E3). */
  trackerSlug?: string;
  /** English events on a localized page get lang="en" (fallback-lang.ts; audit round 2, #3). */
  englishFallback?: PayloadEnglishFallback;
  allEnglish?: boolean;
}

const PULL_TRIGGER = 80;

function formatDate(iso: string, locale: Locale = 'en'): string {
  return formatShortDate(iso, locale);
}

export default function MobileFeedTab({ heroSubtitle, events, trackerSlug, englishFallback, allEnglish = false }: Props) {
  const locale = useLocale();
  const english = englishLookup(englishFallback, allEnglish);
  const alerts = useAlerts(!!trackerSlug, trackerSlug ?? null);
  const [selectedEvent, setSelectedEvent] = useState<FlatEvent | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);

  // ── Pull-to-refresh (#2) — C1 fix: use ref for pull distance ──
  const [pullY, setPullY] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullStartRef = useRef<number | null>(null);
  const pullYRef = useRef(0);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // I5 fix: clean up reload timer on unmount
  useEffect(() => {
    return () => { if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current); };
  }, []);

  // I2 fix: stopPropagation when pull activates so parent swipe handler doesn't also fire
  const handlePullStart = useCallback((e: React.TouchEvent) => {
    const scrollParent = (e.currentTarget as HTMLElement).closest('.mtab-content');
    if (scrollParent && scrollParent.scrollTop <= 0) {
      pullStartRef.current = e.touches[0].clientY;
      e.stopPropagation();
    }
  }, []);

  const handlePullMove = useCallback((e: React.TouchEvent) => {
    if (pullStartRef.current === null || refreshing) return;
    const dy = e.touches[0].clientY - pullStartRef.current;
    if (dy > 0) {
      const damped = Math.min(dy * 0.5, 100);
      pullYRef.current = damped;
      setPullY(damped);
      e.stopPropagation();
    }
  }, [refreshing]);

  // C1 fix: read pullYRef.current instead of stale pullY state
  const handlePullEnd = useCallback(() => {
    if (pullYRef.current >= PULL_TRIGGER * 0.5 && !refreshing) {
      setRefreshing(true);
      haptic(20);
      reloadTimerRef.current = setTimeout(() => window.location.reload(), 600);
    } else {
      setPullY(0);
    }
    pullYRef.current = 0;
    pullStartRef.current = null;
  }, [refreshing]);

  // ── C2 fix: body scroll lock + Escape key for bottom sheet ──
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selectedEvent) return;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedEvent(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    // Auto-focus the sheet for keyboard users
    sheetRef.current?.focus();
    return () => {
      document.body.style.overflow = '';
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedEvent]);

  // ── Group events by date ──
  const grouped = events
    .slice()
    .sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate))
    .reduce<Record<string, FlatEvent[]>>((acc, ev) => {
      const key = ev.resolvedDate;
      if (!acc[key]) acc[key] = [];
      acc[key].push(ev);
      return acc;
    }, {});

  const sortedDates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));

  function handleEventTap(ev: FlatEvent) {
    setSelectedEvent(prev => (prev?.id === ev.id ? null : ev));
    haptic();
  }

  return (
    <div
      className="mtab-feed"
      onTouchStart={handlePullStart}
      onTouchMove={handlePullMove}
      onTouchEnd={handlePullEnd}
    >
      {/* Pull-to-refresh indicator */}
      {(pullY > 0 || refreshing) && (
        <div
          className={`mtab-pull-indicator ${refreshing ? 'mtab-pull-refreshing' : ''}`}
          style={{ height: refreshing ? 40 : pullY }}
        >
          {refreshing ? (
            <div className="mtab-pull-spinner" />
          ) : (
            <span className="mtab-pull-arrow" style={{
              transform: `rotate(${pullY >= PULL_TRIGGER * 0.5 ? 180 : 0}deg)`,
            }}>
              ↓
            </span>
          )}
          <span className="mtab-pull-text">
            {refreshing ? t('feed.refreshing', locale) : pullY >= PULL_TRIGGER * 0.5 ? t('feed.releaseToRefresh', locale) : t('feed.pullToRefresh', locale)}
          </span>
        </div>
      )}

      <div className="mtab-brief">
        <div className="mtab-brief-label">{t('feed.situationBrief', locale)}</div>
        <p className="mtab-brief-text">{heroSubtitle}</p>
      </div>

      {/* Alerts arrive at runtime (~1.2 s on a phone). Inserting the list above
          the brief pushed the whole feed down (CLS 0.29 on gaza-war, 0.30 on
          iran-conflict, audit 2026-12-19). The slot is now one line of fixed
          height below the brief, present from the server render on, whose text
          changes in place; the list opens only on a tap, and a shift that
          follows input does not count. */}
      {trackerSlug && (
        <section className="mtab-alerts" aria-label={t('alerts.forTracker', locale)} data-testid="mtab-alerts">
          <div className="mtab-alerts-slot">
            {alerts.entries.length > 0 ? (
              <button
                type="button"
                className="mtab-alerts-toggle"
                aria-expanded={alertsOpen}
                aria-controls="mtab-alerts-list"
                onClick={() => setAlertsOpen(o => !o)}
              >
                <span className="mtab-alerts-title">⚠ {t('alerts.forTracker', locale)} · {alerts.entries.length}</span>
                <span className="mtab-alerts-action">{alertsOpen ? t('alerts.hide', locale) : t('alerts.show', locale)}</span>
              </button>
            ) : (
              <span className="mtab-alerts-status">
                {alerts.status === 'loading' || alerts.status === 'idle' ? t('alerts.checking', locale) : t('alerts.none', locale)}
              </span>
            )}
          </div>
          {alertsOpen && alerts.entries.length > 0 && (
            <div id="mtab-alerts-list">
              <AlertsList entries={alerts.entries} filter="all" onFilter={() => {}} compact />
            </div>
          )}
        </section>
      )}

      {sortedDates.map(date => {
        const dayEvents = grouped[date];
        return (
          <div key={date} className="mtab-feed-day">
            <div className="mtab-feed-date">
              {formatDate(date, locale)}
              <span className="mtab-feed-count">
                {dayEvents.length} {dayEvents.length !== 1 ? t('feed.events', locale) : t('feed.event', locale)}
              </span>
            </div>
            {dayEvents.map(ev => (
              <FeedEventCard locale={locale} key={ev.id} event={ev} onTap={handleEventTap} lang={fallbackLang(locale, english.event(ev.id))} />
            ))}
          </div>
        );
      })}

      {sortedDates.length === 0 && (
        <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
          {t('feed.noEvents', locale)}
        </p>
      )}

      {/* Bottom sheet overlay (#3) — C2 fix: dialog role, aria, focus, scroll lock */}
      {selectedEvent && (
        <div className="mtab-sheet-backdrop" onClick={() => setSelectedEvent(null)}>
          <div
            ref={sheetRef}
            className="mtab-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mtab-sheet-title"
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
          >
            <div className="mtab-sheet-handle" />
            <div className="mtab-sheet-header">
              <span
                className="mtab-sheet-type"
                style={{ color: eventTypeColor(selectedEvent.type) }}
              >
                {selectedEvent.type}
              </span>
              <button
                className="mtab-sheet-close"
                onClick={() => setSelectedEvent(null)}
                aria-label={t('feed.closeEventDetails', locale)}
              >
                ✕
              </button>
            </div>
            <h3 id="mtab-sheet-title" className="mtab-sheet-title">{selectedEvent.title}</h3>
            <div className="mtab-sheet-date" suppressHydrationWarning>
              {formatDate(selectedEvent.resolvedDate, locale)} · {relativeTime(selectedEvent.resolvedDate, locale)}
            </div>
            {selectedEvent.detail && (
              <p className="mtab-sheet-body">{selectedEvent.detail}</p>
            )}
            {selectedEvent.sources && selectedEvent.sources.length > 0 && (
              <div className="mtab-sheet-sources">
                <div className="mtab-sheet-sources-label">{t('feed.sources', locale)}</div>
                <div className="mtab-event-sources">
                  {selectedEvent.sources.map((src, i) => (
                    src.url ? (
                      <a
                        key={i}
                        href={src.url}
                        className={`source-chip ${tierClass(src.tier)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {tierLabelShort(src.tier)} {src.name}
                      </a>
                    ) : (
                      <span
                        key={i}
                        className={`source-chip ${tierClass(src.tier)}`}
                      >
                        {tierLabelShort(src.tier)} {src.name}
                      </span>
                    )
                  ))}
                </div>
                {/* The chips say T1–T4 and nothing on the phone explained them (audit round 3). */}
                <p className="mtab-tier-legend">
                  {t('feed.tierLegend', locale)}{' '}
                  <a href={methodologyPath(locale === 'es' ? 'es' : 'en', BASE)}>{t('feed.tierLegendLink', locale)}</a>
                </p>
              </div>
            )}
            {trackerSlug && (
              <a className="mtab-sheet-permalink" href={eventPermalink(trackerSlug, selectedEvent.resolvedDate, selectedEvent.id, BASE)}>
                {t('feed.eventPage', locale)} →
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FeedEventCard({ event: ev, onTap, locale, lang }: { event: FlatEvent; onTap: (ev: FlatEvent) => void; locale: Locale; lang?: string }) {
  const thumb = firstThumbnail(ev.media, { width: SMALL_THUMB_WIDTH })?.thumbnail;
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <button
      className="mtab-event-card"
      style={{ borderLeftColor: eventTypeColor(ev.type) }}
      onClick={() => onTap(ev)}
      // No aria-label: it hid the type and time the card shows, which made
      // every card a label-content-name-mismatch (1,108 on the mobile
      // tracker page, A11Y-06). The name comes from the content.
    >
      <div className="mtab-event-card-row">
        {thumb && !imgFailed ? (
          <img
            className="mtab-event-thumb"
            src={thumb}
            // Decorative here: the title is the next thing in the card.
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div
            className="mtab-event-thumb-fallback"
            style={{ borderColor: eventTypeColor(ev.type) }}
          >
            <span className="mtab-event-thumb-icon">{ev.type.charAt(0).toUpperCase()}</span>
          </div>
        )}
        <div className="mtab-event-card-content">
          <div className="mtab-event-header">
            {(() => {
              // ON-01: normalised group label in the page's language; the raw type stays in the tooltip.
              const badge = eventTypeBadge(ev.type, locale);
              return (
                <span className="mtab-event-type" title={badge.title} data-type-id={badge.id}>
                  {badge.text}
                </span>
              );
            })()}
            <span className="mtab-event-time" suppressHydrationWarning>
              {relativeTime(ev.resolvedDate, locale)}
            </span>
          </div>
          <div className="mtab-event-title" lang={lang}>{ev.title}</div>
        </div>
      </div>
    </button>
  );
}
