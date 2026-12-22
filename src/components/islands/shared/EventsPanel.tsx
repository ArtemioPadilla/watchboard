import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { usableMedia, sizedThumbnail, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';
import { eventGroupColor, weaponColorHex } from '../../../lib/map-style';
import { eventTypeBadge, eventTypeGroupId } from '../../../lib/ontology/event-types';
import { eventsInWindow, type TimeWindow } from '../../../lib/time-window';
import { formatDate, formatDateRange } from '../../../lib/timeline-bar-utils';
import { t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';

/**
 * The events panel of the 2D map and of the globe (plan F5). They were two
 * copies that had drifted apart: the map's showed four fixed event types in
 * English and every other one grey, both listed only the window's last day,
 * and a card opened only on a mouse click. One component now, styled by the
 * prefix of each view's existing classes (`map-events-*`, `globe-events-*`).
 *
 * - Lists the whole time window, newest day first, under day headings
 *   (`eventsInWindow`, at most EVENTS_LIST_MAX with a count of the rest).
 * - Each card opens from a real button (`aria-expanded`); opening one whose
 *   event has a map point selects it (`onLocate`).
 * - Opening the panel moves focus to its heading, closing it puts focus back
 *   on the toggle, and Escape closes it.
 */
interface Props {
  events: FlatEvent[];
  window: TimeWindow;
  isOpen: boolean;
  onToggle: () => void;
  variant: 'map' | 'globe';
  /** The event the globe's cinematic mode or a `?event=` link is on: opened and scrolled to. */
  activeEventId?: string | null;
  /** Events with a map point of the same id: opening one selects it (audit F1). */
  locatableIds?: ReadonlySet<string>;
  onLocate?: (eventId: string) => void;
}

const POLE_LABELS: Record<string, string> = {
  western: 'W',
  middle_eastern: 'ME',
  eastern: 'E',
  international: 'I',
};

const CONFIDENCE_COLORS: Record<string, string> = {
  high: '#2ecc71',
  medium: '#f39c12',
  low: '#e74c3c',
};

export default function EventsPanel({ events, window: win, isOpen, onToggle, variant, activeEventId, locatableIds, onLocate }: Props) {
  const p = variant;
  const locale = useLocale();
  const uid = useId();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(isOpen);

  const list = useMemo(() => eventsInWindow(events, win), [events, win.start, win.end]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus follows the panel the reader opened or closed; never on page load.
  useEffect(() => {
    if (isOpen && !wasOpen.current) headingRef.current?.focus({ preventScroll: true });
    if (!isOpen && wasOpen.current) {
      const now = document.activeElement;
      if (!now || now === document.body) toggleRef.current?.focus({ preventScroll: true });
    }
    wasOpen.current = isOpen;
  }, [isOpen]);

  // The cinematic mode or a shared link highlights an event: open it.
  useEffect(() => {
    if (activeEventId) setExpandedId(activeEventId);
  }, [activeEventId]);
  useEffect(() => {
    if (isOpen && activeEventId && activeRef.current) {
      activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeEventId, isOpen]);

  const toggleCard = (ev: FlatEvent) => {
    const opening = expandedId !== ev.id;
    setExpandedId(opening ? ev.id : null);
    if (opening && onLocate && locatableIds?.has(ev.id)) onLocate(ev.id);
  };

  if (!isOpen) {
    // Named by its text (visible on the globe, hidden on the map), never an
    // aria-label: the name must contain what is on screen (axe
    // label-content-name-mismatch, A11Y-06).
    return (
      <button
        ref={toggleRef}
        type="button"
        className={`${p}-events-toggle`}
        onClick={onToggle}
        aria-expanded={false}
        data-testid={p === 'globe' ? 'globe-intel-toggle' : 'map-events-toggle'}
      >
        <span className={`${p}-events-toggle-icon`} aria-hidden="true">&#9776;</span>
        {p === 'globe'
          ? <span className="globe-events-toggle-label">{t('globe.intel', locale)}</span>
          : <span className="sr-only">{t('a11y.openEventsPanel', locale)}</span>}
        {list.total > 0 && (
          <span className={`${p}-events-toggle-badge`}>{list.total}</span>
        )}
      </button>
    );
  }

  const confidenceKey = (c: NonNullable<FlatEvent['confidence']>) => `confidence.${c}` as const;

  return (
    <section
      className={`${p}-events-panel`}
      aria-labelledby={`${uid}-title`}
      data-testid="events-panel"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onToggle();
        }
      }}
    >
      <div className={`${p}-events-header`}>
        <div>
          <h2 id={`${uid}-title`} ref={headingRef} tabIndex={-1} className={`${p}-events-title`}>
            {t('globe.intelFeed', locale)}
          </h2>
          <div className={`${p}-events-date`}>
            {formatDateRange(win.start, win.end, locale)}
          </div>
        </div>
        <button type="button" className={`${p}-events-close`} onClick={onToggle} aria-label={t('a11y.closeEventsPanel', locale)}>
          &times;
        </button>
      </div>

      <div className={`${p}-events-list`}>
        {list.total === 0 ? (
          <div className={`${p}-events-empty`}>{t('globe.noEvents', locale)}</div>
        ) : (
          list.days.map(day => (
            <Fragment key={day.day}>
              {list.days.length > 1 && (
                <h3 className={`${p}-events-day`}>{formatDate(day.day, locale)}</h3>
              )}
              {day.events.map(ev => {
                const isExpanded = expandedId === ev.id;
                const isActive = activeEventId === ev.id;
                const detailId = `${uid}-ev-${ev.id}`;
                const badge = eventTypeBadge(ev.type, locale);
                const media = usableMedia(ev.media);
                return (
                  <div
                    key={ev.id}
                    ref={isActive ? activeRef : undefined}
                    className={`${p}-event-card${isActive ? ' cinematic-highlight' : ''}`}
                  >
                    <div
                      className={`${p}-event-card-header`}
                      // The whole header opens the card for a pointer; the
                      // title's button is the keyboard's way in.
                      onClick={e => { if (!(e.target as Element).closest('button, a')) toggleCard(ev); }}
                      style={ev.confidence === 'low' ? { opacity: 0.6 } : undefined}
                    >
                      <span
                        className={`${p}-event-type-badge`}
                        style={{ color: eventGroupColor(eventTypeGroupId(ev.type)) }}
                        title={badge.title}
                        data-type-id={badge.id}
                      >
                        {badge.text}
                      </span>
                      {ev.confidence && (
                        <span
                          className={`${p}-event-confidence-dot`}
                          style={{ background: CONFIDENCE_COLORS[ev.confidence] || '#888' }}
                          title={`${t('selection.confidence', locale)}: ${t(confidenceKey(ev.confidence), locale)}`}
                        />
                      )}
                      <h4 className={`${p}-event-title`}>
                        <button
                          type="button"
                          className={`${p}-event-toggle`}
                          aria-expanded={isExpanded}
                          aria-controls={isExpanded ? detailId : undefined}
                          onClick={() => toggleCard(ev)}
                        >
                          {ev.title}
                        </button>
                      </h4>
                      {ev.weaponTypes && ev.weaponTypes.length > 0 && (
                        <span className={`${p}-event-weapon-badges`}>
                          {ev.weaponTypes.map(wt => (
                            <span
                              key={wt}
                              className={`${p}-event-weapon-badge`}
                              style={{ color: weaponColorHex(wt), borderColor: weaponColorHex(wt) }}
                            >
                              {wt.toUpperCase()}
                            </span>
                          ))}
                        </span>
                      )}
                      <span className={`${p}-event-expand`} aria-hidden="true">{isExpanded ? '\u2212' : '+'}</span>
                    </div>

                    {isExpanded && (
                      <div id={detailId} className={`${p}-event-detail`}>
                        <p className={`${p}-event-body`}>{ev.detail}</p>

                        <div className={`${p}-event-sources`}>
                          {ev.sources.map((src, i) => (
                            <span key={i} className={`source-chip t${src.tier}`}>
                              {src.url ? (
                                <a href={src.url} target="_blank" rel="noopener noreferrer">{src.name}</a>
                              ) : (
                                src.name
                              )}
                              <span className={`${p}-event-tier`}>T{src.tier}</span>
                              {src.pole && (
                                <span className={`${p}-event-pole`}>{POLE_LABELS[src.pole] || src.pole}</span>
                              )}
                            </span>
                          ))}
                        </div>

                        {media.length > 0 && (
                          <div className={`${p}-event-media`}>
                            {media.map((m, i) => (
                              <a key={i} href={m.url} target="_blank" rel="noopener noreferrer" className={`${p}-event-media-link`}>
                                {m.thumbnail ? (
                                  <span style={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
                                    <img
                                      src={sizedThumbnail(m.thumbnail, SMALL_THUMB_WIDTH)}
                                      alt={m.caption || ''}
                                      className={`${p}-event-thumb`}
                                      width={60}
                                      height={p === 'globe' ? 60 : 40}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                    />
                                    {m.type === 'video' && (
                                      <span
                                        style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: '1.6rem', textShadow: '0 1px 4px rgba(0,0,0,0.8)', background: 'rgba(0,0,0,0.18)', pointerEvents: 'none' }}
                                        aria-hidden="true"
                                      >
                                        &#9654;
                                      </span>
                                    )}
                                  </span>
                                ) : m.type === 'video' ? (
                                  <span className={`${p}-event-video-icon`}>&#9654; {t('events.video', locale)}</span>
                                ) : (
                                  <span className={`${p}-event-article-icon`}>&#128196; {m.source || t('events.article', locale)}</span>
                                )}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </Fragment>
          ))
        )}
        {list.total > list.shown && (
          <div className={`${p}-events-more`}>{tf('globe.eventsShown', locale, { n: list.shown, total: list.total })}</div>
        )}
      </div>
    </section>
  );
}
