import { useMemo, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import type { FlatEvent } from '../../lib/timeline-utils';
import { clockTime } from '../../lib/clock-zones';
import type { MapLine, MissionTrajectory } from '../../lib/schemas';
import { t, tf } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import MissionTimelineHeader from './CesiumGlobe/MissionTimelineHeader';
import {
  type StatsData,
  formatDate,
  formatDateRange,
  formatHHMM,
  prevEventDate,
  nextEventDate,
} from '../../lib/timeline-bar-utils';
import {
  type DateRange,
  type TimeWindow,
  type TimelineSpans,
  WINDOW_PRESETS,
  WINDOW_SPEEDS,
  addDays,
  clampWindow,
  daysBetween,
  eventHistogram,
  matchPreset,
  presetWindow,
  recordRange,
  shiftWindow,
} from '../../lib/time-window';
import { buildCategoryIndex, type MapCategoryDef } from '../../lib/map-style';

// ── Re-exports for downstream consumers ──

export type { StatsData } from '../../lib/timeline-bar-utils';

/**
 * The time bar of the 2D map and the 3D globe (audit F4): one window
 * [start, end] over the tracker's range, read the same way in both.
 *
 *  - The bars are the events per day (or week, month, year on a long range),
 *    in one colour: colours belong to the map's categories, and a second key
 *    under the same map gave the same red two meanings.
 *  - Two handles choose the window; "7 days", "30 days" and "All" set it; the
 *    window drags by its middle, and a click outside it moves it there.
 *  - It starts where the topic's continuous record does (recordRange); "All"
 *    shows the whole range.
 *  - Play moves the window forward and loops (the parent's playback).
 *  - LIVE and the wall clocks are for trackers followed day by day only.
 */
interface BaseProps {
  range: DateRange;
  /** The tracker's spans (time-window.ts timelineSpans): with an "after", the bar offers both. */
  spans?: TimelineSpans;
  /**
   * "How it unfolded" (story-replay.ts): offered when the window holds at
   * least two items to replay; `replayCount` is how many.
   */
  onReplay?: () => void;
  replayCount?: number;
  /** More tools at the right end of the presets row (the 2D map's date comparison). */
  tools?: ReactNode;
  window: TimeWindow;
  /** The reader moved the window: handles, presets, event steps, a click on the bars. */
  onWindowChange: (win: TimeWindow) => void;
  isPlaying: boolean;
  playbackSpeed: number;
  events: FlatEvent[];
  lines?: MapLine[];
  onTogglePlay: () => void;
  onSpeedChange: (speed: number) => void;
  /** Followed day by day: LIVE button and wall clocks. */
  live: boolean;
  onGoLive: () => void;
  clocks?: { label: string; timeZone: string }[];
  stats?: StatsData;
  /** Playback speeds; the window's 1×/2×/4× when absent. */
  speeds?: readonly { label: string; value: number }[];
  /** The tracker's map categories: colour of the intra-day line ticks. */
  categories?: readonly MapCategoryDef[];
  /** Date of the selected item, marked on the bars. */
  markDate?: string;
  /** Set when the window holds nothing the view draws: its newest day (latestBeforeWindow). */
  latestOnMap?: string | null;
  /** Moves the window to end on `latestOnMap`. */
  onShowLatest?: () => void;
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
  /** The hour-of-day row (the globe's sun and missiles): live trackers and missions. */
  showIntraday?: boolean;
}

type Props = MapContext | GlobeContext;

/** Height of the bars, in the SVG's units. */
const HIST_H = 24;

export default function UnifiedTimelineBar(props: Props) {
  const locale = useLocale();
  const {
    range,
    window: win,
    onWindowChange,
    isPlaying,
    playbackSpeed,
    events,
    lines = [],
    onTogglePlay,
    onSpeedChange,
    live,
    onGoLive,
    clocks,
    stats,
    speeds,
    categories,
    markDate,
    latestOnMap,
    onShowLatest,
    context,
    spans,
    onReplay,
    replayCount,
    tools,
  } = props;

  const [showSpeeds, setShowSpeeds] = useState(false);
  const showIntraday = context === '3d' && !!(props as GlobeContext).showIntraday;
  const [clockTick, setClockTick] = useState(0);

  // The clocks and the hour row tick every second; nothing else does.
  const ticking = live || showIntraday;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setClockTick(n => n + 1), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  const simMs = useMemo(() => {
    void clockTick;
    if (context === '3d') return (props as GlobeContext).simTimeRef.current ?? Date.now();
    return Date.now();
  }, [context, clockTick, props]);

  const onTimeChange = context === '3d' ? (props as GlobeContext).onTimeChange : undefined;

  const speedOptions = speeds ?? WINDOW_SPEEDS;
  const currentSpeedLabel = speedOptions.find(s => s.value === playbackSpeed)?.label ?? speedOptions[0].label;

  const days = useMemo(() => events.map(ev => ev.resolvedDate), [events]);

  // The part of the range the bar draws. "All" (or a window from before the
  // record) opens the whole, and it stays open until a preset closes it: the
  // axis must not change under a handle being dragged.
  const record = useMemo(() => recordRange(range, [...days, ...lines.map(l => l.date)]), [range.min, range.max, days, lines]);
  const [whole, setWhole] = useState(false);
  const beyond = win.start < record.min;
  useEffect(() => { if (beyond) setWhole(true); }, [beyond]);
  const axis = whole || beyond ? range : record;

  // ── Days as indices on the bar ──
  const span = daysBetween(axis.min, axis.max) + 1;
  const lastIdx = Math.max(1, span - 1);
  const idx = useCallback((day: string) => Math.max(0, Math.min(span - 1, daysBetween(axis.min, day))), [axis.min, span]);
  const pct = (i: number) => (i / lastIdx) * 100;
  const startIdx = idx(win.start);
  const endIdx = idx(win.end);

  // ── Histogram ──
  const bins = useMemo(() => eventHistogram(days, axis), [days, axis]);
  const maxBin = useMemo(() => bins.reduce((m, b) => Math.max(m, b.total), 0), [bins]);
  const inWindow = useMemo(() => days.filter(d => d >= win.start && d <= win.end).length, [days, win.start, win.end]);

  // Days with events or lines, for the step buttons.
  const eventDates = useMemo(() => {
    const dates = new Set<string>();
    events.forEach(ev => dates.add(ev.resolvedDate));
    lines.forEach(l => dates.add(l.date));
    return [...dates].filter(d => d >= range.min && d <= range.max).sort();
  }, [events, lines, range.min, range.max]);

  /** The window moved so it ends on `day`, keeping its length (or its start, for "all"). */
  const endOn = useCallback((day: string) => {
    if (win.start <= range.min) return clampWindow({ start: range.min, end: day }, range);
    const len = daysBetween(win.start, win.end);
    return clampWindow({ start: addDays(day, -len), end: day }, range);
  }, [win.start, win.end, range]);

  const preset = matchPreset(win, range);
  const isLive = live && win.end === range.max;

  // ── Intra-day row (3D) ──
  const simDate = new Date(simMs);
  const currentMinute = simDate.getUTCHours() * 60 + simDate.getUTCMinutes();
  const intradayTicks = useMemo(() => {
    if (!showIntraday) return [];
    const catIndex = buildCategoryIndex(categories);
    const ticked: { minute: number; label: string; color: string }[] = [];
    for (const line of lines) {
      if (line.date !== win.end || !line.time) continue;
      const match = line.time.match(/^(\d{1,2}):(\d{2})$/);
      if (!match) continue;
      ticked.push({
        minute: parseInt(match[1], 10) * 60 + parseInt(match[2], 10),
        label: `${line.time} — ${line.label}`,
        color: catIndex.resolve(line.cat).color,
      });
    }
    return ticked.sort((a, b) => a.minute - b.minute);
  }, [showIntraday, lines, win.end, categories]);

  const handleIntradayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!onTimeChange) return;
    const dayStart = new Date(win.end + 'T00:00:00Z').getTime();
    onTimeChange(dayStart + Number(e.target.value) * 60000);
  };

  // ── The window drags by its middle; a click outside it moves it there ──
  const histRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; win: TimeWindow; days: number } | null>(null);
  const dayAt = (clientX: number) => {
    const r = histRef.current!.getBoundingClientRect();
    return ((clientX - r.left) / Math.max(1, r.width)) * lastIdx;
  };
  const onBarsPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // The handles take their own drags.
    if (e.button !== 0 || (e.target as HTMLElement).tagName === 'INPUT' || !histRef.current) return;
    const day = dayAt(e.clientX);
    // A window over the whole range has nowhere to go: a press there sets its end, as outside.
    if (win.start > range.min && day >= startIdx && day <= endIdx) {
      drag.current = { x: day, win, days: 0 };
      e.currentTarget.setPointerCapture?.(e.pointerId);
      return;
    }
    onWindowChange(endOn(addDays(axis.min, Math.round(Math.max(0, Math.min(lastIdx, day))))));
  };
  const onBarsPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const by = Math.round(dayAt(e.clientX) - d.x);
    if (by === d.days) return;
    d.days = by;
    onWindowChange(shiftWindow(d.win, by, axis));
  };
  const endBarsDrag = () => { drag.current = null; };

  const histogramSummary = tf('timeline.histogram', locale, {
    n: days.filter(d => d >= axis.min && d <= axis.max).length,
    from: formatDate(axis.min, locale),
    to: formatDate(axis.max, locale),
    inWindow,
  });

  return (
    <div className="utl-bar" data-context={context}>
      {props.showMissionHeader && props.missionTrajectory && props.telemetryRef && (
        <MissionTimelineHeader
          telemetryRef={props.telemetryRef}
          vehicle={props.missionTrajectory.vehicle}
          phases={props.missionTrajectory.phases}
        />
      )}
      {/* ── Row 1: controls ── */}
      <div className="utl-controls">
        <button
          className="utl-btn wb-pill wb-pill--icon"
          onClick={() => onWindowChange(endOn(prevEventDate(win.end, eventDates)))}
          disabled={prevEventDate(win.end, eventDates) === win.end}
          aria-label={t('timeline.prevEvent', locale)}
          title={t('timeline.prevEventDate', locale)}
        >
          <span aria-hidden="true">&#8592;</span>
        </button>
        <button
          className="utl-btn utl-play wb-pill wb-pill--icon"
          onClick={onTogglePlay}
          aria-label={isPlaying ? t('timeline.pause', locale) : t('timeline.play', locale)}
          aria-pressed={isPlaying}
        >
          {isPlaying ? '\u275A\u275A' : '\u25B6'}
        </button>
        <button
          className="utl-btn wb-pill wb-pill--icon"
          onClick={() => onWindowChange(endOn(nextEventDate(win.end, eventDates)))}
          disabled={nextEventDate(win.end, eventDates) === win.end}
          aria-label={t('timeline.nextEvent', locale)}
          title={t('timeline.nextEventDate', locale)}
        >
          <span aria-hidden="true">&#8594;</span>
        </button>

        <div className="utl-settings">
          <button
            className="utl-btn utl-gear wb-pill"
            onClick={() => setShowSpeeds(prev => !prev)}
            title={t('timeline.playbackSpeed', locale)}
            aria-label={`${t('timeline.playbackSpeed', locale)}: ${currentSpeedLabel}`}
            aria-expanded={showSpeeds}
          >
            <span aria-hidden="true">&#9881;</span> {currentSpeedLabel}
          </button>
          {showSpeeds && (
            <div className="utl-speed-popup wb-panel">
              {speedOptions.map(s => (
                <button
                  key={s.value}
                  className="wb-pill"
                  aria-pressed={playbackSpeed === s.value}
                  onClick={() => { onSpeedChange(s.value); setShowSpeeds(false); }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {live && (
          <button
            className="utl-live wb-pill"
            onClick={onGoLive}
            aria-pressed={isLive}
          >
            <span className="utl-live-dot" aria-hidden="true" />
            {t('timeline.live', locale)}
          </button>
        )}

        <span className="utl-current-date" data-testid="timeline-window-label">
          {formatDateRange(win.start, win.end, locale)}
          {inWindow > 0 && (
            <span className="utl-event-badge" title={tf('timeline.eventsInWindow', locale, { n: inWindow })}>
              {inWindow === 1 ? t('timeline.eventsOne', locale) : tf('timeline.eventsMany', locale, { n: inWindow })}
            </span>
          )}
        </span>

        {live && (
          <div className="utl-clocks">
            {(clocks ?? [{ label: 'UTC', timeZone: 'UTC' }]).map(c => {
              const time = clockTime(simMs, c.timeZone);
              return time && (
                <span key={c.label} className="utl-clock">
                  <span className="utl-clock-label">{c.label}</span> {time}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Row 2: window presets, and the replay ── */}
      <div className="utl-presets-row">
      <div className="utl-presets" role="group" aria-label={t('timeline.windowGroup', locale)}>
        {WINDOW_PRESETS.map(p => {
          const label = t(p.id === '7d' ? 'timeline.window7d' : p.id === '30d' ? 'timeline.window30d' : 'timeline.windowAll', locale);
          return (
            <button
              key={p.id}
              className="utl-preset wb-pill"
              aria-pressed={preset === p.id}
              // "All" alone says nothing out of context; the name keeps the visible word (WCAG 2.5.3).
              aria-label={`${t('timeline.windowGroup', locale)}: ${label}`}
              data-preset={p.id}
              onClick={() => { setWhole(p.id === 'all'); onWindowChange(presetWindow(p.id, range, win.end)); }}
            >
              {label}
            </button>
          );
        })}
        {spans?.after && (
          <SpanSwitch spans={spans} range={range} events={events} locale={locale} onWindowChange={onWindowChange} />
        )}
      </div>
      {(tools || (onReplay && (replayCount ?? 0) > 1)) && (
        <div className="utl-tools">
          {tools}
          {onReplay && (replayCount ?? 0) > 1 && (
            <button
              type="button"
              className="utl-replay wb-pill"
              onClick={onReplay}
              title={tf('replay.startTitle', locale, { n: replayCount ?? 0 })}
              data-testid="replay-start"
            >
              <span aria-hidden="true">&#9654;</span> {t('replay.start', locale)}
            </button>
          )}
        </div>
      )}
      </div>

      {/* ── Row 3: the bars and the two handles ── */}
      <div className="utl-track-container">
        <span className="utl-date-edge">{formatDate(axis.min, locale)}</span>
        <div
          className="utl-hist"
          ref={histRef}
          onPointerDown={onBarsPointerDown}
          onPointerMove={onBarsPointerMove}
          onPointerUp={endBarsDrag}
          onPointerCancel={endBarsDrag}
          data-testid="timeline-histogram"
        >
          <span className="sr-only">{histogramSummary}</span>
          <div
            className={`utl-hist-window${win.start > range.min ? ' is-movable' : ''}`}
            style={{ left: `${pct(startIdx)}%`, width: `${Math.max(0, pct(endIdx) - pct(startIdx))}%` }}
            aria-hidden="true"
          />
          <svg
            className="utl-hist-bars"
            viewBox={`0 0 ${span} ${HIST_H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {bins.map(bin => {
              if (!bin.total) return null;
              const x = daysBetween(axis.min, bin.start);
              const w = daysBetween(bin.start, bin.end) + 1;
              const gap = w > 2 ? w * 0.15 : 0;
              // Square-root height: one war week of 300 events must not flatten
              // every quiet week to nothing.
              const h = Math.max(0.6, Math.sqrt(bin.total / Math.max(1, maxBin)) * (HIST_H - 2));
              return (
                <rect key={bin.start} x={x + gap / 2} y={HIST_H - h} width={w - gap} height={h}>
                  <title>{tf('timeline.barTitle', locale, { range: formatDateRange(bin.start, bin.end, locale), n: bin.total })}</title>
                </rect>
              );
            })}
          </svg>
          {/* What is outside the window steps back, as on the map. */}
          <div className="utl-hist-out" style={{ left: 0, width: `${pct(startIdx)}%` }} aria-hidden="true" />
          <div className="utl-hist-out" style={{ left: `${pct(endIdx)}%`, right: 0 }} aria-hidden="true" />
          {markDate && markDate >= axis.min && markDate <= axis.max && (
            <div className="utl-hist-mark" style={{ left: `${pct(idx(markDate))}%` }} title={formatDate(markDate, locale)} aria-hidden="true" />
          )}
          <input
            type="range"
            className="utl-slider utl-window-input utl-window-start"
            min={0}
            max={lastIdx}
            value={startIdx}
            // The start handle goes on top once it is in the right half, or
            // a window pushed to the end could not be widened again.
            style={{ zIndex: startIdx > lastIdx / 2 ? 4 : 3 }}
            aria-label={t('timeline.windowStart', locale)}
            aria-valuetext={formatDate(win.start, locale)}
            onChange={e => {
              const d = addDays(axis.min, Math.min(Number(e.target.value), endIdx));
              onWindowChange(clampWindow({ start: d, end: win.end }, range));
            }}
          />
          <input
            type="range"
            className="utl-slider utl-window-input utl-window-end"
            min={0}
            max={lastIdx}
            value={endIdx}
            aria-label={t('timeline.windowEnd', locale)}
            aria-valuetext={formatDate(win.end, locale)}
            onChange={e => {
              const d = addDays(axis.min, Math.max(Number(e.target.value), startIdx));
              onWindowChange(clampWindow({ start: win.start, end: d }, range));
            }}
          />
        </div>
        <span className="utl-date-edge">{formatDate(axis.max, locale)}</span>
      </div>

      {/* ── Row 4: hour of the day (globe) ── */}
      {showIntraday && (
        <div className="utl-intraday">
          <span className="utl-intraday-label">{formatHHMM(currentMinute)} UTC</span>
          <div className="utl-intraday-track">
            {/* No "00": it sat under the current-time label at the left edge. */}
            {[6, 12, 18].map(h => (
              <span key={h} className="utl-intraday-hour" style={{ left: `${(h / 24) * 100}%` }}>
                {h.toString().padStart(2, '0')}
              </span>
            ))}
            {intradayTicks.map((tick, i) => (
              <div
                key={i}
                className="utl-intraday-tick"
                style={{ left: `${(tick.minute / 1440) * 100}%`, backgroundColor: tick.color }}
                title={tick.label}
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
      )}

      {/* ── The map lags its events: say so, and offer its latest day (plan F4b) ── */}
      {latestOnMap && onShowLatest && !isPlaying && (
        <div className="utl-stale" role="status" data-testid="timeline-stale">
          <span>{tf('timeline.nothingNewOnMap', locale, { date: formatDate(latestOnMap, locale) })}</span>
          <button
            type="button"
            className="utl-stale-show"
            onClick={onShowLatest}
            aria-label={tf('timeline.showLatestLabel', locale, { date: formatDate(latestOnMap, locale) })}
          >
            {t('timeline.showLatest', locale)}
          </button>
        </div>
      )}

      {/* ── Row 5: stats ── */}
      {stats && (
        <div className="utl-stats">
          {stats.onMap ? <OnMap {...stats.onMap} locale={locale} /> : (
            <>
              <span>{stats.locations} {t('timeline.locations', locale)}</span>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.vectors} {t('timeline.vectors', locale)}</span>
            </>
          )}
          {stats.sats != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.sats} satellites</span>
            </>
          )}
          {stats.fov != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.fov} in view</span>
            </>
          )}
          {stats.flights != null ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.flights} {t('timeline.flights', locale)}</span>
            </>
          ) : stats.flightStatus === 'rate-limited' ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{t('timeline.flightsRetrying', locale)}</span>
            </>
          ) : stats.flightStatus === 'loading' ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{t('timeline.flightsLoading', locale)}</span>
            </>
          ) : null}
          {stats.quakes != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.quakes} {t('timeline.quakes', locale)}</span>
            </>
          )}
          {stats.wx != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.wx} weather points</span>
            </>
          )}
          {stats.nfz != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.nfz} no-fly zones</span>
            </>
          )}
          {stats.ships != null ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.ships} {t('timeline.ships', locale)}</span>
            </>
          ) : stats.shipNoKey ? (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{t('timeline.shipsNeedKey', locale)}</span>
            </>
          ) : null}
          {stats.gpsJam != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.gpsJam} GPS jamming</span>
            </>
          )}
          {stats.internetBlackout != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.internetBlackout} blackouts</span>
            </>
          )}
          {stats.groundTruth != null && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{stats.groundTruth} ground truth</span>
            </>
          )}
          {stats.historical && (
            <>
              <span className="utl-stats-sep">&middot;</span>
              <span>{t('timeline.historicalLabel', locale)}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** What the map draws for these dates, each number with its name. */
function OnMap({ inWindow, bases, earlier, locale }: NonNullable<StatsData['onMap']> & { locale: ReturnType<typeof useLocale> }) {
  return (
    <>
      <span>{tf('timeline.onMap', locale, { n: inWindow })}</span>
      {bases > 0 && <><span className="utl-stats-sep">&middot;</span><span>{tf('timeline.bases', locale, { n: bases })}</span></>}
      {earlier > 0 && <><span className="utl-stats-sep">&middot;</span><span>{tf('timeline.onMapEarlier', locale, { n: earlier })}</span></>}
    </>
  );
}

/**
 * The period and what came after it (time-window.ts timelineSpans), each a
 * button that shows that span whole. Only for a finished story whose
 * epilogue would otherwise squash the period into a sliver.
 */
function SpanSwitch({ spans, range, events, locale, onWindowChange }: {
  spans: TimelineSpans;
  range: DateRange;
  events: FlatEvent[];
  locale: ReturnType<typeof useLocale>;
  onWindowChange: (win: TimeWindow) => void;
}) {
  const after = spans.after!;
  const years = (r: DateRange) => {
    const a = r.min.slice(0, 4);
    const b = r.max.slice(0, 4);
    return a === b ? a : `${a}\u2013${b}`;
  };
  const afterCount = events.filter(e => e.resolvedDate > spans.period.max).length;
  const onAfter = range.min === after.min && range.max === after.max;
  const group = t('timeline.spanGroup', locale);
  const periodLabel = years(spans.period);
  const afterLabel = afterCount > 0
    ? tf('timeline.spanAfterCount', locale, { n: afterCount })
    : t('timeline.spanAfter', locale);
  return (
    <span className="utl-spans" role="group" aria-label={group} data-testid="timeline-spans">
      <button
        className="utl-span wb-pill"
        aria-pressed={!onAfter}
        aria-label={`${group}: ${periodLabel}`}
        data-span="period"
        onClick={() => onWindowChange({ start: spans.period.min, end: spans.period.max })}
      >
        {periodLabel}
      </button>
      <button
        className="utl-span wb-pill"
        aria-pressed={onAfter}
        aria-label={`${group}: ${afterLabel} (${years(after)})`}
        title={years(after)}
        data-span="after"
        onClick={() => onWindowChange({ start: after.min, end: after.max })}
      >
        {afterLabel}
      </button>
    </span>
  );
}
