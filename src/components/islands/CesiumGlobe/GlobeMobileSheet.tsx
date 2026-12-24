/**
 * GlobeMobileSheet — swipeable bottom sheet for mobile globe view (<=768px).
 *
 * Replaces all desktop side-panels with a single bottom sheet that has three
 * snap states: peek (timeline controls visible), half (active tab content),
 * and full (scrollable content at ~85vh).
 *
 * Tabs: Time | Mission | Events | Filters
 * Mission tab only appears when missionTrajectory is provided.
 */
import ShareViewButton from '../shared/ShareViewButton';
import SourceStatusSummary from '../shared/SourceStatusChip';
import { useState, useRef, useCallback, useEffect, useMemo, useId, type MutableRefObject, type ReactNode } from 'react';
import { t, tf, type TranslationKey } from '../../../i18n/translations';
import { groupLayers, layerOrigin, type LayerOrigin } from '../../../lib/layer-groups';
import { eventGroupColor, groupByFamily } from '../../../lib/map-style';
import { eventTypeGroupId } from '../../../lib/ontology/event-types';
import { formatDate } from '../../../lib/timeline-bar-utils';
import { LayerGroupHeading, useLayerInfo } from '../shared/LayerInfo';
import LayerRow from '../shared/LayerRow';
import { GLOBE_LAYER_COLORS, LAYER_COLORS, REFERENCE_LAYER_COLOR, VECTOR_COLORS } from '../../../lib/layer-colors';
import { VECTORS, VISUAL_MODES, visualModeName } from './globe-choices';
import { useLocale } from '../../../i18n/useLocale';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { eventsInWindow, type TimeWindow } from '../../../lib/time-window';
import type { MissionTrajectory } from '../../../lib/schemas';
import type { VisualMode } from './cesium-shaders';
import type { TelemetryState } from './mission-helpers';
import type { VectorToggles } from './useMissionVectors';
import type { VectorSet } from './mission-vectors';
import { firstThumbnail, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';

/* ── Types ─────────────────────────────────────────── */

type SheetState = 'peek' | 'half' | 'full';
type TabId = 'timeline' | 'mission' | 'intel' | 'filters' | 'detail';

interface Props {
  /* Timeline: the bar itself comes in `timelineBar`; the Events tab lists the window's events (plan F5). */
  timeWindow: TimeWindow;
  events: FlatEvent[];

  /* Mission props (optional) */
  missionTrajectory?: MissionTrajectory | null;
  telemetryRef?: MutableRefObject<TelemetryState>;
  showMissionHeader?: boolean;
  vectorsRef?: MutableRefObject<VectorSet | null>;
  vectorToggles?: VectorToggles;
  onToggleVector?: (key: keyof VectorToggles) => void;
  onTrackSpacecraft?: () => void;

  /* Intel props */
  eventsOpen: boolean;
  onToggleEvents: () => void;
  activeEventId?: string | null;

  /* Filters props */
  activeFilters: Set<string>;
  onToggleFilter: (cat: string) => void;
  pointCounts: Record<string, number>;
  categories: { id: string; label: string; color: string }[];
  visualMode: VisualMode;
  onVisualMode: (mode: VisualMode) => void;
  layers: {
    satellites: boolean; flights: boolean; quakes: boolean; weather: boolean;
    nfz: boolean; ships: boolean; gpsJam: boolean; internetBlackout: boolean; groundTruth: boolean;
  };
  onToggleLayer: (layer: 'satellites' | 'flights' | 'quakes' | 'weather' | 'nfz' | 'ships' | 'gpsJam' | 'internetBlackout' | 'groundTruth') => void;
  onShareView?: () => string;
  shareTrigger?: number;
  sources?: import('../shared/SourceStatusChip').SourceStatusItem[];
  scopedLayerIds?: string[];
  /** Globe toggles the tracker's map profile offers (map-profile.ts). */
  offeredLayers?: ReadonlySet<string>;
  /** FLIR / NVG / CRT looks; off in the neutral and space profiles. */
  sensorLooks?: boolean;
  extraLayers?: { id: string; label: string; count: number; on: boolean; snapshotDate?: string }[];
  onToggleExtraLayer?: (id: string) => void;

  /* Detail card (when fact card is tapped on globe) */
  /** The selection card (audit F1); the Detail tab exists while it does. */
  detail?: ReactNode;

  /* Children: timeline bar component is passed in to avoid circular imports */
  timelineBar: ReactNode;
}

/* ── Snap points (px from bottom of viewport) ─────── */

const PEEK_HEIGHT = 116;
const HALF_RATIO = 0.50;
const FULL_RATIO = 0.85;

function getSnapY(state: SheetState, vh: number): number {
  switch (state) {
    case 'peek': return vh - PEEK_HEIGHT;
    case 'half': return vh * (1 - HALF_RATIO);
    case 'full': return vh * (1 - FULL_RATIO);
  }
}

/* ── Component ────────────────────────────────────── */

export default function GlobeMobileSheet(props: Props) {
  const {
    events, timeWindow, activeEventId,
    activeFilters, onToggleFilter, pointCounts, categories,
    visualMode, onVisualMode,
    layers, onToggleLayer, onShareView, shareTrigger, sources, scopedLayerIds, offeredLayers, sensorLooks = true, extraLayers = [], onToggleExtraLayer,
    missionTrajectory, telemetryRef, vectorsRef, vectorToggles, onToggleVector, onTrackSpacecraft,
    detail,
    timelineBar,
  } = props;

  const locale = useLocale();
  const info = useLayerInfo();
  const uid = useId();
  const familyGroups = groupByFamily(categories);
  // Opens low, over the timeline controls only: at 'half' it covered half
  // the globe before the reader had seen it (audit F3). A selection raises it.
  const [sheetState, setSheetState] = useState<SheetState>('peek');
  const [activeTab, setActiveTab] = useState<TabId>('timeline');
  const [translateY, setTranslateY] = useState<number | null>(null); // null = snapped
  const sheetRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ y: number; time: number; startTranslateY: number } | null>(null);
  const vhRef = useRef(typeof window !== 'undefined' ? window.innerHeight : 800);

  // Available tabs
  const tabs = useMemo<TabId[]>(() => {
    const tabIds: TabId[] = ['timeline'];
    if (missionTrajectory) tabIds.push('mission');
    tabIds.push('intel', 'filters');
    if (detail) tabIds.push('detail');
    return tabIds;
  }, [missionTrajectory, !!detail]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-switch to the detail tab when something is selected
  useEffect(() => {
    if (detail) {
      setActiveTab('detail');
      if (sheetState === 'peek') setSheetState('half');
    } else if (activeTab === 'detail') {
      setActiveTab('timeline');
    }
  }, [!!detail]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for viewport changes
  useEffect(() => {
    const onResize = () => { vhRef.current = window.innerHeight; };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Compute current Y
  const snapY = getSnapY(sheetState, vhRef.current);
  const currentY = translateY ?? snapY;

  /* ── Touch handling ──────────────────────────────── */

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const touch = e.touches[0];
    touchStartRef.current = {
      y: touch.clientY,
      time: Date.now(),
      startTranslateY: translateY ?? getSnapY(sheetState, vhRef.current),
    };
  }, [translateY, sheetState]);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.touches[0];
    const dy = touch.clientY - touchStartRef.current.y;
    const newY = Math.max(
      getSnapY('full', vhRef.current),
      Math.min(vhRef.current - 40, touchStartRef.current.startTranslateY + dy),
    );
    setTranslateY(newY);
  }, []);

  const onTouchEnd = useCallback(() => {
    if (!touchStartRef.current) return;
    const vh = vhRef.current;
    const endY = translateY ?? getSnapY(sheetState, vh);
    const dy = endY - touchStartRef.current.startTranslateY;
    const elapsed = Date.now() - touchStartRef.current.time;
    const velocity = dy / Math.max(elapsed, 1);

    // Determine target snap based on velocity or position
    const peekY = getSnapY('peek', vh);
    const halfY = getSnapY('half', vh);
    const fullY = getSnapY('full', vh);

    let target: SheetState;

    // Fast swipe detection
    if (Math.abs(velocity) > 0.5) {
      if (velocity < 0) {
        // Swiping up
        target = sheetState === 'peek' ? 'half' : 'full';
      } else {
        // Swiping down
        target = sheetState === 'full' ? 'half' : 'peek';
      }
    } else {
      // Position-based snap
      const distPeek = Math.abs(endY - peekY);
      const distHalf = Math.abs(endY - halfY);
      const distFull = Math.abs(endY - fullY);
      const minDist = Math.min(distPeek, distHalf, distFull);
      if (minDist === distFull) target = 'full';
      else if (minDist === distHalf) target = 'half';
      else target = 'peek';
    }

    touchStartRef.current = null;
    setTranslateY(null);
    setSheetState(target);
  }, [translateY, sheetState]);

  /* ── Tab click handler ──────────────────────────── */

  const handleTabClick = useCallback((tab: TabId) => {
    setActiveTab(tab);
    if (sheetState === 'peek' && tab !== 'timeline') {
      setSheetState('half');
    }
  }, [sheetState]);

  /* ── Date events for intel tab ──────────────────── */

  const windowEvents = useMemo(() => eventsInWindow(events, timeWindow), [events, timeWindow]);

  /* ── Render tab content ─────────────────────────── */

  const renderTimelineContent = () => (
    <div className="mobile-sheet-timeline">
      {timelineBar}
    </div>
  );

  const renderMissionContent = () => {
    if (!missionTrajectory || !telemetryRef) return null;
    return (
        <MissionCompact
          telemetryRef={telemetryRef}
          vehicle={missionTrajectory.vehicle}
          onTrackSpacecraft={onTrackSpacecraft}
          vectorsRef={vectorsRef}
          vectorToggles={vectorToggles}
          onToggleVector={onToggleVector}
        />
    );
  };

  const renderIntelContent = () => (
    <>
      <h2 className="mobile-sheet-title">
        {t('globe.intelFeed', locale)}
        <span className="wb-count">{windowEvents.total}</span>
      </h2>
      {windowEvents.total === 0 ? (
        <div className="mobile-sheet-empty">{t('globe.noEvents', locale)}</div>
      ) : (
        <>
          {windowEvents.days.map(day => (
            <div key={day.day}>
              {windowEvents.days.length > 1 && (
                <h3 className="mobile-sheet-sub">{formatDate(day.day, locale)}</h3>
              )}
              {day.events.map(ev => (
                <MobileEventCard key={ev.id} event={ev} isActive={activeEventId === ev.id} />
              ))}
            </div>
          ))}
          {windowEvents.total > windowEvents.shown && (
            <div className="mobile-sheet-empty">{tf('globe.eventsShown', locale, { n: windowEvents.shown, total: windowEvents.total })}</div>
          )}
        </>
      )}
    </>
  );

  type LayerToggleKey = Parameters<typeof onToggleLayer>[0];
  const MOBILE_LAYERS: { key: LayerToggleKey; label: TranslationKey; registryId?: string }[] = [
    { key: 'groundTruth', label: 'globe.factCards' },
    { key: 'nfz', label: 'globe.airspaceClosures', registryId: 'nfz' },
    { key: 'gpsJam', label: 'globe.gpsJamming', registryId: 'gps-jamming' },
    { key: 'internetBlackout', label: 'globe.internetBlackout', registryId: 'internet-blackouts' },
    { key: 'satellites', label: 'globe.satellites' },
    { key: 'flights', label: 'globe.flights' },
    { key: 'ships', label: 'globe.ships' },
    { key: 'quakes', label: 'globe.seismic' },
    { key: 'weather', label: 'globe.weather' },
  ];
  const mobileLayerRows: { key: string; name: string; color: string; on: boolean; origin?: LayerOrigin; onToggle: () => void }[] = [
    ...MOBILE_LAYERS
      .filter(l => (!offeredLayers || offeredLayers.has(l.key)) && (!l.registryId || !scopedLayerIds || scopedLayerIds.includes(l.registryId)))
      .map(l => ({ key: l.key, name: t(l.label, locale), color: GLOBE_LAYER_COLORS[l.key], on: layers[l.key], origin: layerOrigin(l.key), onToggle: () => onToggleLayer(l.key) })),
    ...extraLayers.map(l => ({
      key: l.id,
      name: l.label.startsWith('layers.') ? t(l.label as TranslationKey, locale) : l.label,
      color: (LAYER_COLORS as Record<string, string>)[l.id] ?? REFERENCE_LAYER_COLOR,
      on: l.on,
      origin: layerOrigin(l.id, l.snapshotDate),
      onToggle: () => onToggleExtraLayer?.(l.id),
    })),
  ];

  const renderFiltersContent = () => (
    <>
      <h2 className="mobile-sheet-title">{t('globe.categoryFilters', locale)}</h2>
      {familyGroups.map(g => (
        <div key={g.family} role="group" aria-labelledby={familyGroups.length > 1 ? `${uid}-family-${g.family}` : undefined} data-family={g.family}>
          {familyGroups.length > 1 && (
            <div className="mobile-sheet-sub" id={`${uid}-family-${g.family}`}>{t(`family.${g.family}`, locale)}</div>
          )}
          {g.cats.map(c => (
            <button
              key={c.id}
              type="button"
              className={`map-layer-item${activeFilters.has(c.id) ? ' active' : ''}`}
              onClick={() => onToggleFilter(c.id)}
              aria-pressed={activeFilters.has(c.id)}
              data-cat={c.id}
            >
              <span className="map-layer-dot" style={{ background: activeFilters.has(c.id) ? c.color : 'transparent', borderColor: c.color }} />
              <span className="map-layer-text">{c.label}</span>
              {activeFilters.has(c.id) && pointCounts[c.id] > 0 && (
                <span className="map-layer-count">{pointCounts[c.id]}</span>
              )}
            </button>
          ))}
        </div>
      ))}

      <h2 className="mobile-sheet-title">{t('globe.intelLayers', locale)}</h2>
      {sources && sources.length > 0 && (
        <div data-testid="mobile-source-status">
          <SourceStatusSummary items={sources} />
        </div>
      )}
      {groupLayers(mobileLayerRows, r => r.key).map(g => (
        <div key={g.group} role="group" aria-labelledby={`${uid}-group-${g.group}`} data-group={g.group}>
          <LayerGroupHeading group={g.group} id={`${uid}-group-${g.group}`} className="mobile-sheet-sub" />
          {g.rows.map(r => (
            <LayerRow key={r.key} id={r.key} name={r.name} color={r.color} on={r.on} onToggle={r.onToggle} origin={r.origin} infoOpen={info.open === r.key} onInfo={() => info.toggle(r.key)} />
          ))}
        </div>
      ))}

      {sensorLooks && (
        <>
          <h2 className="mobile-sheet-title">{t('globe.visualMode', locale)}</h2>
          <div className="globe-choices">
            {VISUAL_MODES.map(m => (
              <button key={m.id} type="button" className="wb-pill" onClick={() => onVisualMode(m.id)} aria-pressed={visualMode === m.id}>
                {visualModeName(m.id, locale)}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );

  const renderDetailContent = () => detail ?? null;

  const tabContent: Record<TabId, () => ReactNode> = {
    timeline: renderTimelineContent,
    mission: renderMissionContent,
    intel: renderIntelContent,
    filters: renderFiltersContent,
    detail: renderDetailContent,
  };

  const tabLabels: Record<TabId, string> = {
    timeline: t('globe.timeline', locale),
    mission: t('globe.mission', locale),
    intel: t('globe.intel', locale),
    filters: t('globe.filters', locale),
    detail: t('globe.detail', locale),
  };

  /* ── Sheet styles ───────────────────────────────── */

  const isAnimating = translateY === null;
  const sheetStyle: React.CSSProperties = {
    position: 'fixed',
    left: 0,
    right: 0,
    bottom: 0,
    height: `${vhRef.current}px`,
    transform: `translateY(${currentY}px)`,
    transition: isAnimating ? 'transform 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94)' : 'none',
    zIndex: 200,
  };

  return (
    <div
      ref={sheetRef}
      className="globe-mobile-sheet"
      data-sheet-state={sheetState}
      style={sheetStyle}
    >
      {/* Drag handle */}
      <div
        className="mobile-sheet-drag-area"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <div className="mobile-sheet-drag-handle" />
      </div>

      {/* Tab bar */}
      <div className="mobile-sheet-tabs">
        {onShareView && (
          <ShareViewButton buildUrl={onShareView} trigger={shareTrigger} compact className="mobile-sheet-share wb-pill wb-pill--icon" />
        )}
        {tabs.map(tab => (
          <button
            key={tab}
            type="button"
            className="mobile-sheet-tab"
            onClick={() => handleTabClick(tab)}
            aria-pressed={activeTab === tab}
          >
            {tabLabels[tab]}
            {tab === 'intel' && windowEvents.total > 0 && <span className="wb-count">{windowEvents.total}</span>}
          </button>
        ))}
      </div>

      {/* Content area */}
      <div className="mobile-sheet-content">
        {tabContent[activeTab]?.()}
      </div>
    </div>
  );
}

/* ── Sub-components ────────────────────────────────── */

/** Compact mission panel for mobile sheet */
function MissionCompact({
  telemetryRef,
  vehicle,
  onTrackSpacecraft,
  vectorsRef,
  vectorToggles,
  onToggleVector,
}: {
  telemetryRef: MutableRefObject<TelemetryState>;
  vehicle: string;
  onTrackSpacecraft?: () => void;
  vectorsRef?: MutableRefObject<VectorSet | null>;
  vectorToggles?: VectorToggles;
  onToggleVector?: (key: keyof VectorToggles) => void;
}) {
  const locale = useLocale();
  const phaseRef = useRef<HTMLSpanElement>(null);
  const altRef = useRef<HTMLElement>(null);
  const velRef = useRef<HTMLElement>(null);
  const moonDistRef = useRef<HTMLElement>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const tick = () => {
      const tel = telemetryRef.current;
      if (phaseRef.current) phaseRef.current.textContent = tel.currentPhase?.label ?? t('globe.preLaunch', locale);
      if (altRef.current) altRef.current.textContent = formatDistanceCompact(tel.altitudeKm);
      if (velRef.current) velRef.current.textContent = formatVelocityCompact(tel.velocityKmS);
      if (moonDistRef.current) moonDistRef.current.textContent = formatDistanceCompact(tel.distToMoonKm);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [telemetryRef]);

  return (
    <>
      <div className="mobile-mission-header">
        <span className="mission-name">{vehicle}</span>
        <span ref={phaseRef} className="mission-note">{t('globe.preLaunch', locale)}</span>
        {onTrackSpacecraft && (
          <button type="button" className="wb-pill" onClick={onTrackSpacecraft}>{t('globe.track', locale)}</button>
        )}
      </div>
      <dl className="mobile-mission-figures">
        <div><dt>{t('globe.altitude', locale)}</dt><dd ref={altRef}>0 km</dd></div>
        <div><dt>{t('globe.velocity', locale)}</dt><dd ref={velRef}>0 m/s</dd></div>
        <div><dt>{t('globe.moonDistance', locale)}</dt><dd ref={moonDistRef}>0 km</dd></div>
      </dl>
      {vectorToggles && onToggleVector && (
        <>
          <h2 className="mobile-sheet-title">{t('globe.vectors', locale)}</h2>
          {VECTORS.map(v => (
            <button
              key={v.key}
              type="button"
              className={`map-layer-item${vectorToggles[v.key] ? ' active' : ''}`}
              onClick={() => onToggleVector(v.key)}
              aria-pressed={vectorToggles[v.key]}
            >
              <span className="map-layer-dot" style={{ background: vectorToggles[v.key] ? VECTOR_COLORS[v.key] : 'transparent', borderColor: VECTOR_COLORS[v.key] }} />
              <span className="map-layer-text">{t(v.label, locale)}</span>
            </button>
          ))}
        </>
      )}
    </>
  );
}

/** Compact mobile event card */
function MobileEventCard({ event, isActive }: { event: FlatEvent; isActive: boolean }) {
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const thumb = firstThumbnail(event.media, { width: SMALL_THUMB_WIDTH })?.thumbnail;
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`mobile-event-card${isActive ? ' active' : ''}`}>
      <button
        type="button"
        className="mobile-event-card-header"
        aria-expanded={expanded}
        onClick={() => setExpanded(prev => !prev)}
      >
        {thumb && !imgFailed ? (
          <img
            className="mobile-event-card-thumb"
            src={thumb}
            alt=""
            width={60}
            height={44}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <span
            className="mobile-event-type-dot"
            style={{ background: eventGroupColor(eventTypeGroupId(event.type)) }}
          />
        )}
        <span className="mobile-event-title">{event.title}</span>
        <span className="mobile-event-expand" aria-hidden="true">{expanded ? '\u2212' : '+'}</span>
      </button>
      {expanded && (
        <div className="mobile-event-detail">
          <p>{event.detail}</p>
          {event.sources && event.sources.length > 0 && (
            <div className="map-event-sources">
              {event.sources.map((src, i) => (
                <span key={i} className={`source-chip t${src.tier}`}>
                  {src.url ? (
                    <a href={src.url} target="_blank" rel="noopener noreferrer">{src.name}</a>
                  ) : src.name}
                  <span className="map-event-tier">T{src.tier}</span>
                  {!src.url && <span className="map-event-pole">{t('sources.noLink', locale)}</span>}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Formatting helpers (compact for mobile) ─────── */

function formatDistanceCompact(km: number): string {
  if (km < 1) return `${(km * 1000).toFixed(0)} m`;
  if (km < 1000) return `${km.toFixed(0)} km`;
  return `${Math.round(km).toLocaleString('en-US')} km`;
}

function formatVelocityCompact(kmS: number): string {
  if (kmS < 0.001) return `${(kmS * 1000000).toFixed(0)} mm/s`;
  if (kmS < 1) return `${(kmS * 1000).toFixed(0)} m/s`;
  return `${kmS.toFixed(2)} km/s`;
}
