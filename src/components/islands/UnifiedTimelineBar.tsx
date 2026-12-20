import { useMemo, useState, useEffect } from 'react';
import type { FlatEvent } from '../../lib/timeline-utils';
import type { MapLine, MissionTrajectory } from '../../lib/schemas';
import { t } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import MissionTimelineHeader from './CesiumGlobe/MissionTimelineHeader';
import {
  type TimelineZoomLevel,
  type StatsData,
  ZOOM_LABELS,
  computeZoomWindow,
  availableZoomLevels,
  shiftPeriod,
  dateToDay,
  dayToDate,
  formatDate,
  formatTZ,
  formatHHMM,
  prevEventDate,
  nextEventDate,
  SPEEDS_2D,
  SPEEDS_3D,
} from '../../lib/timeline-bar-utils';
import { buildCategoryIndex, eventGroupColor, type MapCategoryDef } from '../../lib/map-style';
import { eventTypeGroupId, eventTypeLabel } from '../../lib/ontology/event-types';

// ── Re-exports for downstream consumers ──

export type { TimelineZoomLevel, StatsData } from '../../lib/timeline-bar-utils';

// ── Props (discriminated union on context) ──

interface BaseProps {
  minDate: string;
  maxDate: string;
  currentDate: string;
  isPlaying: boolean;
  playbackSpeed: number;
  events: FlatEvent[];
  lines?: MapLine[];
  onDateChange: (date: string) => void;
  onTogglePlay: () => void;
  onSpeedChange: (speed: number) => void;
  onGoLive: () => void;
  persistLines?: boolean;
  onTogglePersist?: () => void;
  isHistorical?: boolean;
  clocks?: { label: string; offsetHours: number }[];
  stats?: StatsData;
  speeds?: { label: string; value: number }[];
  zoomLevel?: TimelineZoomLevel;
  onZoomChange?: (level: TimelineZoomLevel) => void;
  /** The tracker's map categories: colour of the intra-day line ticks. */
  categories?: readonly MapCategoryDef[];
  // Was an inline shape with `{ label, startTime, endTime }` phases — the same
  // wrong duplicate MissionTimelineHeader carried. The schema is the contract.
  missionTrajectory?: MissionTrajectory | null;
  telemetryRef?: React.MutableRefObject<any>;
  showMissionHeader?: boolean;
}

interface MapContext extends BaseProps {
  context: '2d';
}

interface GlobeContext extends BaseProps {
  context: '3d';
  simTimeRef: React.RefObject<number>;
  onTimeChange?: (ms: number) => void;
}

type Props = MapContext | GlobeContext;

// ── Component ──

