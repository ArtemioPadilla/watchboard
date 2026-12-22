import { useState, useMemo, type KeyboardEvent } from 'react';
import { trackEvent } from '../../lib/analytics';
import type { TimelineEra, TimelineEvent } from '../../lib/schemas';
import { tierClass, tierLabel } from '../../lib/tier-utils';
import { t } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import { rovingTarget } from '../../lib/map-keyboard';
import IslandErrorBoundary from './shared/IslandErrorBoundary';
import { IslandErrorFallback } from './shared/IslandErrorFallback';
import { usableMedia, sizedThumbnail } from '../../lib/media-utils';
import { englishLookup, fallbackLang } from '../../lib/fallback-lang';
import type { PayloadEnglishFallback } from '../../lib/tracker-data-payload';
import type { Locale } from '../../i18n/translations';

/** The expanded-detail strip draws 120×80; 320 covers 2.5× screens. */
const DETAIL_THUMB_WIDTH = 320;

function poleLabel(pole?: string): string | null {
  if (!pole) return null;
  switch (pole) {
    case 'western': return 'W';
    case 'middle_eastern': return 'ME';
    case 'eastern': return 'E';
    case 'international': return 'I';
    default: return null;
  }
}

interface Props {
  timeline: TimelineEra[];
  /** Page locale, known at build time; marks English fallback text with `lang="en"`. */
  pageLocale?: Locale;
  /** The localized payload's list of events and eras served in English. */
  englishFallback?: PayloadEnglishFallback;
  /**
   * The payload is the English one (a localized page of a tracker with no
   * translated file), so all of its text is English (fallback-lang.ts).
   */
  allEnglish?: boolean;
}

/** `status: "unverified"` (E4-09): a breaking or deadly event below the sourcing bar. */
export function UnverifiedBadge({ locale }: { locale: Parameters<typeof t>[1] }) {
  return (
    <span className="tl-unverified" title={t('timeline.unverifiedHint', locale)} data-status="unverified">
      {t('timeline.unverified', locale)}
    </span>
  );
}

/**
 * Derive the displayed year range from the timeline data itself.
 * Ends in `present` when the latest event reaches the current year or the
 * timeline has an event flagged active; empty timelines render no range.
 */
function computeYearRange(timeline: TimelineEra[], present: string): string {
  const years: number[] = [];
  let hasActive = false;
  for (const era of timeline) {
    for (const ev of era.events) {
      const match = String(ev.year).match(/\d{4}/);
      if (match) years.push(parseInt(match[0], 10));
      if (ev.active) hasActive = true;
    }
  }
  if (years.length === 0) return '';
  const min = Math.min(...years);
  const max = Math.max(...years);
  const end = hasActive || max >= new Date().getFullYear() ? present : String(max);
  if (String(min) === end) return String(min);
  return `${min} – ${end}`;
}

export default function TimelineSection(props: Props) {
  return (
    <IslandErrorBoundary
      fallback={<IslandErrorFallback feature="the timeline" />}
    >
      <TimelineSectionInner {...props} />
    </IslandErrorBoundary>
  );
}

