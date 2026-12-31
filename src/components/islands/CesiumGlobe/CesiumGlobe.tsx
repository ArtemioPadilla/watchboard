import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Viewer } from 'resium';
import {
  Camera,
  Cartesian3,
  JulianDate,
  Math as CesiumMath,
  Color,
  Rectangle,
  SceneMode,
  type Viewer as CesiumViewer,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { CesiumComponentRef } from 'resium';
import type { MapPoint, MapLine, KpiItem, Meta } from '../../../lib/schemas';
import { kpiChipDate, kpiChipDetail, kpiChipsThatFit, kpiChipValue } from '../../../lib/kpi-chip';
import { flightWindow } from '../../../lib/mission-window';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { buildCategoryIndex, filterCategories } from '../../../lib/map-style';
import { createCRTStage, createNVGStage, createThermalStage, createBloomStage, createPanopticStage, type VisualMode } from './cesium-shaders';
import { useCesiumCamera } from './useCesiumCamera';
import type { OrbitMode } from './useCesiumCamera';
import { useConflictData, type GenericEntityInfo } from './useConflictData';
import { useMissiles } from './useMissiles';
import CesiumControls from './CesiumControls';
import UnifiedTimelineBar from '../UnifiedTimelineBar';
import { isApprox } from '../../../lib/event-places-view';
import { itemsInWindow } from '../../../lib/map-compare';
import { SPEEDS_3D } from '../../../lib/timeline-bar-utils';
import {
  timelineSpans, rangeForDay, inSpans, isLiveTracker, defaultWindow, windowFromParams, windowEndingOn, timeViewParams, lineTimeFactor, latestBeforeWindow, recordRange, timeState,
  WINDOW_SPEEDS, type TimeWindow,
} from '../../../lib/time-window';
import { useWindowPlayback } from '../shared/useWindowPlayback';
import { useMotionPreference } from '../shared/useMotionPreference';
import EventsPanel from '../shared/EventsPanel';
import CesiumHud from './CesiumHud';
import { useSatellites } from './useSatellites';
import { useFlights } from './useFlights';
import { useEarthquakes } from './useEarthquakes';
import { useWeather } from './useWeather';
import { useNoFlyZones } from './useNoFlyZones';
import { useShips, getStoredAisKey, setStoredAisKey } from './useShips';
import { useGpsJamming } from './useGpsJamming';
import { useInternetBlackout } from './useInternetBlackout';
import { useGroundTruth } from './useGroundTruth';
import { useLunarMission } from './useLunarMission';
import { useMissionVectors, DEFAULT_VECTOR_TOGGLES, type VectorToggles } from './useMissionVectors';
import { useEngineExhaust } from './useEngineExhaust';
import SelectionCard, { type GenericSelection } from '../shared/SelectionCard';
import ReplayBar from '../shared/ReplayBar';
import { trackEvent } from '../../../lib/analytics';
import { useStoryReplay } from '../shared/useStoryReplay';
import { presetCamera } from '../../../lib/preset-camera';
import { MIN_TOUR_STEPS, replaySteps, replayWindow, type ReplayStep } from '../../../lib/story-replay';
import { useSelectionHalo } from './useSelectionHalo';
import {
  type MapSelection, selectionForClick, selectionToParam, selectionFromParam,
  reconcileSelection, withSelection, isolate, selectionAnchor, selectedPointIds, selectionDate,
} from '../../../lib/map-selection';
import RadioStationCard from '../shared/RadioStationCard';
import { isRadioStationProperties, type RadioStationProperties } from '../../../lib/radio-station';
import MissionIdentity from './MissionIdentity';
import MissionTelemetry from './MissionTelemetry';
import CollapsiblePanel from './CollapsiblePanel';
import { useLabelDeclutter } from './useLabelDeclutter';
import GlobeMobileSheet from './GlobeMobileSheet';
import type { MissionTrajectory } from '../../../lib/schemas';
import type { Entity } from 'cesium';
import { resolveLayout, type PanelId } from './layout-presets';
import IslandErrorBoundary from '../shared/IslandErrorBoundary';
import { readViewState, createViewStateWriter, type ViewState } from '../../../lib/view-state';
import { eventToSlug } from '../../../lib/event-slug';
import { trackerBbox } from '../../../lib/geo-sources';
import { layersForTracker } from '../../../lib/live-layers';
import type { SourceStatusItem } from '../shared/SourceStatusChip';
import DossierPanel from '../shared/DossierPanel';
import { useDossier } from '../shared/useDossier';
import { useFrontline, useGdacs, useStaticGeoLayer, DEEPSTATE_ENABLED } from './useGeoLayers';
import { useCountryBorders } from './useCountryBorders';
import { staticLayerMeta } from '../../../lib/geo-layer-schema';
import { IslandErrorFallback } from '../shared/IslandErrorFallback';
import { clipLabel, SELECTED_LABEL_MAX_CHARS } from '../../../lib/map-declutter';
import { GLOBE_COLORS } from '../../../lib/layer-colors';
import { t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import {
  GLOBE_LAYER_KEYS,
  initialGlobeLayers,
  offeredGlobeLayers,
  profileFeatures,
  type GlobeLayerKey,
  type MapProfile,
} from '../../../lib/map-profile';

export interface CesiumGlobeProps {
  points: MapPoint[];
  lines: MapLine[];
  kpis: KpiItem[];
  meta: Meta;
  events?: FlatEvent[];
  cameraPresets?: Record<string, { lon: number; lat: number; alt: number; pitch: number; heading: number; label?: string }>;
  categories?: { id: string; label: string; color: string }[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  weatherPoints?: { lat: number; lon: number; label: string }[];
  trackerSlug?: string;
  /** Feed layer ids from tracker.json map.liveLayers (E5). */
  liveLayers?: string[];
  /** Static GeoJSON layer ids from tracker.json map.staticLayers (E5). */
  staticLayers?: string[];
  /** tracker.json map.radioCountryCodes — scopes the radio-towers/radio-stations layers to these ISO codes. */
  radioCountryCodes?: string[];
  isHistorical?: boolean;
  endDate?: string;
  clocks?: { label: string; timeZone: string }[];
  missionTrajectory?: MissionTrajectory | null;
  globeLayout?: 'default' | 'mission' | 'disaster';
  layoutOverrides?: Record<string, string[]>;
  /** resolveMapProfile(config) (map-profile.ts); neutral when absent. */
  mapProfile?: MapProfile;
}


// Today's date for mode detection
const TODAY = new Date().toISOString().split('T')[0];

/** Layer keys accepted in the `layers` URL parameter (ADR-0001); defined in map-profile.ts. */
export { GLOBE_LAYER_KEYS };

// ── Time helpers ──

function dateToMs(dateStr: string): number {
  return new Date(dateStr + 'T00:00:00Z').getTime();
}

function msToDateStr(ms: number): string {
  return new Date(ms).toISOString().split('T')[0];
}

export default function CesiumGlobe(props: CesiumGlobeProps) {
  return (
    <IslandErrorBoundary
      fallback={
        <IslandErrorFallback
          feature="the 3D globe"
          style={{ width: '100%', height: '100%', margin: 0, maxWidth: 'none' }}
        />
      }
    >
      <CesiumGlobeInner {...props} />
    </IslandErrorBoundary>
  );
}

function CesiumGlobeInner({ points, lines, kpis, meta, events = [], cameraPresets = {}, categories = [], mapCenter, mapBounds, weatherPoints, trackerSlug, liveLayers = [], staticLayers = [], radioCountryCodes, isHistorical = false, endDate, clocks, missionTrajectory, globeLayout, layoutOverrides, mapProfile }: CesiumGlobeProps) {
  const trackerBboxMemo = useMemo(() => trackerBbox(mapBounds ?? null, mapCenter ?? null), [mapBounds, mapCenter]);
  const flightFallback = useMemo(() => (mapCenter ? { lat: mapCenter.lat, lon: mapCenter.lon } : undefined), [mapCenter]);
  const layout = resolveLayout(globeLayout, layoutOverrides);
  const hasPanelInSlot = (slot: string, panel: PanelId) =>
    (layout.slots[slot as keyof typeof layout.slots] ?? []).includes(panel);

  const viewerRef = useRef<CesiumComponentRef<CesiumViewer> | null>(null);
  const creditDivRef = useRef<HTMLDivElement | null>(null);
  if (!creditDivRef.current && typeof document !== 'undefined') {
    creditDivRef.current = document.createElement('div');
  }
  const [cesiumViewer, setCesiumViewer] = useState<CesiumViewer | null>(null);
  const { flyTo, flyToPosition, startOrbit, stopOrbit } = useCesiumCamera(viewerRef, cameraPresets);

  // ── Shareable view state (URL) — read once on mount, written debounced ──
  // client:only island, so reading window here cannot cause a hydration mismatch.
  const urlViewRef = useRef<ViewState>(readViewState([...GLOBE_LAYER_KEYS, 'deepstate-frontline', 'gdacs-alerts', ...staticLayers]));
  const viewWriterRef = useRef(createViewStateWriter(500));
  const [urlEventSlug, setUrlEventSlug] = useState<string | undefined>(urlViewRef.current.event);
  const [urlEventId, setUrlEventId] = useState<string | null>(null);
  const [shareTrigger, setShareTrigger] = useState(0);

  // ── Filters ──
  // One index for colour, label and filter id of every category the data uses.
  // An undeclared id is grouped under "Other" instead of vanishing (map-style.ts).
  const catIndex = useMemo(() => buildCategoryIndex(categories), [categories]);
  const usedCatIds = useMemo(
    () => [...new Set([...points.map(p => p.cat), ...lines.map(l => l.cat)])],
    [points, lines],
  );
  const [activeFilters, setActiveFilters] = useState<Set<string>>(
    () => new Set(filterCategories(categories, usedCatIds, '').map(c => c.id).filter(id => !urlViewRef.current.hide?.includes(id))),
  );
  // A link carries the ones that are off (`hide`).
  const hidden = useMemo(() => filterCategories(categories, usedCatIds, '').map(c => c.id).filter(id => !activeFilters.has(id)), [categories, usedCatIds, activeFilters]);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  // One selection (audit F1): tracker data (point, line or pile) or one
  // thing picked on a live layer — never both, never a carousel of five.
  const [selection, setSelection] = useState<MapSelection | null>(() => selectionFromParam(urlViewRef.current.sel, points, lines));
  const [genericSel, setGenericSel] = useState<(GenericSelection & { entity?: Entity }) | null>(null);
  const [isolated, setIsolated] = useState(false);
  const [selectedRadioFeature, setSelectedRadioFeature] = useState<RadioStationProperties | { osmId: string; name: string | null; heightM: number | null; radioBand: string } | null>(null);

  // ── Visual mode ──
  const [visualMode, setVisualMode] = useState<VisualMode>('normal');

  // ── Map profile (audit F2): what this kind of tracker draws and offers ──
  const features = useMemo(() => profileFeatures(mapProfile), [mapProfile]);
  const scopedLayers = useMemo(() => layersForTracker(trackerSlug ?? ''), [trackerSlug]);
  const offeredLayers = useMemo(
    () => offeredGlobeLayers(features, scopedLayers.map(l => l.id)),
    [features, scopedLayers],
  );

  // ── Live data layer toggles ──
  // Defaults by profile; `layers=` in a link means the sender chose exactly
  // these (possibly none), minus any this tracker does not offer.
  const [layers, setLayers] = useState<Record<GlobeLayerKey, boolean>>(
    () => initialGlobeLayers(features, offeredLayers, urlViewRef.current.layers),
  );

  // ── E5 layers: frontline (per tracker), GDACS (global), static GeoJSON (per tracker) ──
  const wantFrontline = liveLayers.includes('deepstate-frontline') && DEEPSTATE_ENABLED;
  const [extraLayers, setExtraLayers] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = { 'gdacs-alerts': false };
    if (wantFrontline) init['deepstate-frontline'] = true;
    for (const id of staticLayers) init[id] = false;
    const fromUrl = urlViewRef.current.layers;
    if (fromUrl) for (const k of Object.keys(init)) init[k] = fromUrl.includes(k);
    return init;
  });
  const toggleExtraLayer = useCallback((id: string) => setExtraLayers(prev => ({ ...prev, [id]: !prev[id] })), []);

  // ── Events panel (default collapsed) ──
  const [eventsOpen, setEventsOpen] = useState(false);

  // ── KPI strip compact ──
  const [showAllKpis, setShowAllKpis] = useState(false);
  const [kpiRoom, setKpiRoom] = useState(() => kpiChipsThatFit(window.innerWidth));
  const locale = useLocale();
  const filterCats = useMemo(
    () => filterCategories(categories, usedCatIds, t('map.otherCategory', locale)),
    [categories, usedCatIds, locale],
  );

  // ── Satellite FOV footprints ──
  const [showFov, setShowFov] = useState(false);

  // ── HUD visibility ──
  const [showHud, setShowHud] = useState(true);
  // The HUD's coordinates read as noise to most readers: off by default (audit F3).
  const [showCoords, setShowCoords] = useState(false);

  // ── Vector overlays ──
  const [vectorToggles, setVectorToggles] = useState<VectorToggles>(DEFAULT_VECTOR_TOGGLES);

  const handleToggleVector = (key: keyof VectorToggles) => {
    setVectorToggles(prev => ({ ...prev, [key]: !prev[key] }));
  };

  // ── Orbit mode ──
  const [orbitMode, setOrbitMode] = useState<OrbitMode>('off');

  // ── Mobile detection ──
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => { setIsMobile(window.innerWidth <= 768); setKpiRoom(kpiChipsThatFit(window.innerWidth)); };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // ── AIS API key (user-provided, stored in localStorage) ──
  const [aisApiKey, setAisApiKey] = useState(() => getStoredAisKey());
  const handleAisKeyChange = useCallback((key: string) => {
    setStoredAisKey(key);
    setAisApiKey(key);
  }, []);

  // ── Timeline (plan F4, time-window.ts): the same window as the 2D map ──
  // A live tracker's range reaches today and opens there; a historical one
  // opens on everything, with no LIVE and no wall clock. A mission keeps
  // its continuous simulated clock (SPEEDS_3D); every other tracker plays
  // the window one histogram bar at a time.
  const live = isLiveTracker(isHistorical, endDate, TODAY);
  const isMission = !!missionTrajectory;
  const itemDates = useMemo(
    () => [...points.filter(p => !p.base).map(p => p.date), ...lines.map(l => l.date), ...events.map(e => e.resolvedDate)],
    [points, lines, events],
  );
  // A finished story with a long epilogue gets two spans (period, afterwards).
  const spans = useMemo(
    () => timelineSpans({ dates: [...points.map(p => p.date), ...lines.map(l => l.date), ...events.map(e => e.resolvedDate)], today: TODAY, live, endDate }),
    [points, lines, events, live, endDate],
  );
  // A shared line opens with its day at the end of the window.
  const urlLine = selection?.kind === 'line' ? lines.find(l => l.id === selection.id) : undefined;
  const flight = useMemo(() => missionTrajectory && flightWindow(missionTrajectory, TODAY), [missionTrajectory]);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>(() => {
    const opening = defaultWindow(spans.period, live, itemDates);
    const { date, from } = urlViewRef.current;
    const linked = date ?? from;
    if (linked) return windowFromParams({ date, from }, rangeForDay(spans, linked), opening);
    // A mission that is over opens on its flight: on today it drew the craft where it came down in April, as if it still flew.
    if (flight && inSpans(spans, flight.end)) return flight;
    if (urlLine && inSpans(spans, urlLine.date) && urlLine.date < opening.end) return windowEndingOn(opening, urlLine.date, rangeForDay(spans, urlLine.date));
    return opening;
  });
  // The range the bar shows: the span the window ends in.
  const dateRange = useMemo(() => rangeForDay(spans, timeWindow.end), [spans, timeWindow.end]);
  const currentDate = timeWindow.end;
  const currentDateRef = useRef(currentDate);
  currentDateRef.current = currentDate;
  // The date goes in the URL only once the reader has moved the time.
  const [timeTouched, setTimeTouched] = useState(() => !!(urlViewRef.current.date || urlViewRef.current.from));
  const windowRef = useRef({ win: timeWindow, touched: timeTouched });
  windowRef.current = { win: timeWindow, touched: timeTouched };

  const [isPlaying, setIsPlaying] = useState(false);
  // Reduced motion (src/lib/motion.ts): arcs drawn whole, nothing pulses.
  const { still } = useMotionPreference();
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(isMission ? 3600 : WINDOW_SPEEDS[0].value);

  // Continuous simulation time (ms since epoch): satellites, the terminator,
  // the mission. It follows the wall clock while a live tracker shows today.
  const followNowRef = useRef(live && currentDate >= TODAY);
  const simTimeRef = useRef<number>(followNowRef.current ? Date.now() : flight?.end === currentDate ? Date.parse(missionTrajectory!.splashdownTime) : dateToMs(currentDate));
  const rafIdRef = useRef<number>(0);
  const lastFrameRef = useRef<number>(0);
  const lastDateUpdateRef = useRef<number>(0); // throttle the window at high speeds

  /** The window, moved so it ends on `date` (its length kept). */
  const endWindowOn = useCallback((date: string) => {
    setTimeWindow(prev => (prev.end === date ? prev : windowEndingOn(prev, date, rangeForDay(spans, date))));
  }, [spans]);

  // Live traffic (flights, ships) only while today is shown and the clock is real.
  const liveNow = live && currentDate >= TODAY && (!isPlaying || (isMission && playbackSpeed <= 1));
  const mode: 'historical' | 'live' = liveNow ? 'live' : 'historical';

  // Every tracker but a mission: the window moves one bar per tick and loops,
  // over the part of the range the bar draws.
  const record = useMemo(() => recordRange(dateRange, [...events.map(e => e.resolvedDate), ...lines.map(l => l.date)]), [dateRange, events, lines]);
  useWindowPlayback(isPlaying && !isMission, playbackSpeed, timeWindow.start < record.min ? dateRange : record, setTimeWindow);

  // ── A mission: RAF-based continuous playback ──
  useEffect(() => {
    if (!isPlaying || !isMission) {
      lastFrameRef.current = 0;
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
      return;
    }

    const tick = (timestamp: number) => {
      if (lastFrameRef.current === 0) {
        lastFrameRef.current = timestamp;
        rafIdRef.current = requestAnimationFrame(tick);
        return;
      }

      const deltaMs = Math.min(timestamp - lastFrameRef.current, 100); // cap to avoid jumps
      lastFrameRef.current = timestamp;

      simTimeRef.current += deltaMs * playbackSpeed;

      // Sync Cesium clock every frame for smooth day/night terminator
      const viewer = viewerRef.current?.cesiumElement;
      if (viewer && !viewer.isDestroyed()) {
        viewer.clock.currentTime = JulianDate.fromDate(new Date(simTimeRef.current));
        viewer.clock.multiplier = playbackSpeed;
      }

      // In live mode (1x), clamp to real time; otherwise clamp to end of timeline
      const now = Date.now();
      const maxMs = dateToMs(dateRange.max) + 86400000;
      const clampMs = playbackSpeed <= 1 ? Math.min(now, maxMs) : maxMs;

      if (simTimeRef.current >= clampMs) {
        simTimeRef.current = clampMs;
        if (playbackSpeed > 1) {
          setIsPlaying(false);
          endWindowOn(dateRange.max);
          return;
        }
      }

      const newDate = msToDateStr(simTimeRef.current);

      // Throttle state updates to max 5Hz to avoid entity churn at high speeds
      if (newDate !== currentDateRef.current && timestamp - lastDateUpdateRef.current >= 200) {
        lastDateUpdateRef.current = timestamp;
        endWindowOn(newDate > dateRange.max ? dateRange.max : newDate);
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    };
  }, [isPlaying, isMission, playbackSpeed, dateRange.max, endWindowOn]);

  // Every tracker but a mission: the simulated clock sits on the window's
  // last day, or follows the wall clock while a live tracker shows today.
  useEffect(() => {
    if (isMission) return;
    const sync = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer || viewer.isDestroyed()) return;
      viewer.clock.currentTime = JulianDate.fromDate(new Date(simTimeRef.current));
      viewer.clock.multiplier = 1;
      viewer.scene.requestRender();
    };
    if (live && currentDate >= TODAY && followNowRef.current && !isPlaying) {
      simTimeRef.current = Date.now();
      sync();
      const id = setInterval(() => { simTimeRef.current = Date.now(); sync(); }, 1000);
      return () => clearInterval(id);
    }
    // A time picked inside the day (intraday row) is kept.
    if (msToDateStr(simTimeRef.current) !== currentDate) {
      simTimeRef.current = dateToMs(currentDate);
      sync();
    }
  }, [isMission, live, currentDate, isPlaying]);

  // A replay in progress ("How it unfolded", below) ends when the reader
  // takes the time over, leaving the window where the reader puts it.
  const replayBase = useRef<TimeWindow | null>(null);
  const replayOpener = useRef<HTMLElement | null>(null);
  const replayRef = useRef<{ active: boolean; stop: () => void }>({ active: false, stop: () => {} });
  const endReplayForReader = useCallback(() => {
    if (!replayRef.current.active) return;
    replayBase.current = null;
    replayOpener.current = null;
    replayRef.current.stop();
  }, []);

  const togglePlay = useCallback(() => {
    endReplayForReader();
    setTimeTouched(true);
    setIsPlaying(prev => {
      if (!prev && isMission) {
        // A mission restarts from the beginning once past the end.
        const maxMs = dateToMs(dateRange.max) + 86400000;
        if (flight && currentDateRef.current === flight.end && simTimeRef.current >= Date.parse(missionTrajectory!.splashdownTime)) {
          // Opened on its landing: played, the flight goes from the launch.
          simTimeRef.current = Date.parse(missionTrajectory!.launchTime);
          setTimeWindow({ start: flight.start, end: flight.start });
        } else if (simTimeRef.current >= maxMs) {
          simTimeRef.current = dateToMs(dateRange.min);
          setTimeWindow({ start: dateRange.min, end: dateRange.min });
        }
      }
      return !prev;
    });
  }, [dateRange, isMission, endReplayForReader, flight, missionTrajectory]);

  /** LIVE: the same window, ending today, on the wall clock. */
  const goLive = useCallback(() => {
    followNowRef.current = true;
    simTimeRef.current = Date.now();
    endWindowOn(dateRange.max);
    if (isMission) {
      setPlaybackSpeed(1); // a mission plays in real time
      setIsPlaying(true);
    } else {
      setIsPlaying(false);
    }
  }, [dateRange.max, endWindowOn, isMission]);

  /** The reader moved the window (bar, presets, handles): playback stops there. */
  const changeWindow = useCallback((win: TimeWindow) => {
    endReplayForReader();
    followNowRef.current = true;
    setIsPlaying(false);
    setTimeTouched(true);
    simTimeRef.current = dateToMs(win.end);
    setTimeWindow(win);
  }, [endReplayForReader]);

  // The map lags its events (plan F4b): a window with nothing the globe
  // draws says so in the bar and offers the latest day it has.
  const latestOnMap = useMemo(
    () => latestBeforeWindow([...points.filter(p => !p.base).map(p => p.date), ...lines.map(l => l.date)], timeWindow),
    [points, lines, timeWindow],
  );
  const showLatest = useCallback(() => {
    if (latestOnMap) changeWindow(windowEndingOn(timeWindow, latestOnMap, rangeForDay(spans, latestOnMap)));
  }, [latestOnMap, timeWindow, spans, changeWindow]);

  /** A date picked elsewhere (an event, a selection): the window ends there. */
  const handleDateChange = useCallback((date: string) => {
    if (!inSpans(spans, date)) return;
    followNowRef.current = true;
    setTimeTouched(true);
    simTimeRef.current = dateToMs(date); // midnight of that day
    endWindowOn(date);
  }, [spans, endWindowOn]);

  // Intra-day time scrub — sets simTimeRef to exact ms within the day
  const handleTimeChange = useCallback((ms: number) => {
    followNowRef.current = false;
    setTimeTouched(true);
    simTimeRef.current = ms;
    endWindowOn(msToDateStr(ms));
  }, [endWindowOn]);

  // ── Filtering ──
  const toggleFilter = (cat: string) => {
    // Turned off, it takes the selection with it, as on the 2D map.
    if (activeFilters.has(cat)) {
      const stays = (it: { cat: string }) => catIndex.resolve(it.cat).filterId !== cat;
      setSelection(prev => reconcileSelection(prev, points.filter(stays), lines.filter(stays)));
    }
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const toggleLayer = (layer: 'satellites' | 'flights' | 'quakes' | 'weather' | 'nfz' | 'ships' | 'gpsJam' | 'internetBlackout' | 'groundTruth') => {
    setLayers(prev => ({ ...prev, [layer]: !prev[layer] }));
  };

  const handleOrbitMode = useCallback((mode: OrbitMode) => {
    setOrbitMode(mode);
    if (mode === 'off') {
      stopOrbit();
    } else {
      startOrbit(mode, 3);
    }
  }, [startOrbit, stopOrbit]);

  // The window's lines and the ghosts just before it (time-window.ts
  // lineTimeFactor). Its last day goes to useMissiles (drawn, and flown in
  // the conflict profile); the days before are static arcs (useConflictData).
  const datedPoints = useMemo(() => points.filter(p => p.base || p.date <= currentDate), [points, currentDate]);
  const datedLines = useMemo(() => lines.filter(l => lineTimeFactor(l.date, timeWindow) > 0), [lines, timeWindow]);
  const { points: filteredPoints, lines: visibleLines } = useMemo(
    () => withSelection(selection, datedPoints, datedLines, cat => activeFilters.has(catIndex.resolve(cat).filterId)),
    [selection, datedPoints, datedLines, activeFilters, catIndex],
  );
  const pastLines = useMemo(() => visibleLines.filter(l => l.date < currentDate), [visibleLines, currentDate]);
  const currentLines = useMemo(() => visibleLines.filter(l => l.date === currentDate), [visibleLines, currentDate]);

  // A selection the dates left out is dropped; a pile shrinks. "Only this"
  // ends with the selection.
  useEffect(() => {
    setSelection(prev => reconcileSelection(prev, datedPoints, datedLines));
  }, [datedPoints, datedLines]);
  useEffect(() => { if (!selection) setIsolated(false); }, [selection]);
  const isolatedView = useMemo(
    () => (isolated && selection ? isolate(selection, filteredPoints, visibleLines) : null),
    [isolated, selection, filteredPoints, visibleLines],
  );
  const shownPoints = isolatedView ? isolatedView.points : filteredPoints;
  const shownPastLines = useMemo(() => (isolatedView ? isolatedView.lines.filter(l => l.date < currentDate) : pastLines), [isolatedView, pastLines, currentDate]);
  const shownCurrentLines = useMemo(() => (isolatedView ? isolatedView.lines.filter(l => l.date === currentDate) : currentLines), [isolatedView, currentLines, currentDate]);
  const selectedIds = useMemo(() => selectedPointIds(selection), [selection]);
  // The selection's day, marked on the timeline.
  const markDate = useMemo(() => selectionDate(selection, points, lines) ?? undefined, [selection, points, lines]);

  // What each category has in these dates (bases always), as on the 2D map.
  const pointCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const it of [...filteredPoints, ...visibleLines]) {
      if (!('base' in it && it.base) && timeState(it.date, timeWindow) !== 'in') continue;
      const id = catIndex.resolve(it.cat).filterId;
      counts[id] = (counts[id] ?? 0) + 1;
    }
    return counts;
  }, [filteredPoints, visibleLines, timeWindow, catIndex]);
  const onMap = useMemo(() => {
    const bases = filteredPoints.filter(p => p.base).length;
    const inWindow = itemsInWindow(filteredPoints, visibleLines, timeWindow);
    return { inWindow, bases, earlier: filteredPoints.length + visibleLines.length - bases - inWindow };
  }, [filteredPoints, visibleLines, timeWindow]);
  const anyApprox = useMemo(() => points.some(isApprox), [points]);

  // ── Post-processing shader management ──
  useEffect(() => {
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer) return;

    const stages = viewer.scene.postProcessStages;
    stages.removeAll();

    if (visualMode === 'normal') {
      stages.add(createBloomStage());
    } else if (visualMode === 'crt') {
      stages.add(createCRTStage());
    } else if (visualMode === 'nvg') {
      stages.add(createNVGStage());
    } else if (visualMode === 'thermal') {
      stages.add(createThermalStage());
    } else if (visualMode === 'panoptic') {
      stages.add(createPanopticStage());
    }
  }, [visualMode]);

  // Initial camera position + store viewer in state for hooks
  const handleViewerReady = useCallback((viewer: CesiumViewer) => {
    const center = mapCenter || { lon: 0, lat: 0 };
    const opening = Object.values(cameraPresets)[0];
    const firstPreset = opening && presetCamera(opening);
    const initLon = firstPreset?.lon ?? center.lon;
    const initLat = firstPreset?.lat ?? center.lat;
    const initAlt = firstPreset?.alt ?? 3_000_000;

    Camera.DEFAULT_VIEW_RECTANGLE = Rectangle.fromDegrees(
      initLon - 20, initLat - 15, initLon + 20, initLat + 15,
    );
    viewer.scene.backgroundColor = Color.fromCssColorString(GLOBE_COLORS.space);
    viewer.scene.globe.baseColor = Color.fromCssColorString(GLOBE_COLORS.sea);


    // Lighting — day/night terminator
    viewer.scene.globe.enableLighting = true;

    // Atmosphere glow
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show = true;
      viewer.scene.skyAtmosphere.brightnessShift = -0.3;
      viewer.scene.skyAtmosphere.saturationShift = -0.2;
    }
    viewer.scene.globe.showGroundAtmosphere = true;

    // Subtle fog for depth
    viewer.scene.fog.enabled = true;
    viewer.scene.fog.density = 0.0002;

    // Initial position: a shared URL wins over the tracker's first preset.
    const u = urlViewRef.current;
    const hasUrlCamera = u.lat !== undefined && u.lon !== undefined;
    viewer.camera.setView({
      destination: hasUrlCamera
        ? Cartesian3.fromDegrees(u.lon!, u.lat!, u.alt ?? initAlt)
        : Cartesian3.fromDegrees(initLon, initLat, initAlt),
      orientation: {
        heading: CesiumMath.toRadians(hasUrlCamera ? (u.heading ?? 0) : (firstPreset?.heading ?? 0)),
        pitch: CesiumMath.toRadians(hasUrlCamera ? (u.pitch ?? -90) : (firstPreset?.pitch ?? -90)),
        roll: 0,
      },
    });

    setCesiumViewer(viewer);
  }, [cameraPresets, mapCenter]);

  // The canvas is the whole picture and had no role and no name (A11Y-06).
  // It points at the text alternative: the events panel lists what it shows.
  useEffect(() => {
    if (!cesiumViewer) return;
    const canvas = cesiumViewer.scene.canvas;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', t('a11y.globeCanvas', locale));
  }, [cesiumViewer, locale]);

  /** Current camera as view-state fields; undefined before the viewer exists. */
  const readCamera = useCallback((): Pick<ViewState, 'lat' | 'lon' | 'alt' | 'heading' | 'pitch'> => {
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer || viewer.isDestroyed()) return {};
    const c = viewer.camera.positionCartographic;
    return {
      lat: CesiumMath.toDegrees(c.latitude),
      lon: CesiumMath.toDegrees(c.longitude),
      alt: c.height,
      heading: CesiumMath.toDegrees(viewer.camera.heading),
      pitch: CesiumMath.toDegrees(viewer.camera.pitch),
    };
  }, []);

  const layersRef = useRef(layers);
  layersRef.current = layers;
  const extraLayersRef = useRef(extraLayers);
  extraLayersRef.current = extraLayers;
  const urlEventRef = useRef(urlEventSlug);
  urlEventRef.current = urlEventSlug;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const buildViewState = useCallback((): ViewState => ({
    ...readCamera(),
    layers: [...GLOBE_LAYER_KEYS.filter(k => layersRef.current[k]), ...Object.keys(extraLayersRef.current).filter(k => extraLayersRef.current[k])],
    ...timeViewParams(windowRef.current.win, windowRef.current.touched, live, dateRange.max),
    ...(urlEventRef.current ? { event: urlEventRef.current } : {}),
    sel: selectionToParam(selectionRef.current),
    hide: hiddenRef.current,
  }), [readCamera, live, dateRange.max]);

  // Write the URL after the camera settles.
  useEffect(() => {
    if (!cesiumViewer) return;
    const writer = viewWriterRef.current;
    const onMoveEnd = () => writer.write(buildViewState());
    cesiumViewer.camera.moveEnd.addEventListener(onMoveEnd);
    onMoveEnd();
    return () => {
      cesiumViewer.camera.moveEnd.removeEventListener(onMoveEnd);
      writer.cancel();
    };
  }, [cesiumViewer, buildViewState]);

  // ...and when layers, date or the open event change.
  useEffect(() => {
    if (!cesiumViewer) return;
    viewWriterRef.current.write(buildViewState());
  }, [cesiumViewer, layers, extraLayers, timeWindow, timeTouched, urlEventSlug, selection, hidden, buildViewState]);

  // `?event=` opens that event: jump the scrubber to its date, open the
  // intel panel, and fly to its map point when one shares the event id.
  useEffect(() => {
    if (!cesiumViewer || !urlViewRef.current.event) return;
    const slug = urlViewRef.current.event;
    const ev = events.find(e => eventToSlug(e.resolvedDate, e.id) === slug);
    if (!ev) { setUrlEventSlug(undefined); return; }
    handleDateChange(ev.resolvedDate);
    setEventsOpen(true);
    setUrlEventSlug(slug);
    setUrlEventId(ev.id);
    const pt = points.find(p => p.id === ev.id);
    if (pt) setSelection({ kind: 'point', id: pt.id });
    if (pt && urlViewRef.current.lat === undefined) {
      flyToPosition({ lon: pt.lon, lat: pt.lat, alt: 400_000, duration: 1.5 });
    }
  }, [cesiumViewer, events, points, flyToPosition]);

  const buildShareUrl = useCallback(() => viewWriterRef.current.flush(buildViewState()), [buildViewState]);

  // ── Conflict data (imperative entities) — points + past arcs ──
  const shownPointsRef = useRef(shownPoints);
  shownPointsRef.current = shownPoints;
  const handlePointSelect = useCallback((point: MapPoint | null) => {
    setGenericSel(null);
    setSelection(point ? selectionForClick(shownPointsRef.current, point) : null);
  }, []);
  const handleLineSelect = useCallback((lineId: string) => {
    setGenericSel(null);
    setSelection({ kind: 'line', id: lineId });
  }, []);
  const clearSelection = useCallback(() => { setSelection(null); setGenericSel(null); }, []);
  // A numbered marker (useGlobeClusters): the group opens as a stack in the card.
  const handleStackSelect = useCallback((ids: string[]) => {
    setGenericSel(null);
    setSelection(ids.length === 1 ? { kind: 'point', id: ids[0] } : { kind: 'stack', ids });
  }, []);
  const clusterName = useCallback(
    (lead: MapPoint, n: number, earlier: number) => tf('map.clusterLabel', locale, { n, place: lead.label }) + (earlier > 0 ? ` · ${tf('map.clusterEarlier', locale, { n: earlier })}` : ''),
    [locale],
  );

  const handleEntitySelect = useCallback((info: GenericEntityInfo) => {
    if (info.description) {
      try {
        const props = JSON.parse(info.description);
        if (isRadioStationProperties(props) || typeof props.osmId === 'string') {
          setSelectedRadioFeature(props);
          return;
        }
      } catch { /* not a static-layer entity description; fall through */ }
    }
    setSelection(null);
    setGenericSel({ name: info.name, description: info.description, position: info.position, entity: info.entity });
  }, []);
  // ── Click dossier (E4): right-click / long-press on terrain ──
  const dossier = useDossier();
  const handleGroundClick = useCallback((pos: { lat: number; lon: number }) => {
    dossier.open({ lat: pos.lat, lon: pos.lon });
  }, [dossier.open]);
  // A background click clears the selection, or ends a replay (below).
  const dismissRef = useRef<() => void>(clearSelection);
  const handleBackgroundClick = useCallback(() => dismissRef.current(), []);
  useConflictData(cesiumViewer, shownPoints, shownPastLines, handlePointSelect, handleEntitySelect, handleGroundClick, categories, {
    onLineSelect: handleLineSelect,
    onBackgroundClick: handleBackgroundClick,
    selectedPointIds: selectedIds,
    active: !!selection,
    features,
    timeWindow,
    aging: live || isPlaying,
    still,
    onStackSelect: handleStackSelect,
    clusterName,
  });
  // Every label on the globe (points and overlays) placed by priority, never
  // overlapping; none while something is selected, which the halo names.
  useLabelDeclutter(cesiumViewer, !selection && !genericSel);

  // ── The selection drawn on the globe: ring + name, or a glow over the arc ──
  const haloAnchor = useMemo(() => (selection && selection.kind !== 'line' ? selectionAnchor(selection, points, lines) : null), [selection, points, lines]);
  const haloName = selection?.kind === 'point' ? points.find(p => p.id === selection.id)?.label
    : selection?.kind === 'stack' ? tf('selection.stackCount', locale, { n: selection.ids.length })
    : selection?.kind === 'line' ? lines.find(l => l.id === selection.id)?.label
    : genericSel?.name;
  // The card holds the whole name; the tag on the globe stays short.
  const haloLabel = haloName ? clipLabel(haloName, SELECTED_LABEL_MAX_CHARS) : undefined;
  useSelectionHalo(cesiumViewer, {
    at: haloAnchor ?? (genericSel && !genericSel.entity ? genericSel.position : null),
    follow: genericSel?.entity ?? null,
    label: haloLabel,
    lineId: selection?.kind === 'line' ? selection.id : undefined,
  });
  const centreSelection = useCallback(() => {
    const at = selectionAnchor(selection, points, lines) ?? genericSel?.position ?? null;
    if (at) flyToPosition({ lon: at.lon, lat: at.lat, alt: 600_000, duration: 1.2 });
  }, [selection, genericSel, points, lines, flyToPosition]);
  // Come from the 2D map with an item chosen: the globe goes to it.
  const arrived = useRef(false);
  useEffect(() => {
    if (!cesiumViewer || arrived.current) return;
    arrived.current = true;
    if (urlViewRef.current.sel && urlViewRef.current.lat === undefined) centreSelection();
  }, [cesiumViewer, centreSelection]);
  const showSelectionOnTimeline = useCallback((date: string) => {
    setIsPlaying(false);
    handleDateChange(date);
  }, [handleDateChange]);
  // An event with a map point of its own id: opening it in the events panel selects that point.
  const locatableIds = useMemo(() => {
    const ids = new Set(points.map(p => p.id));
    return new Set(events.filter(e => ids.has(e.id)).map(e => e.id));
  }, [points, events]);
  const locateEvent = useCallback((eventId: string) => {
    const pt = points.find(p => p.id === eventId);
    if (!pt) return;
    if (pt.date > currentDateRef.current) handleDateChange(pt.date);
    setGenericSel(null);
    setSelection({ kind: 'point', id: pt.id });
    flyToPosition({ lon: pt.lon, lat: pt.lat, alt: 600_000, duration: 1.2 });
  }, [points, handleDateChange, flyToPosition]);

  // "How it unfolded" (audit F6, story-replay.ts): the window's items, or a pile's,
  // one at a time in the order they happened. Each step selects its item,
  // flies to it and ends the window on its day; the end puts back the
  // reader's window.
  const replayable = useMemo(() => {
    const shownCat = (cat: string) => activeFilters.has(catIndex.resolve(cat).filterId);
    return replaySteps({ points: points.filter(p => shownCat(p.cat)), lines: lines.filter(l => shownCat(l.cat)), events, window: timeWindow });
  }, [points, lines, events, timeWindow, activeFilters, catIndex]);
  const replay = useStoryReplay({
    still,
    onStep: (step, i, steps) => {
      const win = replayWindow(steps, i, replayBase.current ?? windowRef.current.win);
      followNowRef.current = true;
      setIsPlaying(false);
      setTimeTouched(true);
      simTimeRef.current = dateToMs(win.end);
      setTimeWindow(win);
      setIsolated(false);
      setGenericSel(null);
      setSelection({ kind: step.kind, id: step.id });
      flyToPosition({ lon: step.lon, lat: step.lat, alt: 1_000_000, duration: 1.8 });
    },
    onEnd: () => {
      const base = replayBase.current;
      if (base) {
        simTimeRef.current = dateToMs(base.end);
        setTimeWindow(base);
      }
      replayBase.current = null;
      setSelection(null);
      replayOpener.current?.focus?.({ preventScroll: true });
      replayOpener.current = null;
    },
  });
  replayRef.current = { active: replay.active, stop: replay.stop };
  const startReplay = replay.start;
  const beginReplay = useCallback((steps: ReplayStep[]) => {
    if (steps.length === 0) return;
    replayBase.current = windowRef.current.win;
    replayOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    trackEvent('map_replay_started', { steps: steps.length, context: '3d' });
    startReplay(steps);
  }, [startReplay]);
  const replayPile = useMemo(() => (
    selection?.kind === 'stack'
      ? () => beginReplay(replaySteps({ points, lines, events, window: timeWindow, only: selection.ids }))
      : undefined
  ), [selection, points, lines, events, timeWindow, beginReplay]);
  const replayStep = replay.active ? replay.steps[replay.index] : undefined;
  const replayItemLabel = replayStep
    ? (replayStep.kind === 'point' ? points.find(p => p.id === replayStep.id)?.label : lines.find(l => l.id === replayStep.id)?.label)
    : undefined;
  // Clearing the selection during a replay ends the replay.
  const dismissSelection = replay.active ? replay.stop : clearSelection;
  dismissRef.current = dismissSelection;

  // ── Current-date arcs + animated missiles ──
  useMissiles(cesiumViewer, shownCurrentLines, currentDate, isPlaying, categories, features, still);

  // ── Satellite targets — strike/retaliation points for targeting lines ──
  const satTargets = useMemo(
    () => filteredPoints
      .filter(p => catIndex.resolve(p.cat).family === 'kinetic')
      .map(p => ({ lon: p.lon, lat: p.lat })),
    [filteredPoints, catIndex],
  );

  // ── External data layers (synced to timeline) ──
  // Coastlines and borders: the globe has no imagery layer, so without these
  // the markers sat on a featureless black sphere (F-06).
  const borders = useCountryBorders(cesiumViewer);
  const { count: satCount, groupCounts: satGroupCounts, fovCount: satFovCount, status: satStatus, updatedAt: satUpdatedAt, error: satError } = useSatellites(cesiumViewer, layers.satellites, simTimeRef, showFov, satTargets);
  const { count: flightCount, status: flightStatus, updatedAt: flightUpdatedAt, error: flightError } = useFlights(cesiumViewer, layers.flights && mode === 'live' && playbackSpeed <= 1, flightFallback);
  const { count: quakeCount, status: quakeStatus, updatedAt: quakeUpdatedAt, error: quakeError } = useEarthquakes(cesiumViewer, layers.quakes, currentDate, trackerBboxMemo);
  const { count: weatherCount, status: weatherStatus, updatedAt: weatherUpdatedAt, error: weatherError } = useWeather(cesiumViewer, layers.weather, currentDate, trackerBboxMemo, weatherPoints ?? null);
  const { count: nfzCount } = useNoFlyZones(cesiumViewer, layers.nfz, currentDate);
  const { count: shipCount } = useShips(cesiumViewer, layers.ships && mode === 'live' && playbackSpeed <= 1, aisApiKey);
  const { count: gpsJamCount } = useGpsJamming(cesiumViewer, layers.gpsJam, currentDate);
  const { count: internetBlackoutCount } = useInternetBlackout(cesiumViewer, layers.internetBlackout, currentDate);
  const { count: groundTruthCount } = useGroundTruth(cesiumViewer, layers.groundTruth, points, events, currentDate);
  const frontline = useFrontline(cesiumViewer, wantFrontline && !!extraLayers['deepstate-frontline']);
  const gdacs = useGdacs(cesiumViewer, !!extraLayers['gdacs-alerts']);
  const static0 = useStaticGeoLayer(cesiumViewer, staticLayers[0] ?? null, !!extraLayers[staticLayers[0] ?? ''], radioCountryCodes);
  const static1 = useStaticGeoLayer(cesiumViewer, staticLayers[1] ?? null, !!extraLayers[staticLayers[1] ?? ''], radioCountryCodes);
  const static2 = useStaticGeoLayer(cesiumViewer, staticLayers[2] ?? null, !!extraLayers[staticLayers[2] ?? ''], radioCountryCodes);
  const staticResults = [static0, static1, static2];
  const extraLayerDefs = useMemo(() => {
    const defs: { id: string; label: string; count: number; status: string; updatedAt: number | null; error?: string; dateLabel?: string; snapshotDate?: string }[] = [];
    if (wantFrontline) defs.push({ id: 'deepstate-frontline', label: 'layers.frontline', count: frontline.count, status: frontline.status, updatedAt: frontline.updatedAt, error: frontline.error, dateLabel: frontline.label });
    defs.push({ id: 'gdacs-alerts', label: 'layers.gdacs', count: gdacs.count, status: gdacs.status, updatedAt: gdacs.updatedAt, error: gdacs.error, dateLabel: gdacs.label });
    staticLayers.slice(0, 3).forEach((id, i) => {
      const meta = staticLayerMeta(id);
      if (meta) defs.push({ id, label: meta.label, count: staticResults[i].count, status: staticResults[i].status, updatedAt: staticResults[i].updatedAt, error: staticResults[i].error, snapshotDate: staticResults[i].label });
    });
    return defs;
  }, [wantFrontline, frontline, gdacs, staticLayers, static0, static1, static2]);

  // ── Lunar mission trajectory ──
  const { telemetryRef, positionRef, trackSpacecraft } = useLunarMission(cesiumViewer, missionTrajectory ?? null, simTimeRef);
  const { vectorsRef } = useMissionVectors(cesiumViewer, missionTrajectory ?? null, simTimeRef, vectorToggles);
  useEngineExhaust(cesiumViewer, positionRef, vectorsRef, simTimeRef);

  // The toolbar's guided tour is the replay from its first item, with its
  // Previous, Next and End. It used to pick its shot by the simulated hour,
  // which on a live tracker is now: it opened on the last one and stayed.
  const toggleTour = useCallback(() => {
    if (replay.active) { replay.stop(); return; }
    handleOrbitMode('off');
    beginReplay(replayable);
  }, [replay.active, replay.stop, handleOrbitMode, beginReplay, replayable]);

  // Drop the event from the URL only when the user closes the intel panel,
  // not on mount (the panel starts closed before the ?event= effect runs).
  const prevEventsOpen = useRef(eventsOpen);
  useEffect(() => {
    if (prevEventsOpen.current && !eventsOpen && urlEventSlug) {
      setUrlEventSlug(undefined);
      setUrlEventId(null);
    }
    prevEventsOpen.current = eventsOpen;
  }, [eventsOpen, urlEventSlug]);

  // ── Escape key to dismiss floating card ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      const isInput = !!tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable);
      if (!isInput && (e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShareTrigger(n => n + 1);
        return;
      }
      if (e.key === 'Escape' && dossier.target) { dossier.close(); return; }
      if (e.key === 'Escape' && (selection || genericSel)) clearSelection();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selection, genericSel, clearSelection, dossier.target, dossier.close]);

  // ── Sync Cesium clock for day/night terminator ──
  useEffect(() => {
    if (!cesiumViewer || cesiumViewer.isDestroyed()) return;
    const julianDate = JulianDate.fromDate(new Date(simTimeRef.current));
    cesiumViewer.clock.currentTime = julianDate;
  }, [cesiumViewer, currentDate]);

  const selectionCard = (variant: '3d' | 'sheet') => ((selection || genericSel) ? (
    <SelectionCard
      variant={variant}
      selection={selection}
      generic={genericSel}
      points={points}
      lines={lines}
      categories={categories}
      events={events}
      window={timeWindow}
      trackerSlug={trackerSlug}
      isolated={isolated}
      onClose={dismissSelection}
      onCenter={centreSelection}
      onShowOnTimeline={showSelectionOnTimeline}
      onToggleIsolate={() => setIsolated(v => !v)}
      onPick={setSelection}
      onReplayPile={replayPile}
      replay={replayStep ? (
        <ReplayBar
          step={replayStep}
          index={replay.index}
          total={replay.steps.length}
          playing={replay.playing}
          onPrev={replay.prev}
          onNext={replay.next}
          onToggle={replay.toggle}
          onClose={replay.stop}
          titleLang={locale !== 'en' && replayStep.eventId ? 'en' : undefined}
          itemLabel={replayItemLabel}
        />
      ) : undefined}
    />
  ) : null);

  const totalLines = shownPastLines.length + shownCurrentLines.length;

  // ── Stats data (for timeline bar + mobile sheet) ──
  const stats = useMemo(() => ({
    locations: shownPoints.length,
    vectors: totalLines,
    onMap,
    sats: layers.satellites && satCount > 0 ? satCount : undefined,
    fov: layers.satellites && showFov && satFovCount > 0 ? satFovCount : undefined,
    flights: mode === 'live' && layers.flights && flightCount > 0 ? flightCount : undefined,
    flightStatus: mode === 'live' && layers.flights ? flightStatus : undefined,
    quakes: layers.quakes && quakeCount > 0 ? quakeCount : undefined,
    wx: layers.weather && weatherCount > 0 ? weatherCount : undefined,
    nfz: layers.nfz && nfzCount > 0 ? nfzCount : undefined,
    ships: mode === 'live' && layers.ships && shipCount > 0 ? shipCount : undefined,
    shipNoKey: mode === 'live' && layers.ships && !aisApiKey,
    gpsJam: layers.gpsJam && gpsJamCount > 0 ? gpsJamCount : undefined,
    internetBlackout: layers.internetBlackout && internetBlackoutCount > 0 ? internetBlackoutCount : undefined,
    groundTruth: layers.groundTruth && groundTruthCount > 0 ? groundTruthCount : undefined,
    historical: mode === 'historical',
  }), [shownPoints.length, totalLines, onMap, layers, satCount, satFovCount, showFov, flightCount, flightStatus, quakeCount, weatherCount, nfzCount, shipCount, aisApiKey, gpsJamCount, internetBlackoutCount, groundTruthCount, mode]);

  // Per-source status for the HUD chip and the degraded-sources list.
  const sourceItems = useMemo<SourceStatusItem[]>(() => {
    const items: SourceStatusItem[] = [];
    const push = (id: string, label: string, on: boolean, st: { status: string; updatedAt: number | null; error?: string }) => {
      if (!on) return;
      items.push({ id, label, status: st.status as SourceStatusItem['status'], updatedAt: st.updatedAt, error: st.error });
    };
    if (borders.status === 'error') items.push({ id: 'borders', label: 'Coastlines & borders', status: 'error', updatedAt: null, error: borders.error });
    push('satellites', 'Satellites', layers.satellites, { status: satStatus, updatedAt: satUpdatedAt, error: satError });
    push('flights', 'Flights', layers.flights && mode === 'live', { status: flightStatus, updatedAt: flightUpdatedAt, error: flightError });
    push('earthquakes', 'Earthquakes', layers.quakes, { status: quakeStatus, updatedAt: quakeUpdatedAt, error: quakeError });
    push('weather', 'Weather', layers.weather, { status: weatherStatus, updatedAt: weatherUpdatedAt, error: weatherError });
    for (const d of extraLayerDefs) {
      if (!extraLayers[d.id]) continue;
      if (d.snapshotDate) items.push({ id: d.id, label: d.label, status: 'ok', snapshotDate: d.snapshotDate });
      else items.push({ id: d.id, label: d.label, status: d.status as SourceStatusItem['status'], updatedAt: d.updatedAt, error: d.error });
    }
    for (const spec of scopedLayers) {
      if (spec.kind !== 'snapshot') continue;
      const on = (spec.id === 'nfz' && layers.nfz) || (spec.id === 'gps-jamming' && layers.gpsJam) || (spec.id === 'internet-blackouts' && layers.internetBlackout);
      if (on) items.push({ id: spec.id, label: spec.attribution.source, status: 'ok', snapshotDate: spec.snapshotDate });
    }
    return items;
  }, [borders.status, borders.error, scopedLayers, layers, extraLayers, extraLayerDefs, mode, satStatus, satUpdatedAt, satError, flightStatus, flightUpdatedAt, flightError, quakeStatus, quakeUpdatedAt, quakeError, weatherStatus, weatherUpdatedAt, weatherError]);

  return (
    <div className="globe-wrapper">
      {/* Operation header */}
      <div className="globe-slot globe-slot--top-center">
        <div className="globe-header">
          <div className="globe-header-op">{meta.operationName}</div>
          <div className="globe-header-dateline">{meta.dateline}</div>
        </div>
      </div>

      <div className="globe-canvas">
        <Viewer
          ref={(e: any) => {
            viewerRef.current = e;
            const v = e?.cesiumElement;
            if (v && v !== cesiumViewer) handleViewerReady(v);
          }}
          full
          // No base imagery layer. Cesium would otherwise request its default
          // Ion asset, which 401s and never renders; the globe shows
          // scene.globe.baseColor with coastlines and borders drawn by
          // useCountryBorders (Natural Earth 1:110m) and the overlays on top.
          baseLayer={false}
          sceneMode={SceneMode.SCENE3D}
          animation={false}
          baseLayerPicker={false}
          fullscreenButton={false}
          geocoder={false}
          homeButton={false}
          infoBox={false}
          navigationHelpButton={false}
          sceneModePicker={false}
          selectionIndicator={false}
          timeline={false}
          vrButton={false}
          creditContainer={creditDivRef.current!}
        />
      </div>

      {/* Military HUD overlay */}
      <CesiumHud
        viewer={cesiumViewer}
        visible={showHud}
        visualMode={visualMode}
        simTimeRef={simTimeRef}
        currentDate={currentDate}
        hudMode={features.militaryHud ? layout.hudMode : 'civilian'}
        hideBottomLeftHud={(layout.slots['bottom-left'] ?? []).length > 0}
        hideTopRightHud={(layout.slots['top-right'] ?? []).length > 0}
        showCoords={showCoords}
        sources={sourceItems}
      />

      {/* Mission Identity — bottom-left (mission preset only) */}
      {hasPanelInSlot('bottom-left', 'mission-identity') && missionTrajectory && (
        <div className="globe-slot globe-slot--bottom-left">
          <MissionIdentity
            telemetryRef={telemetryRef}
            vehicle={missionTrajectory.vehicle}
            onTrackSpacecraft={trackSpacecraft}
          />
        </div>
      )}

      {/* Right column — stacked panels */}
      <div className="globe-slot globe-slot--right">
        {dossier.target && (
          <DossierPanel
            loading={dossier.loading}
            error={dossier.error}
            dossier={dossier.dossier}
            onClose={dossier.close}
            basePath={(import.meta as any).env?.BASE_URL ?? '/'}
            className="globe-dossier"
          />
        )}
        {/* Intel feed: one control. It sat inside a collapsed "Intel" pill
            that opened a second INTEL button, and an event opened from the URL
            or the timeline went into a panel nobody could see (audit F3). */}
        {hasPanelInSlot('right', 'intel') && (
          <EventsPanel
            variant="globe"
            events={events}
            window={timeWindow}
            isOpen={eventsOpen}
            onToggle={() => setEventsOpen(prev => !prev)}
            activeEventId={urlEventId ?? undefined}
            locatableIds={locatableIds}
            onLocate={locateEvent}
          />
        )}

        {/* Telemetry (mission preset only). It steps aside for the events:
            on a laptop both left the list 21 px, and the bar below keeps
            the altitude and the speed. */}
        {hasPanelInSlot('right', 'telemetry') && missionTrajectory && !eventsOpen && (
          <CollapsiblePanel id="telemetry" label={t('globe.telemetry', locale)} defaultExpanded={true}>
            <MissionTelemetry telemetryRef={telemetryRef} vectorsRef={vectorsRef} vectorToggles={vectorToggles} />
          </CollapsiblePanel>
        )}
      </div>

      {/* The selection card (desktop); phones show it in the sheet's Detail tab */}
      {!isMobile && selectionCard('3d')}

      {/* A tracker with nothing mapped says so, as the 2D map does (its
          globe page is still built, though no button offers it). */}
      {!isMission && points.length === 0 && lines.length === 0 && (
        <div className="map-empty globe-empty" role="status" data-testid="globe-empty">
          {t('map.emptyTracker', locale)}
        </div>
      )}

      {selectedRadioFeature && (
        <RadioStationCard station={selectedRadioFeature} onClose={() => setSelectedRadioFeature(null)} className="globe-radio-card" />
      )}

      {/* Enhanced Timeline — desktop only */}
      {!isMobile && (
        <div className="globe-slot globe-slot--bottom">
          <UnifiedTimelineBar
            context="3d"
            categories={categories}
            range={dateRange}
            spans={spans}
            window={timeWindow}
            onWindowChange={changeWindow}
            onReplay={replay.active ? undefined : () => beginReplay(replayable)}
            replayCount={replayable.length}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            speeds={isMission ? SPEEDS_3D : WINDOW_SPEEDS}
            events={events}
            lines={lines}
            onTogglePlay={togglePlay}
            onSpeedChange={setPlaybackSpeed}
            live={live}
            onGoLive={goLive}
            onTimeChange={handleTimeChange}
            simTimeRef={simTimeRef}
            showIntraday={live || isMission}
            markDate={markDate}
            latestOnMap={isMission ? null : latestOnMap}
            onShowLatest={showLatest}
            stats={stats}
            clocks={clocks}
            showMissionHeader={layout.missionTimelineHeader}
            missionTrajectory={missionTrajectory}
            telemetryRef={layout.missionTimelineHeader ? telemetryRef : undefined}
          />
        </div>
      )}

      {/* KPI strip — top-right */}
      {hasPanelInSlot('top-right', 'kpi-strip') && (
        <div className="globe-slot globe-slot--top-right">
          <div className={`globe-kpi-strip${showAllKpis ? ' expanded' : ''}`}>
            {/* One line per KPI: the figure and its label; the whole value,
                the change and the date are in the tooltip (kpi-chip.ts). */}
            {kpis.slice(0, showAllKpis ? kpis.length : kpiRoom).map(k => {
              const detail = kpiChipDetail(k);
              const dated = kpiChipDate(k, new Date(), locale);
              return (
                <div key={k.id} className="globe-kpi wb-panel" title={detail}>
                  <span className="globe-kpi-value" aria-hidden="true">{kpiChipValue(k.value)}</span>
                  <span className="globe-kpi-label" aria-hidden="true">{k.label}</span>
                  {dated && <span className="globe-kpi-date" aria-hidden="true">{dated}</span>}
                  <span className="sr-only">{detail}</span>
                </div>
              );
            })}
            {kpis.length > kpiRoom && (
              <button
                type="button"
                className="wb-pill wb-pill--over"
                onClick={() => setShowAllKpis(p => !p)}
                aria-expanded={showAllKpis}
                aria-label={showAllKpis ? t('a11y.fewerIndicators', locale) : `+${kpis.length - kpiRoom} ${t('a11y.moreIndicators', locale)}`}
              >
                {showAllKpis ? '\u2212' : `+${kpis.length - kpiRoom}`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Overlay controls toolbar. It is a column of icons and stays put: its
          collapse arrow was a stray, unlabelled "▾" beside it (audit F3). */}
      <div className="globe-slot globe-slot--left">
          <CesiumControls
            activeFilters={activeFilters}
            onToggleFilter={toggleFilter}
            pointCounts={pointCounts}
            anyApprox={anyApprox}
            onCameraPreset={flyTo}
            visualMode={visualMode}
            onVisualMode={setVisualMode}
            layers={layers}
            onToggleLayer={toggleLayer}
          onShareView={buildShareUrl}
          sources={sourceItems}
          scopedLayerIds={scopedLayers.map(l => l.id)}
          offeredLayers={offeredLayers}
          sensorLooks={features.sensorLooks}
          extraLayers={extraLayerDefs.map(d => ({ id: d.id, label: d.label, count: d.count, on: !!extraLayers[d.id], snapshotDate: d.snapshotDate }))}
          onToggleExtraLayer={toggleExtraLayer}
          shareTrigger={shareTrigger}
            satGroupCounts={satGroupCounts}
            showFov={showFov}
            onToggleFov={() => setShowFov(prev => !prev)}
            fovCount={satFovCount}
            aisApiKey={aisApiKey}
            onAisApiKeyChange={handleAisKeyChange}
            showHud={showHud}
            onToggleHud={features.militaryHud ? () => setShowHud(prev => !prev) : undefined}
            showCoords={showCoords}
            onToggleCoords={showHud ? () => setShowCoords(prev => !prev) : undefined}
            orbitMode={orbitMode}
            onOrbitMode={handleOrbitMode}
            cameraPresets={cameraPresets}
            categories={filterCats}
            tourActive={replay.active}
            onToggleTour={replay.active || replayable.length >= MIN_TOUR_STEPS ? toggleTour : undefined}
            vectorToggles={missionTrajectory ? vectorToggles : undefined}
            onToggleVector={handleToggleVector}
          />
      </div>

      {/* Mobile bottom sheet — replaces all desktop panels on small screens */}
      {isMobile && (
        <GlobeMobileSheet
          timeWindow={timeWindow}
          events={events}
          missionTrajectory={missionTrajectory}
          telemetryRef={layout.missionTimelineHeader ? telemetryRef : undefined}
          showMissionHeader={layout.missionTimelineHeader}
          vectorsRef={vectorsRef}
          vectorToggles={missionTrajectory ? vectorToggles : undefined}
          onToggleVector={handleToggleVector}
          onTrackSpacecraft={trackSpacecraft}
          eventsOpen={eventsOpen}
          onToggleEvents={() => setEventsOpen(prev => !prev)}
          activeEventId={urlEventId ?? undefined}
          activeFilters={activeFilters}
          onToggleFilter={toggleFilter}
          pointCounts={pointCounts}
          anyApprox={anyApprox}
          categories={filterCats}
          visualMode={visualMode}
          onVisualMode={setVisualMode}
          layers={layers}
          onToggleLayer={toggleLayer}
          onShareView={buildShareUrl}
          sources={sourceItems}
          scopedLayerIds={scopedLayers.map(l => l.id)}
          offeredLayers={offeredLayers}
          sensorLooks={features.sensorLooks}
          extraLayers={extraLayerDefs.map(d => ({ id: d.id, label: d.label, count: d.count, on: !!extraLayers[d.id], snapshotDate: d.snapshotDate }))}
          onToggleExtraLayer={toggleExtraLayer}
          shareTrigger={shareTrigger}
          detail={selectionCard('sheet')}
          timelineBar={
            <UnifiedTimelineBar
              context="3d"
              categories={categories}
              range={dateRange}
              spans={spans}
              window={timeWindow}
              onWindowChange={changeWindow}
              onReplay={replay.active ? undefined : () => beginReplay(replayable)}
              replayCount={replayable.length}
              isPlaying={isPlaying}
              playbackSpeed={playbackSpeed}
              speeds={isMission ? SPEEDS_3D : WINDOW_SPEEDS}
              events={events}
              lines={lines}
              onTogglePlay={togglePlay}
              onSpeedChange={setPlaybackSpeed}
              live={live}
              onGoLive={goLive}
              onTimeChange={handleTimeChange}
              simTimeRef={simTimeRef}
              showIntraday={live || isMission}
              markDate={markDate}
              latestOnMap={isMission ? null : latestOnMap}
              onShowLatest={showLatest}
              stats={stats}
              clocks={clocks}
              showMissionHeader={layout.missionTimelineHeader}
              missionTrajectory={missionTrajectory}
              telemetryRef={layout.missionTimelineHeader ? telemetryRef : undefined}
            />
          }
        />
      )}

    </div>
  );
}