export default function UnifiedTimelineBar(props: Props) {
  const locale = useLocale();
  const {
    minDate,
    maxDate,
    currentDate,
    isPlaying,
    playbackSpeed,
    events,
    lines = [],
    onDateChange,
    onTogglePlay,
    onSpeedChange,
    onGoLive,
    persistLines,
    onTogglePersist,
    isHistorical = false,
    clocks,
    stats,
    speeds,
    categories,
    context,
  } = props;

  const [showSpeeds, setShowSpeeds] = useState(false);
  const [clockTick, setClockTick] = useState(0);

  // Internal zoom state — used only when parent does not control zoom
  const [internalZoom, setInternalZoom] = useState<TimelineZoomLevel>('all');
  const zoomLevel = props.zoomLevel ?? internalZoom;
  const onZoomChange = props.onZoomChange ?? setInternalZoom;

  // Tick clocks every second for live time displays
  useEffect(() => {
    const id = setInterval(() => setClockTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Compute simulation time in milliseconds
  const simMs = useMemo(() => {
    // clockTick forces re-evaluation each second
    void clockTick;
    if (context === '3d') {
      return (props as GlobeContext).simTimeRef.current ?? Date.now();
    }
    if (isHistorical) {
      return new Date(currentDate + 'T00:00:00Z').getTime();
    }
    return Date.now();
  }, [context, isHistorical, currentDate, clockTick, props]);

  const onTimeChange = context === '3d' ? (props as GlobeContext).onTimeChange : undefined;

  // Speed options: prop override, else context-appropriate defaults
  const speedOptions = speeds ?? (context === '2d' ? SPEEDS_2D : SPEEDS_3D);
  const currentSpeedLabel = speedOptions.find(s => s.value === playbackSpeed)?.label ?? speedOptions[0].label;

  const totalDays = dateToDay(maxDate, minDate);

  // Zoom window computation
  const zoomLevels = useMemo(() => availableZoomLevels(totalDays), [totalDays]);
  const showZoom = zoomLevels.length > 1;
  const { viewMin, viewMax } = useMemo(
    () => computeZoomWindow(currentDate, minDate, maxDate, zoomLevel),
    [currentDate, minDate, maxDate, zoomLevel],
  );
  const viewTotalDays = dateToDay(viewMax, viewMin);
  const viewCurrentDay = dateToDay(currentDate, viewMin);
  const clampedViewDay = Math.max(0, Math.min(viewTotalDays, viewCurrentDay));

  // Current time within the day (minutes since midnight UTC)
  const simDate = new Date(simMs);
  const currentMinute = simDate.getUTCHours() * 60 + simDate.getUTCMinutes();

  // Intra-day timed events for the current date
  const intradayTicks = useMemo(() => {
    const ticked: { minute: number; label: string; cat: string; color: string }[] = [];
    for (const line of lines) {
      if (line.date !== currentDate || !line.time) continue;
      const match = line.time.match(/^(\d{1,2}):(\d{2})$/);
      if (!match) continue;
      const min = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
      ticked.push({
        minute: min,
        label: `${line.time} — ${line.label}`,
        cat: line.cat,
        color: buildCategoryIndex(categories).resolve(line.cat).color,
      });
    }
    return ticked.sort((a, b) => a.minute - b.minute);
  }, [lines, currentDate, categories]);

  // Sorted unique dates that have events or lines
  const eventDates = useMemo(() => {
    const dates = new Set<string>();
    events.forEach(ev => dates.add(ev.resolvedDate));
    lines.forEach(l => dates.add(l.date));
    return [...dates].filter(d => d >= minDate && d <= maxDate).sort();
  }, [events, lines, minDate, maxDate]);

  // Event ticks positioned by date — scoped to zoom window. Coloured by the
  // event's ontology group (conflict, diplomacy, science…): the old four
  // raw types (military, diplomatic…) left 55 % of all events grey.
  const ticks = useMemo(() => {
    const seen = new Set<string>();
    const out: { date: string; group: string; title: string; pct: number }[] = [];
    for (const ev of events) {
      if (ev.resolvedDate < viewMin || ev.resolvedDate > viewMax) continue;
      const group = eventTypeGroupId(ev.type);
      const key = `${ev.resolvedDate}-${group}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        date: ev.resolvedDate,
        group,
        title: ev.title,
        pct: viewTotalDays > 0 ? (dateToDay(ev.resolvedDate, viewMin) / viewTotalDays) * 100 : 0,
      });
    }
    return out;
  }, [events, viewMin, viewMax, viewTotalDays]);

  // Legend: the groups the ticks in view actually use, most frequent first.
  const legend = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tick of ticks) counts.set(tick.group, (counts.get(tick.group) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([group]) => ({ group, color: eventGroupColor(group), label: eventTypeLabel(group, locale) }));
  }, [ticks, locale]);

  // Count events for current date (badge)
  const currentEventCount = useMemo(
    () => events.filter(ev => ev.resolvedDate === currentDate).length,
    [events, currentDate],
  );

  const isLive = currentDate === maxDate;

  // Hour markers for intra-day — more granular at DAY zoom
  const intradayHours = zoomLevel === 'day'
    ? [0, 3, 6, 9, 12, 15, 18, 21]
    : [0, 6, 12, 18];

  // Intra-day time change handler
  const handleIntradayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!onTimeChange) return;
    const min = Number(e.target.value);
    const dayStart = new Date(currentDate + 'T00:00:00Z').getTime();
    onTimeChange(dayStart + min * 60000);
  };

  // Shared intra-day row renderer
  const renderIntradayRow = () => (
    <div className="utl-intraday">
      <span className="utl-intraday-label">
        {formatHHMM(currentMinute)} UTC
      </span>
      <div className="utl-intraday-track">
        {intradayHours.map(h => (
          <span
            key={h}
            className="utl-intraday-hour"
            style={{ left: `${(h / 24) * 100}%` }}
          >
            {h.toString().padStart(2, '0')}
          </span>
        ))}
        {intradayTicks.map((t, i) => (
          <div
            key={i}
            className="utl-intraday-tick"
            style={{
              left: `${(t.minute / 1440) * 100}%`,
              backgroundColor: t.color,
            }}
            title={t.label}
          />
        ))}
        <input
          type="range"
          className="utl-slider utl-intraday-slider"
          min={0}
          max={1440}
          value={currentMinute}
          aria-label={t('timeline.intradaySelector', locale)}
          aria-valuetext={formatHHMM(currentMinute)}
          onChange={handleIntradayChange}
        />
      </div>
      <span className="utl-intraday-label">24:00</span>
    </div>
  );


  return (
    <div className="utl-bar" data-context={context}>
      {props.showMissionHeader && props.missionTrajectory && props.telemetryRef && (
        <MissionTimelineHeader
          telemetryRef={props.telemetryRef}
          vehicle={props.missionTrajectory.vehicle}
          phases={props.missionTrajectory.phases}
        />
      )}
      {/* ── Row 1: Controls ── */}
      <div className="utl-controls">
        {/* Prev event */}
        <button
          className="utl-btn"
          onClick={() => onDateChange(prevEventDate(currentDate, eventDates))}
          disabled={prevEventDate(currentDate, eventDates) === currentDate}
          aria-label={t('timeline.prevEvent', locale)}
          title={t('timeline.prevEventDate', locale)}
        >
          &#9664;
        </button>

        {/* Play/Pause */}
        <button
          className="utl-btn utl-play"
          onClick={onTogglePlay}
          aria-label={isPlaying ? t('timeline.pause', locale) : t('timeline.play', locale)}
        >
          {isPlaying ? '\u275A\u275A' : '\u25B6'}
        </button>

        {/* Next event */}
        <button
          className="utl-btn"
          onClick={() => onDateChange(nextEventDate(currentDate, eventDates))}
          disabled={nextEventDate(currentDate, eventDates) === currentDate}
          aria-label={t('timeline.nextEvent', locale)}
          title={t('timeline.nextEventDate', locale)}
        >
          &#9654;
        </button>

        {/* Speed selector — gear popup */}
        <div className="utl-settings">
          <button
            className="utl-btn utl-gear"
            onClick={() => setShowSpeeds(prev => !prev)}
            title={t('timeline.playbackSpeed', locale)}
            aria-label={`${t('timeline.playbackSpeed', locale)}: ${currentSpeedLabel}`}
            aria-expanded={showSpeeds}
          >
            <span aria-hidden="true">&#9881;</span> <span className="utl-speed-badge">{currentSpeedLabel}</span>
          </button>
          {showSpeeds && (
            <div className="utl-speed-popup">
              {speedOptions.map(s => (
                <button
                  key={s.value}
                  className={`utl-speed-btn${playbackSpeed === s.value ? ' active' : ''}`}
                  aria-pressed={playbackSpeed === s.value}
                  onClick={() => { onSpeedChange(s.value); setShowSpeeds(false); }}
                  title={`${s.label} ${t('timeline.perSecond', locale)}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Persist toggle (from 2D TimelineSlider) */}
        {onTogglePersist != null && (
          <button
            className={`utl-persist${persistLines ? ' active' : ''}`}
            onClick={onTogglePersist}
            title={persistLines ? t('timeline.showAllLines', locale) : t('timeline.showDayOnly', locale)}
            // "ALL"/"DAY" alone said nothing; the name keeps the visible word first.
            aria-label={`${persistLines ? t('timeline.all', locale) : t('timeline.dayLabel', locale)}: ${persistLines ? t('timeline.showAllLines', locale) : t('timeline.showDayOnly', locale)}`}
            aria-pressed={persistLines}
          >
            {persistLines ? t('timeline.all', locale) : t('timeline.dayLabel', locale)}
          </button>
        )}

        {/* LIVE button — only for non-historical trackers */}
        {!isHistorical && (
          <button
            className={`utl-live${isLive ? ' active' : ''}`}
            onClick={onGoLive}
            aria-pressed={isLive}
          >
            <span className="utl-live-dot" aria-hidden="true" />
            {t('timeline.live', locale)}
          </button>
        )}

        {/* Current date + event count badge */}
        <span className="utl-current-date">
          {formatDate(currentDate, locale)}
          {currentEventCount > 0 && (
            <span className="utl-event-badge">{currentEventCount}</span>
          )}
        </span>

        {/* Clocks */}
        <div className="utl-clocks">
          {isHistorical ? (
            <span className="utl-clock">
              <span className="utl-clock-label">{t('timeline.sim', locale)}</span> {formatTZ(simMs, 0)}
            </span>
          ) : (
            (clocks ?? [{ label: 'UTC', offsetHours: 0 }]).map(c => (
              <span key={c.label} className="utl-clock">
                <span className="utl-clock-label">{c.label}</span> {formatTZ(simMs, c.offsetHours)}
              </span>
            ))
          )}
        </div>
      </div>

      {/* ── Row 2: Zoom controls + Day slider (when not at DAY zoom) ── */}
      {showZoom && (
        <div className="utl-zoom-controls">
          <button
            className="utl-btn utl-zoom-shift"
            disabled={zoomLevel === 'all'}
            onClick={() => onDateChange(shiftPeriod(currentDate, minDate, maxDate, zoomLevel, -1))}
            title={t('timeline.prevPeriod', locale)}
            aria-label={t('timeline.prevPeriod', locale)}
          >
            &laquo;
          </button>
          {zoomLevels.map(level => (
            <button
              key={level}
              className={`utl-zoom-btn${zoomLevel === level ? ' active' : ''}`}
              onClick={() => onZoomChange(level)}
              // The selected level was only a colour; "QTR" alone is no name.
              aria-label={`${t('a11y.timelineZoom', locale)}: ${ZOOM_LABELS[level]}`}
              aria-pressed={zoomLevel === level}
            >
              {ZOOM_LABELS[level]}
            </button>
          ))}
          <button
            className="utl-btn utl-zoom-shift"
            disabled={zoomLevel === 'all'}
            onClick={() => onDateChange(shiftPeriod(currentDate, minDate, maxDate, zoomLevel, 1))}
            title={t('timeline.nextPeriod', locale)}
            aria-label={t('timeline.nextPeriod', locale)}
          >
            &raquo;
          </button>

          {/* Minimap — only when zoomed in */}
          {zoomLevel !== 'all' && totalDays > 0 && (
            <div className="utl-minimap">
              <div
                className="utl-minimap-viewport"
                style={{
                  left: `${(dateToDay(viewMin, minDate) / totalDays) * 100}%`,
                  width: `${Math.max(2, (viewTotalDays / totalDays) * 100)}%`,
                }}
              />
              <div
                className="utl-minimap-cursor"
                style={{
                  left: `${(dateToDay(currentDate, minDate) / totalDays) * 100}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* ── Row 2b/3: Day slider track + Intra-day row ──
          At DAY zoom: only the intra-day row replaces the day slider.
          At other zooms: day slider is shown, THEN intra-day row is ALWAYS shown below it.
      */}
      {zoomLevel === 'day' ? (
        renderIntradayRow()
      ) : (
        <>
          {/* Day-level slider with event ticks */}
          <div className="utl-track-container">
            <span className="utl-date-edge">{formatDate(viewMin, locale)}</span>
            <div className="utl-track">
              {ticks.map((tick, i) => (
                <div
                  key={i}
                  className="utl-tick"
                  style={{
                    left: `${tick.pct}%`,
                    backgroundColor: eventGroupColor(tick.group),
                  }}
                  title={`${tick.title} (${tick.date})`}
                />
              ))}
              <input
                type="range"
                className="utl-slider"
                min={0}
                max={viewTotalDays}
                value={clampedViewDay}
                aria-label={t('timeline.dateSelector', locale)}
                aria-valuetext={formatDate(currentDate, locale)}
                onChange={e => onDateChange(dayToDate(Number(e.target.value), viewMin))}
              />
            </div>
            <span className="utl-date-edge">{formatDate(viewMax, locale)}</span>
          </div>

          {/* Intra-day row — ALWAYS visible regardless of timed events */}
          {renderIntradayRow()}
        </>
      )}

      {/* ── Row 4: Stats ── */}
      {stats && (
        <div className="utl-stats">
          <span>{stats.locations} {t('timeline.locations', locale)}</span>
          <span className="utl-stats-sep">&middot;</span>
          <span>{stats.vectors} {t('timeline.vectors', locale)}</span>
          {stats.sats != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#00ff88' }}>{stats.sats} sats</span>
            </>
          )}
          {stats.fov != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#ff8844' }}>{stats.fov} FOV</span>
            </>
          )}
          {stats.flights != null ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#00aaff' }}>{stats.flights} {t('timeline.flights', locale)}</span>
            </>
          ) : stats.flightStatus === 'rate-limited' ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#666', fontSize: '0.45rem' }}>{t('timeline.flightsRetrying', locale)}</span>
            </>
          ) : stats.flightStatus === 'loading' ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#666', fontSize: '0.45rem' }}>{t('timeline.flightsLoading', locale)}</span>
            </>
          ) : null}
          {stats.quakes != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#ff6644' }}>{stats.quakes} {t('timeline.quakes', locale)}</span>
            </>
          )}
          {stats.wx != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#88ccff' }}>{stats.wx} wx</span>
            </>
          )}
          {stats.nfz != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#e74c3c' }}>{stats.nfz} NFZ</span>
            </>
          )}
          {stats.ships != null ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#00ddaa' }}>{stats.ships} {t('timeline.ships', locale)}</span>
            </>
          ) : stats.shipNoKey ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#666', fontSize: '0.45rem' }}>{t('timeline.shipsNeedKey', locale)}</span>
            </>
          ) : null}
          {stats.gpsJam != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#ff2244' }}>{stats.gpsJam} GPS JAM</span>
            </>
          )}
          {stats.internetBlackout != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#ff6644' }}>{stats.internetBlackout} BLACKOUT</span>
            </>
          )}
          {stats.groundTruth != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#ffaa00' }}>{stats.groundTruth} GT</span>
            </>
          )}
          {stats.historical && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span style={{ color: '#9498a8' }}>{t('timeline.historicalLabel', locale)}</span>
            </>
          )}
        </div>
      )}

      {/* ── Row 4b: Legend ── */}
      <div className="utl-legend">
        {legend.map(item => (
          <span key={item.group} className="utl-legend-item" data-group={item.group}>
            <span className="utl-legend-dot" style={{ background: item.color }} aria-hidden="true" />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}