function TimelineSectionInner({ timeline, pageLocale, englishFallback, allEnglish = false }: Props) {
  const locale = useLocale();
  // English text on a localized page says so (WCAG 3.1.2): the whole payload
  // when it is the English one, else the eras and events data.ts listed.
  const english = useMemo(() => englishLookup(englishFallback, allEnglish), [englishFallback, allEnglish]);
  const eventLang = (ev: TimelineEvent) => fallbackLang(pageLocale, english.event(ev.id));
  const [selected, setSelected] = useState<TimelineEvent | null>(null);
  const yearRange = useMemo(() => computeYearRange(timeline, t('timeline.present', locale)), [timeline, locale]);
  // Up to a few hundred events: one Tab stop for all of them, arrows inside
  // (the map's rule, map-keyboard.ts).
  const [stop, setStop] = useState(0);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const nodes = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.tl-node')];
    const to = rovingTarget(nodes.indexOf(e.target as HTMLButtonElement), e.key, nodes.length);
    if (to === null) return;
    e.preventDefault();
    setStop(to);
    nodes[to].focus();
  };

  const handleClick = (ev: TimelineEvent) => {
    trackEvent('timeline_event_expanded', { event_title: ev.title, year: ev.year });
    setSelected(prev => prev === ev ? null : ev);
  };

  const EVENT_TYPES = [
    { type: 'military', color: 'var(--accent-red)', label: t('timeline.military', locale) },
    { type: 'diplomatic', color: 'var(--accent-blue)', label: t('timeline.diplomatic', locale) },
    { type: 'humanitarian', color: 'var(--accent-amber)', label: t('timeline.humanitarian', locale) },
    { type: 'economic', color: 'var(--accent-green)', label: t('timeline.economic', locale) },
  ];

  return (
    <div className="topic-timeline">
      {yearRange && <p className="tl-range">{yearRange}</p>}
      <div className="tl-legend">
        {EVENT_TYPES.map(et => (
          <span key={et.type} className="tl-legend-item">
            <span className="tl-legend-dot" style={{ borderColor: et.color }} />
            {et.label}
          </span>
        ))}
        <span className="tl-legend-item">
          <span className="tl-legend-dot active-dot" />
          {t('timeline.active', locale)}
        </span>
      </div>
      <div className="timeline-container" onKeyDown={onKeyDown}>
        <div className="timeline-track">
          {timeline.map((era, n) => {
            const before = timeline.slice(0, n).reduce((sum, e) => sum + e.events.length, 0);
            return (
            <div className="era-group" key={era.era}>
              <div className="era-label" lang={fallbackLang(pageLocale, english.era(era.era))}>{era.era}</div>
              <div className="tl-events">
                {era.events.map((ev, i) => (
                  <button
                    type="button"
                    key={`${era.era}-${i}`}
                    className="tl-node"
                    tabIndex={before + i === stop ? 0 : -1}
                    aria-expanded={selected === ev}
                    style={{ opacity: selected && selected !== ev ? 0.5 : 1 }}
                    onClick={() => { setStop(before + i); handleClick(ev); }}
                  >
                    <span className="tl-year">{ev.year}</span>
                    <span className={`tl-dot ${ev.type}${ev.active ? ' active' : ''}`} />
                    <span className="tl-title" lang={eventLang(ev)}>{ev.title}</span>
                    {ev.status === 'unverified' && (
                      <UnverifiedBadge locale={locale} />
                    )}
                  </button>
                ))}
              </div>
            </div>
            );
          })}
        </div>
      </div>
      {selected && (
        <div className="tl-detail visible">
          <div className="tl-detail-date">
            {selected.year}
            {selected.status === 'unverified' && <> <UnverifiedBadge locale={locale} /></>}
          </div>
          <div className="tl-detail-title" lang={eventLang(selected)}>{selected.title}</div>
          <div className="tl-detail-body" lang={eventLang(selected)}>{selected.detail}</div>
          {usableMedia(selected.media).length > 0 && (
            <div className="tl-detail-media">
              {usableMedia(selected.media).filter(m => m.thumbnail).map((m, i) => (
                <a key={i} href={m.url} target="_blank" rel="noopener noreferrer" className="tl-detail-media-link">
                  <img
                    src={sizedThumbnail(m.thumbnail!, DETAIL_THUMB_WIDTH)}
                    alt={m.caption || ''}
                    className="tl-detail-thumb"
                    width={120}
                    height={80}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={(e) => { (e.target as HTMLImageElement).parentElement!.style.display = 'none'; }}
                  />
                  {(m.source || m.caption) && (
                    <span className="tl-detail-media-attr">
                      {m.source}{m.source && m.caption ? ' · ' : ''}{m.caption}
                    </span>
                  )}
                </a>
              ))}
            </div>
          )}
          <div className="tl-detail-sources">
            {(selected.sources || []).map((s, i) => (
              <a
                key={i}
                className={`source-chip ${tierClass(s.tier)}`}
                href={s.url || '#'}
                target="_blank"
                rel="noopener noreferrer"
              >
                {s.pole && poleLabel(s.pole) && (
                  <span className={`source-pole ${s.pole}`}>{poleLabel(s.pole)}</span>
                )}
                {tierLabel(s.tier)} &middot; {s.name}
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
