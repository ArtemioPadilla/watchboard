import TierPill from './TierPill';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { usableMedia, sizedThumbnail, photoCredit, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';
import { weaponColorHex } from '../../../lib/map-style';
import { paragraphs } from '../../../lib/paragraphs';
import { eventTypeBadge } from '../../../lib/ontology/event-types';
import { eventsInWindow, type TimeWindow } from '../../../lib/time-window';
import { formatDate, formatDateRange } from '../../../lib/timeline-bar-utils';
import { t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import { CONFIDENCE_COLORS } from '../../../lib/layer-colors';

/**
 * The events panel of the 2D map and of the globe (plan F5). They were two
 * copies that had drifted apart: the map's showed four fixed event types in
 * English and every other one grey, both listed only the window's last day,
 * and a card opened only on a mouse click. One component now, with one set of
 * classes (`map-event*`); each view places its toggle and its panel.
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
  /** The event a `?event=` link is on: opened and scrolled to. */
  activeEventId?: string | null;
  /** Events with a map point of the same id: opening one selects it (audit F1). */
  locatableIds?: ReadonlySet<string>;
  onLocate?: (eventId: string) => void;
  /** Some categories are off: they left the map, and the list says it still has every event. */
  someHidden?: boolean;
}

const POLE_LABELS: Record<string, string> = {
  western: 'W',
  middle_eastern: 'ME',
  eastern: 'E',
  international: 'I',
};

export default function EventsPanel({ events, window: win, isOpen, onToggle, variant, activeEventId, locatableIds, onLocate, someHidden = false }: Props) {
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

  // A shared link highlights an event: open it.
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
        className={`${p}-events-toggle wb-pill wb-pill--over`}
        onClick={onToggle}
        aria-expanded={false}
        data-testid={p === 'globe' ? 'globe-intel-toggle' : 'map-events-toggle'}
      >
        <span className="map-events-toggle-icon" aria-hidden="true">&#9776;</span>
        {p === 'globe'
          ? <span>{t('globe.intel', locale)}</span>
          : <span className="sr-only">{t('a11y.openEventsPanel', locale)}</span>}
        {list.total > 0 && (
          <span className="wb-count">{list.total}</span>
        )}
      </button>
    );
  }

  const confidenceKey = (c: NonNullable<FlatEvent['confidence']>) => `confidence.${c}` as const;

  return (
    <section
      className={`${p}-events-panel wb-panel`}
      aria-labelledby={`${uid}-title`}
      data-testid="events-panel"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onToggle();
        }
      }}
    >
      <div className="map-events-header">
        <div>
          <h2 id={`${uid}-title`} ref={headingRef} tabIndex={-1} className="map-events-title">
            {t('globe.intelFeed', locale)}
          </h2>
          <div className="map-events-date">
            {formatDateRange(win.start, win.end, locale)}
          </div>
        </div>
        <button type="button" className="map-events-close" onClick={onToggle} aria-label={t('a11y.closeEventsPanel', locale)}>
          &times;
        </button>
      </div>

      <div className="map-events-list">
        {someHidden && list.total > 0 && <p className="map-events-note">{t('map.listUnfiltered', locale)}</p>}
        {list.total === 0 ? (
          <div className="map-events-empty">{t('globe.noEvents', locale)}</div>
        ) : (
          list.days.map(day => (
            <Fragment key={day.day}>
              {list.days.length > 1 && (
                <h3 className="map-events-day">{formatDate(day.day, locale)}</h3>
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
                    className={`map-event-card${isActive ? ' is-active' : ''}`}
                  >
                    <div
                      className="map-event-card-header"
                      // The whole header opens the card for a pointer; the
                      // title's button is the keyboard's way in.
                      onClick={e => { if (!(e.target as Element).closest('button, a')) toggleCard(ev); }}
                      style={ev.confidence === 'low' ? { opacity: 0.6 } : undefined}
                    >
                      <span
                        className="map-event-type-badge"
                        title={badge.title}
                        data-type-id={badge.id}
                      >
                        {badge.text}
                      </span>
                      {ev.confidence && (
                        <span
                          className="map-event-confidence-dot"
                          style={{ background: CONFIDENCE_COLORS[ev.confidence] }}
                          title={`${t('selection.confidence', locale)}: ${t(confidenceKey(ev.confidence), locale)}`}
                        />
                      )}
                      <h4 className="map-event-title">
                        <button
                          type="button"
                          className="map-event-toggle"
                          aria-expanded={isExpanded}
                          aria-controls={isExpanded ? detailId : undefined}
                          onClick={() => toggleCard(ev)}
                        >
                          <span className="en-mark" lang={ev.lang}>{ev.title}</span>
                        </button>
                      </h4>
                      {ev.weaponTypes && ev.weaponTypes.length > 0 && (
                        <span className="map-event-weapon-badges">
                          {ev.weaponTypes.map(wt => (
                            <span
                              key={wt}
                              className="map-event-weapon-badge"
                              style={{ color: weaponColorHex(wt), borderColor: weaponColorHex(wt) }}
                            >
                              {wt}
                            </span>
                          ))}
                        </span>
                      )}
                      <span className="map-event-expand" aria-hidden="true">{isExpanded ? '\u2212' : '+'}</span>
                    </div>

                    {isExpanded && (
                      <div id={detailId} className="map-event-detail">
                        {paragraphs(ev.detail).map((p, i) => <p key={i} className="map-event-body" lang={ev.lang}>{p}</p>)}
                        {onLocate && !locatableIds?.has(ev.id) && <p className="map-events-note">{t('map.eventNoPlace', locale)}</p>}

                        <div className="map-event-sources">
                          {ev.sources.map((src, i) => (
                            <span key={i} className="map-event-source">
                              {src.url ? (
                                <a href={src.url} target="_blank" rel="noopener noreferrer">{src.name}</a>
                              ) : (
                                src.name
                              )}
                              <TierPill tier={src.tier} locale={locale} />
                              {!src.url && <span className="map-event-pole">{t('sources.noLink', locale)}</span>}
                              {src.pole && (
                                <span className="map-event-pole">{POLE_LABELS[src.pole] || src.pole}</span>
                              )}
                            </span>
                          ))}
                        </div>

                        {media.length > 0 && (
                          <div className="map-event-media">
                            {media.map((m, i) => (
                              <a key={i} href={m.url} target="_blank" rel="noopener noreferrer" className="map-event-media-link" title={photoCredit(m)}>
                                {m.thumbnail ? (
                                  <span style={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
                                    <img
                                      src={sizedThumbnail(m.thumbnail, SMALL_THUMB_WIDTH)}
                                      alt={m.caption || ''}
                                      className="map-event-thumb"
                                      width={60}
                                      height={40}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                    />
                                    {m.type === 'video' && (
                                      <span
                                        className="event-video-mark"
                                        aria-hidden="true"
                                      >
                                        &#9654;
                                      </span>
                                    )}
                                  </span>
                                ) : m.type === 'video' ? (
                                  <span className="map-event-video-icon">&#9654; {t('events.video', locale)}</span>
                                ) : (
                                  <span className="map-event-article-icon">&#128196; {m.source || t('events.article', locale)}</span>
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
          <div className="map-events-more">{tf('globe.eventsShown', locale, { n: list.shown, total: list.total })}</div>
        )}
      </div>
    </section>
  );
}
