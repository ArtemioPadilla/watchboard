import { useState, useEffect, useMemo, useCallback, useRef, useId } from 'react';
import { t, tf } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import { trackEvent } from '../../lib/analytics';
import type { MapPoint, MapLine } from '../../lib/schemas';
import type { FlatEvent } from '../../lib/timeline-utils';
import type { MapCategory } from '../../lib/map-utils';
import { buildCategoryIndex, filterCategories, groupByFamily, OTHER_CATEGORY_ID } from '../../lib/map-style';
import {
  type MapSelection, selectionForClick, selectionToParam, selectionFromParam,
  reconcileSelection, isolate, withSelection, selectionAnchor, selectedPointIds, selectionDate, clearOfCard,
} from '../../lib/map-selection';
import SelectionCard from './shared/SelectionCard';
import CategoryMark from './shared/CategoryMark';
import { isApprox } from '../../lib/event-places-view';
import ReplayBar from './shared/ReplayBar';
import { useStoryReplay } from './shared/useStoryReplay';
import { useMotionPreference } from './shared/useMotionPreference';
import { replaySteps, replayWindow, type ReplayStep } from '../../lib/story-replay';
import { COMPARE_START_PCT, defaultCompareDays, earlierWindow, itemsInWindow, linesFor, pointsUpTo, type CompareOffset } from '../../lib/map-compare';
import type { Map as LeafletMapInstance } from 'leaflet';
import {
  timelineSpans, rangeForDay, inSpans, isLiveTracker, defaultWindow, windowFromParams, windowEndingOn, timeViewParams, lineTimeFactor, latestBeforeWindow, recordRange, timeState, isAncient,
  WINDOW_SPEEDS, type TimeWindow,
} from '../../lib/time-window';
import { useWindowPlayback } from './shared/useWindowPlayback';
import LeafletMap, { moveQuietly } from './LeafletMap';
import type { ViewBounds } from './LeafletMap';
import MapCompare from './MapCompare';
import UnifiedTimelineBar from './UnifiedTimelineBar';
import EventsPanel from './shared/EventsPanel';
import MapLayerToggles from './MapLayerToggles';
import { useMapOverlays } from './useMapOverlays';
import type { LayerState } from './useMapOverlays';
import { readViewState, createViewStateWriter, type ViewState } from '../../lib/view-state';
import { layersForTracker } from '../../lib/live-layers';
import DossierPanel from './shared/DossierPanel';
import { useDossier } from './shared/useDossier';
import RadioStationCard from './shared/RadioStationCard';
import GeoLayersLeaflet from './GeoLayersLeaflet';
import { useFrontlineData, useGdacsData, useStaticGeoLayerData, DEEPSTATE_ENABLED } from './useGeoLayersData';
import { staticLayerMeta } from '../../lib/geo-layer-schema';
import type { GeoLayer } from '../../lib/geo-layer-schema';
import { filterByCountry } from '../../lib/radio-icons';
import { profileFeatures, type MapProfile } from '../../lib/map-profile';
import { frameForPoints } from '../../lib/map-declutter';
import { formatSnapshotDate } from './shared/SourceStatusChip';
import { sameView, type MapView } from '../../lib/map-view';

/** Layer keys accepted in the `layers` URL parameter (ADR-0001). */
export const MAP_LAYER_KEYS = [
  'noFlyZones', 'gpsJamming', 'internetBlackout', 'earthquakes', 'weather', 'flights', 'terminator', 'factCards',
] as const satisfies readonly (keyof LayerState)[];
import { useMapFlights } from './useMapFlights';
import { useTerminator } from './useTerminator';
import IslandErrorBoundary from './shared/IslandErrorBoundary';
import { IslandErrorFallback } from './shared/IslandErrorFallback';

interface Props {
  points: MapPoint[];
  lines: MapLine[];
  events: FlatEvent[];
  categories?: MapCategory[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  /** Optional named weather sample points from tracker.json (globe.weatherPoints). */
  weatherPoints?: { lat: number; lon: number; label: string }[];
  /** Used to scope snapshot layers (live-layers.ts). */
  trackerSlug?: string;
  liveLayers?: string[];
  staticLayers?: string[];
  /** tracker.json map.radioCountryCodes — scopes the radio-towers/radio-stations layers to these ISO codes. */
  radioCountryCodes?: string[];
  /** resolveMapProfile(config) — neutral when absent. */
  mapProfile?: MapProfile;
  /** `temporal: historical` (time-window.ts): no LIVE, opens on everything. */
  isHistorical?: boolean;
  endDate?: string;
  /** The map sits in a page that scrolls: on a touch screen one finger scrolls it and two move the map. */
  pageScroll?: boolean;
  /** The filters were opened from the topic's own button: the layers show with them, and their × closes both. */
  onCloseLayers?: () => void;
}

export default function IntelMap(props: Props) {
  return (
    <IslandErrorBoundary
      fallback={<IslandErrorFallback feature="the intelligence map" />}
    >
      <IntelMapInner {...props} />
    </IslandErrorBoundary>
  );
}

function IntelMapInner({ points, lines, events, categories, mapCenter, mapBounds, weatherPoints, trackerSlug, liveLayers = [], staticLayers = [], radioCountryCodes, mapProfile, isHistorical = false, endDate, pageScroll = false, onCloseLayers }: Props) {
  // The tracker's own categories, passed down to LeafletMap so catColor()
  // resolves colours without a module singleton. An undeclared category is
  // grouped under one "Other" filter instead of vanishing (map-style.ts).
  const mapCategories = useMemo(() => categories ?? [], [categories]);
  const catIndex = useMemo(() => buildCategoryIndex(mapCategories), [mapCategories]);
  const usedCatIds = useMemo(
    () => [...new Set([...points.map(p => p.cat), ...lines.map(l => l.cat)])],
    [points, lines],
  );
  const [selectedRadioFeature, setSelectedRadioFeature] = useState<any | null>(null);

  // ── Time (audit F4, time-window.ts): one window [start, end], read the
  // same way as on the globe. A live tracker's range reaches today.
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const live = isLiveTracker(isHistorical, endDate, today);
  const itemDates = useMemo(
    () => [...points.filter(p => !p.base).map(p => p.date), ...lines.map(l => l.date), ...events.map(e => e.resolvedDate)],
    [points, lines, events],
  );
  // A finished story with a long epilogue gets two spans (period, afterwards).
  const spans = useMemo(
    () => timelineSpans({ dates: [...points.map(p => p.date), ...lines.map(l => l.date), ...events.map(e => e.resolvedDate)], today, live, endDate }),
    [points, lines, events, today, live, endDate],
  );

  // Shareable view state: client:only island, so reading window is safe.
  const urlView = useMemo(() => readViewState([...MAP_LAYER_KEYS, 'deepstate-frontline', 'gdacs-alerts', ...staticLayers]), [staticLayers]);
  // ── Filters ── (a link carries the ones that are off, `hide`)
  const catIds = useMemo(() => filterCategories(mapCategories, usedCatIds, '').map(c => c.id), [mapCategories, usedCatIds]);
  const [activeFilters, setActiveFilters] = useState<Set<string>>(() => new Set(catIds.filter(id => !urlView.hide?.includes(id))));
  const hidden = useMemo(() => catIds.filter(id => !activeFilters.has(id)), [catIds, activeFilters]);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const viewWriter = useMemo(() => createViewStateWriter(500), []);
  // One selection (audit F1): a point, a line or a pile of points on one
  // spot, drawn on the map and shown in SelectionCard. A shared link
  // carries it as `sel` (view-state.ts).
  const [selection, setSelection] = useState<MapSelection | null>(() => selectionFromParam(urlView.sel, points, lines));
  const [isolated, setIsolated] = useState(false);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>(() => {
    const opening = defaultWindow(spans.period, live, itemDates);
    const linked = urlView.date ?? urlView.from;
    if (linked) return windowFromParams({ date: urlView.date, from: urlView.from }, rangeForDay(spans, linked), opening);
    // A shared line opens with its day at the end of the window.
    const line = selection?.kind === 'line' ? lines.find(l => l.id === selection.id) : undefined;
    if (line && inSpans(spans, line.date) && line.date < opening.end) return windowEndingOn(opening, line.date, rangeForDay(spans, line.date));
    return opening;
  });
  // The range the bar shows: the span the window ends in.
  const dateRange = useMemo(() => rangeForDay(spans, timeWindow.end), [spans, timeWindow.end]);
  // The window's last day: what "the date" means everywhere else.
  const currentDate = timeWindow.end;
  // The date goes in the URL only once the reader has moved the time (plan
  // F4): a live tracker's link then opens on the day it is read.
  const [timeTouched, setTimeTouched] = useState(() => !!(urlView.date || urlView.from));
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(WINDOW_SPEEDS[0].value);
  const [eventsOpen, setEventsOpen] = useState(false);

  // ── Map profile (audit F2): which layers this kind of tracker offers ──
  const features = useMemo(() => profileFeatures(mapProfile), [mapProfile]);
  const hiddenLayers = useMemo(() => {
    const hidden = new Set<keyof LayerState>();
    if (!features.traffic.has('flights')) hidden.add('flights');
    if (!features.factCards) hidden.add('factCards');
    return hidden;
  }, [features]);

  // ── Overlay layers ──
  const [layers, setLayers] = useState<LayerState>(() => {
    const defaults: LayerState = {
      noFlyZones: false, gpsJamming: false, internetBlackout: false, earthquakes: false,
      weather: false, flights: false, terminator: false, factCards: false,
    };
    if (!urlView.layers) return defaults;
    const chosen = { ...defaults };
    // A layer the profile does not offer stays off even when a link names it.
    for (const k of MAP_LAYER_KEYS) chosen[k] = urlView.layers.includes(k) && !hiddenLayers.has(k);
    return chosen;
  });

  // Camera (centre + zoom) reported by LeafletMap on every moveend.
  const cameraRef = useRef<Pick<ViewState, 'lat' | 'lon' | 'zoom'>>(
    urlView.lat !== undefined && urlView.lon !== undefined
      ? { lat: urlView.lat, lon: urlView.lon, zoom: urlView.zoom }
      : {},
  );
  // E5 layers live in their own state (declared here so the view-state
  // builder can include them; the hooks that consume it come further down).
  const wantFrontline = liveLayers.includes('deepstate-frontline') && DEEPSTATE_ENABLED;
  const [extraLayers, setExtraLayers] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = { 'gdacs-alerts': false };
    if (wantFrontline) init['deepstate-frontline'] = true;
    for (const id of staticLayers) init[id] = false;
    if (urlView.layers) for (const k of Object.keys(init)) init[k] = urlView.layers.includes(k);
    return init;
  });
  // Refs keep handleViewChange's identity stable so LeafletMap's moveend
  // listener is registered once, not on every layer/date change.
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const extraLayersRef = useRef(extraLayers);
  extraLayersRef.current = extraLayers;
  const windowRef = useRef({ win: timeWindow, touched: timeTouched });
  windowRef.current = { win: timeWindow, touched: timeTouched };
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const buildViewState = useCallback((): ViewState => ({
    ...cameraRef.current,
    // Built-in layers first, then every E5 layer that is on, so a shared
    // link reproduces the frontline / GDACS / static layers too.
    layers: [...MAP_LAYER_KEYS.filter(k => layersRef.current[k]), ...Object.keys(extraLayersRef.current).filter(id => extraLayersRef.current[id])],
    ...timeViewParams(windowRef.current.win, windowRef.current.touched, live, dateRange.max),
    sel: selectionToParam(selectionRef.current),
    hide: hiddenRef.current,
  }), [live, dateRange.max]);
  const rootRef = useRef<HTMLDivElement>(null);
  // The address says where the map is once the reader has used it, or if it
  // already did when they arrived. Written on every load, a link copied by
  // someone reading the page opened on the map instead.
  const used = useRef(Object.keys(urlView).length > 0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const kinds = ['pointerdown', 'keydown', 'wheel'] as const;
    const mark = () => { used.current = true; };
    for (const k of kinds) el.addEventListener(k, mark, { capture: true, passive: true });
    return () => { for (const k of kinds) el.removeEventListener(k, mark, { capture: true }); };
  }, []);
  useEffect(() => { if (used.current) viewWriter.write(buildViewState()); }, [layers, extraLayers, timeWindow, timeTouched, selection, hidden, buildViewState, viewWriter]);
  useEffect(() => () => viewWriter.cancel(), [viewWriter]);
  // Live viewport for the flights bbox (E2.H2: "bbox de map.getBounds()").
  // Kept in state, not a ref, because the bbox is a hook input.
  const [viewBounds, setViewBounds] = useState<ViewBounds | null>(null);
  /** The view before the map moved aside for the selection's card, and where that left it. */
  const asideRef = useRef<{ from: MapView; to?: MapView } | null>(null);
  const handleViewChange = useCallback((lat: number, lon: number, zoom: number, bounds?: ViewBounds) => {
    // Moved aside for the card: the address keeps the view the reader had.
    const aside = asideRef.current;
    if (aside && !aside.to) aside.to = { lat, lon, zoom };
    cameraRef.current = aside && sameView(aside.to, { lat, lon, zoom }) ? aside.from : { lat, lon, zoom };
    if (bounds) setViewBounds(prev => (prev && prev.latMin === bounds.latMin && prev.latMax === bounds.latMax && prev.lonMin === bounds.lonMin && prev.lonMax === bounds.lonMax) ? prev : bounds);
    if (used.current) viewWriter.write(buildViewState());
  }, [buildViewState, viewWriter]);
  const buildShareUrl = useCallback(() => viewWriter.flush(buildViewState()), [buildViewState, viewWriter]);

  const toggleLayer = useCallback((layer: keyof LayerState) => {
    setLayers(prev => ({ ...prev, [layer]: !prev[layer] }));
  }, []);

  // ── E5 layers ──
  const toggleExtraLayer = useCallback((id: string) => setExtraLayers(prev => ({ ...prev, [id]: !prev[id] })), []);
  const frontline = useFrontlineData(wantFrontline && !!extraLayers['deepstate-frontline']);
  const gdacs = useGdacsData(!!extraLayers['gdacs-alerts']);
  const s0 = useStaticGeoLayerData(staticLayers[0] ?? null, !!extraLayers[staticLayers[0] ?? '']);
  const s1 = useStaticGeoLayerData(staticLayers[1] ?? null, !!extraLayers[staticLayers[1] ?? '']);
  const s2 = useStaticGeoLayerData(staticLayers[2] ?? null, !!extraLayers[staticLayers[2] ?? '']);
  // Single source of filtering: radio layers (filterByCountry: true) are
  // scoped to the tracker's own countries HERE, once, so both the rendered
  // layer (staticData, below) and its layer-toggle count (extraLayerDefs)
  // agree — a layer's displayed count must never be the pre-filter feature
  // count (e.g. yemen-conflict showing "Radio stations 1327" over 1 marker).
  const scopedStatics = useMemo(() => [s0, s1, s2].map((r, i) => {
    const id = staticLayers[i];
    const meta = id ? staticLayerMeta(id) : undefined;
    if (!id || !r.data) return { id, meta, layer: undefined as GeoLayer | undefined };
    const layer = meta?.filterByCountry ? { ...r.data, features: filterByCountry(r.data.features, radioCountryCodes) } : r.data;
    return { id, meta, layer };
  }), [s0, s1, s2, staticLayers, radioCountryCodes]);
  const staticData = useMemo(() => scopedStatics
    .filter((x): x is { id: string; meta: ReturnType<typeof staticLayerMeta>; layer: GeoLayer } => !!x.id && !!extraLayers[x.id] && !!x.layer)
    .map(x => ({ id: x.id, layer: x.layer })), [scopedStatics, extraLayers]);
  const extraLayerDefs = useMemo(() => {
    const defs: { id: string; label: string; count: number; on: boolean; status: string; updatedAt: number | null; error?: string; snapshotDate?: string }[] = [];
    if (wantFrontline) defs.push({ id: 'deepstate-frontline', label: 'layers.frontline', count: frontline.data?.polygons.length ?? 0, on: !!extraLayers['deepstate-frontline'], status: frontline.status, updatedAt: frontline.updatedAt, error: frontline.error });
    defs.push({ id: 'gdacs-alerts', label: 'layers.gdacs', count: gdacs.data?.alerts.length ?? 0, on: !!extraLayers['gdacs-alerts'], status: gdacs.status, updatedAt: gdacs.updatedAt, error: gdacs.error });
    [s0, s1, s2].forEach((r, i) => {
      const { id, meta, layer } = scopedStatics[i];
      if (id && meta) defs.push({ id, label: meta.label, count: layer?.features.length ?? 0, on: !!extraLayers[id], status: r.status, updatedAt: r.updatedAt, error: r.error, snapshotDate: r.data?._provenance.retrievedAt.slice(0, 10) });
    });
    return defs;
  }, [wantFrontline, frontline, gdacs, s0, s1, s2, scopedStatics, extraLayers]);

  const dossier = useDossier();
  const handleGroundClick = useCallback((lat: number, lon: number) => dossier.open({ lat, lon }), [dossier.open]);
  const scopedLayerIds = useMemo(() => layersForTracker(trackerSlug ?? '').map(l => l.id), [trackerSlug]);
  const overlayGeo = useMemo(() => ({ bounds: mapBounds ?? null, center: mapCenter ?? null, weatherPoints: weatherPoints ?? null }), [mapBounds, mapCenter, weatherPoints]);
  const { overlays, counts, statuses: overlayStatuses } = useMapOverlays(layers, currentDate, overlayGeo);

  // ── Live flights ──
  const isLatestDate = live && currentDate === dateRange.max;
  const { flights, flightCount, status: flightStatus, updatedAt: flightUpdatedAt, error: flightError } = useMapFlights(layers.flights, isLatestDate, viewBounds ?? mapBounds ?? null, mapCenter ?? null);

  // ── Day/night terminator ──
  const terminatorPolygon = useTerminator(layers.terminator, currentDate);

  // ── Merged counts (overlay counts + external counts) ──
  const mergedCounts = useMemo(() => ({
    ...counts,
    flights: flightCount,
    terminator: terminatorPolygon ? 1 : 0,
  }), [counts, flightCount, terminatorPolygon]);

  // Playback: the window moves one bar of the histogram per tick and loops.
  // Over the part of the range the bar draws.
  const record = useMemo(() => recordRange(dateRange, [...events.map(e => e.resolvedDate), ...lines.map(l => l.date)]), [dateRange, events, lines]);
  useWindowPlayback(isPlaying, playbackSpeed, timeWindow.start < record.min ? dateRange : record, setTimeWindow);

  // A replay in progress (below) ends when the reader takes the time over,
  // leaving the window where the reader puts it.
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
    setIsPlaying(prev => !prev);
  }, [endReplayForReader]);

  /** The reader moved the window: playback stops there. */
  const changeWindow = useCallback((win: TimeWindow) => {
    endReplayForReader();
    setIsPlaying(false);
    setTimeTouched(true);
    setTimeWindow(win);
  }, [endReplayForReader]);

  // The map lags its events (plan F4b): a window with nothing it draws says
  // so in the bar and offers the map's latest day.
  const latestOnMap = useMemo(
    () => latestBeforeWindow([...points.filter(p => !p.base).map(p => p.date), ...lines.map(l => l.date)], timeWindow),
    [points, lines, timeWindow],
  );
  const showLatest = useCallback(() => {
    if (latestOnMap) changeWindow(windowEndingOn(timeWindow, latestOnMap, rangeForDay(spans, latestOnMap)));
  }, [latestOnMap, timeWindow, spans, changeWindow]);

  /** LIVE: the same window, ending today. */
  const goLive = useCallback(() => {
    setIsPlaying(false);
    setTimeWindow(prev => windowEndingOn(prev, dateRange.max, dateRange));
  }, [dateRange]);

  const handleSpeedChange = useCallback((speed: number) => {
    setPlaybackSpeed(speed);
  }, []);

  // The timeline bar sits over the map's bottom edge and its height changes
  // (the stale-map line, the hour row, wrapping on narrow screens): the
  // panels above it read it as --map-bar-h instead of a guessed offset, so
  // a long events list no longer runs under the bar (plan F5).
  useEffect(() => {
    const root = rootRef.current;
    const bar = root?.querySelector<HTMLElement>('.utl-bar');
    if (!root || !bar || typeof ResizeObserver === 'undefined') return;
    const set = () => root.style.setProperty('--map-bar-h', `${Math.round(bar.offsetHeight)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);

  const toggleEventsPanel = useCallback(() => {
    setEventsOpen(prev => !prev);
  }, []);


  // ── Filtering ──
  const toggleFilter = (cat: string) => {
    trackEvent('map_filter_toggled', { category: cat });
    // Turned off, it takes the selection with it: the only time a hidden category does.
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

  // The window's lines, and the ones just before it as faint ghosts
  // (LeafletMap, time-window.ts lineTimeFactor).
  const datedPoints = useMemo(() => points.filter(p => p.base || p.date <= currentDate), [points, currentDate]);
  const datedLines = useMemo(() => lines.filter(l => lineTimeFactor(l.date, timeWindow) > 0), [lines, timeWindow]);
  const { points: filteredPoints, lines: filteredLines } = useMemo(
    () => withSelection(selection, datedPoints, datedLines, cat => activeFilters.has(catIndex.resolve(cat).filterId)),
    [selection, datedPoints, datedLines, activeFilters, catIndex],
  );

  // A selection the dates left out is dropped; a pile shrinks. "Only this"
  // ends with the selection.
  useEffect(() => {
    setSelection(prev => reconcileSelection(prev, datedPoints, datedLines));
  }, [datedPoints, datedLines]);
  useEffect(() => { if (!selection) setIsolated(false); }, [selection]);
  const shown = useMemo(
    () => (isolated && selection ? isolate(selection, filteredPoints, filteredLines) : { points: filteredPoints, lines: filteredLines }),
    [isolated, selection, filteredPoints, filteredLines],
  );
  const selectedIds = useMemo(() => selectedPointIds(selection), [selection]);
  // The selection's day, marked on the timeline.
  const markDate = useMemo(() => selectionDate(selection, points, lines) ?? undefined, [selection, points, lines]);
  const handleSelectPoint = useCallback((pt: MapPoint) => {
    trackEvent('map_point_selected', { category: pt.cat });
    setSelection(selectionForClick(shown.points, pt));
  }, [shown.points]);
  const handleSelectLine = useCallback((line: MapLine) => setSelection({ kind: 'line', id: line.id }), []);
  // A grouped marker (plan F3) opens as a pile: the card lists its points.
  const handleSelectStack = useCallback((ids: string[]) => {
    setSelection(ids.length === 1 ? { kind: 'point', id: ids[0] } : { kind: 'stack', ids });
  }, []);
  // First view (plan F3): where most of the points are, not the configured
  // bounds, which had grown to take in every outlier. The rest are counted
  // on the "+N off the map" chip.
  const frame = useMemo(() => frameForPoints(points, mapBounds), [points, mapBounds]);
  const clearSelection = useCallback(() => setSelection(null), []);
  // "Centre": a new key each time, so a second press re-centres.
  const [focus, setFocus] = useState<{ lat: number; lon: number; key: number } | null>(null);
  const centreSelection = useCallback(() => {
    const at = selectionAnchor(selectionRef.current, points, lines);
    if (at) setFocus({ ...at, key: Date.now() });
  }, [points, lines]);
  // An event card opened in the panel selects the event's own map point,
  // when it has one (plan F5, as on the globe).
  const locatableIds = useMemo(() => {
    const ids = new Set(points.map(p => p.id));
    return new Set(events.filter(e => ids.has(e.id)).map(e => e.id));
  }, [points, events]);
  const locateEvent = useCallback((eventId: string) => {
    const pt = points.find(p => p.id === eventId);
    if (!pt) return;
    const ptRange = rangeForDay(spans, pt.date);
    if (inSpans(spans, pt.date) && (pt.date > windowRef.current.win.end || ptRange !== dateRange)) {
      setIsPlaying(false);
      setTimeTouched(true);
      setTimeWindow(prev => windowEndingOn(prev, pt.date, ptRange));
    }
    setSelection({ kind: 'point', id: pt.id });
    setFocus({ lat: pt.lat, lon: pt.lon, key: Date.now() });
  }, [points, spans, dateRange]);
  // "Show on timeline": the window ends on the selection's day, same length.
  const showOnTimeline = useCallback((date: string) => {
    if (!inSpans(spans, date)) return;
    setIsPlaying(false);
    setTimeTouched(true);
    setTimeWindow(prev => windowEndingOn(prev, date, rangeForDay(spans, date)));
  }, [spans]);
  // "How it unfolded" (audit F6, story-replay.ts): the window's items, or a
  // pile's, one at a time in the order they happened. Each step selects its
  // item, flies to it and ends the window on its day; the end puts back the
  // reader's window.
  const { still } = useMotionPreference();
  const replayable = useMemo(() => {
    const shownCat = (cat: string) => activeFilters.has(catIndex.resolve(cat).filterId);
    return replaySteps({ points: points.filter(p => shownCat(p.cat)), lines: lines.filter(l => shownCat(l.cat)), events, window: timeWindow });
  }, [points, lines, events, timeWindow, activeFilters, catIndex]);
  const replay = useStoryReplay({
    still,
    onStep: (step, i, steps) => {
      setIsPlaying(false);
      setTimeTouched(true);
      setTimeWindow(replayWindow(steps, i, replayBase.current ?? windowRef.current.win));
      setIsolated(false);
      setSelection({ kind: step.kind, id: step.id });
      setFocus({ lat: step.lat, lon: step.lon, key: Date.now() });
    },
    onEnd: () => {
      if (replayBase.current) setTimeWindow(replayBase.current);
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
    trackEvent('map_replay_started', { steps: steps.length, context: '2d' });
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

  // Compare two dates (audit F6, MapCompare.tsx): the same map `compare` days
  // earlier, left of a divider. A replay and a comparison do not run together.
  const [baseMap, setBaseMap] = useState<LeafletMapInstance | null>(null);
  const [compare, setCompare] = useState<CompareOffset | null>(null);
  const [swipe, setSwipe] = useState(COMPARE_START_PCT);
  const replayActive = replay.active;
  useEffect(() => { if (replayActive) setCompare(null); }, [replayActive]);
  const toggleCompare = useCallback(() => {
    if (compare) { setCompare(null); return; }
    endReplayForReader();
    const days = defaultCompareDays(windowRef.current.win);
    setSwipe(COMPARE_START_PCT);
    setCompare(days);
    trackEvent('map_compare_started', { days });
  }, [compare, endReplayForReader]);
  const beforeWindow = useMemo(() => (compare ? earlierWindow(timeWindow, compare) : null), [compare, timeWindow]);
  const beforeItems = useMemo(() => {
    if (!beforeWindow) return null;
    const shownCat = (cat: string) => activeFilters.has(catIndex.resolve(cat).filterId);
    const pts = pointsUpTo(points.filter(p => shownCat(p.cat)), beforeWindow);
    const lns = linesFor(lines.filter(l => shownCat(l.cat)), beforeWindow);
    return { points: pts, lines: lns, count: itemsInWindow(pts, lns, beforeWindow) };
  }, [beforeWindow, points, lines, activeFilters, catIndex]);
  const afterCount = useMemo(
    () => (compare ? itemsInWindow(filteredPoints, filteredLines, timeWindow) : 0),
    [compare, filteredPoints, filteredLines, timeWindow],
  );
  // Offered once something is dated before the window: else the left half
  // would be the bare basemap.
  const hasEarlier = useMemo(
    () => points.some(p => !p.base && !isAncient(p.date) && p.date < timeWindow.start) || lines.some(l => l.date < timeWindow.start),
    [points, lines, timeWindow.start],
  );

  // Esc clears the selection (the dossier and dialogs handle their own Esc first).
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection]);

  // What each category has on the map in these dates (bases always).
  const locale = useLocale();
  const filterCats = useMemo(
    () => filterCategories(mapCategories, usedCatIds, t('map.otherCategory', locale)),
    [mapCategories, usedCatIds, locale],
  );
  const pointCounts = useMemo(() => {
    const cnts: Record<string, number> = {};
    for (const it of [...filteredPoints, ...filteredLines]) {
      if (!('base' in it && it.base) && timeState(it.date, timeWindow) !== 'in') continue;
      const id = catIndex.resolve(it.cat).filterId;
      cnts[id] = (cnts[id] ?? 0) + 1;
    }
    return cnts;
  }, [filteredPoints, filteredLines, timeWindow, catIndex]);
  const onMap = useMemo(() => {
    const bases = filteredPoints.filter(p => p.base).length;
    const inWindow = itemsInWindow(filteredPoints, filteredLines, timeWindow);
    return { inWindow, bases, earlier: filteredPoints.length + filteredLines.length - bases - inWindow };
  }, [filteredPoints, filteredLines, timeWindow]);
  const anyApprox = useMemo(() => points.some(isApprox), [points]);

  // The card must not cover the place it is about: on a phone it is as wide
  // as the map. A flight (Centre, a replay) ends first.
  const flownTo = useRef(focus?.key);
  useEffect(() => {
    const flying = focus?.key !== flownTo.current;
    flownTo.current = focus?.key;
    if (!selection || !baseMap) return;
    const id = setTimeout(() => {
      const at = selectionAnchor(selection, points, lines);
      const map = baseMap.getContainer().getBoundingClientRect();
      // On a phone the list of events is over the card, and taller.
      const over = [...(rootRef.current?.querySelectorAll('.sel-card, .map-events-panel') ?? [])].map(el => el.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      if (!at) return;
      const spot = baseMap.latLngToContainerPoint([at.lat, at.lon]);
      const by = over.map(r => clearOfCard(spot, { left: r.left - map.left, right: r.right - map.left, top: r.top - map.top, bottom: r.bottom - map.top }, map.width)).find(Boolean);
      if (!by) return;
      const c = baseMap.getCenter();
      const here = { lat: c.lat, lon: c.lng, zoom: baseMap.getZoom() };
      const was = asideRef.current;
      asideRef.current = { from: was && sameView(was.to, here) ? was.from : here };
      moveQuietly(baseMap, () => baseMap.panBy(by, { animate: !still }));
    }, flying ? 700 : 50);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, focus?.key, baseMap]);
  // The card closed: back to the view it moved aside, unless the reader has
  // moved the map since. Sudan was left in a corner and the address said so.
  useEffect(() => {
    const aside = asideRef.current;
    if (selection || !baseMap || !aside) return;
    asideRef.current = null;
    const c = baseMap.getCenter();
    if (sameView(aside.to, { lat: c.lat, lon: c.lng, zoom: baseMap.getZoom() })) {
      moveQuietly(baseMap, () => baseMap.setView([aside.from.lat, aside.from.lon], aside.from.zoom, { animate: false }));
    }
  }, [selection, baseMap]);
  const skipTargetId = `map-end-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <>
      {/* Past the map in one key press: its markers are one Tab stop now
          (map-keyboard.ts), but the zoom, layer and timeline controls are
          still a dozen (audit round 3, SEO #1). */}
      <a
        className="map-skip-link"
        href={`#${skipTargetId}`}
        onClick={(e) => { e.preventDefault(); document.getElementById(skipTargetId)?.focus(); }}
      >
        {t('map.skip', locale)}
      </a>
      <div className={`map-container${selection ? ' has-selection' : ''}${compare ? ' compare-active' : ''}`} ref={rootRef}>
        <LeafletMap
          onMap={setBaseMap}
          pageScroll={pageScroll}
          initialView={urlView.lat !== undefined && urlView.lon !== undefined ? { lat: urlView.lat, lon: urlView.lon, zoom: urlView.zoom ?? 5 } : undefined}
          onViewChange={handleViewChange}
          onGroundClick={handleGroundClick}
          name={tf('map.regionLabel', locale, { n: onMap.inWindow + onMap.bases })}
          geoLayers={<GeoLayersLeaflet frontline={extraLayers['deepstate-frontline'] ? frontline.data : null} gdacs={extraLayers['gdacs-alerts'] ? gdacs.data : null} statics={staticData} onSelectRadioFeature={setSelectedRadioFeature} />}
          points={shown.points}
          lines={shown.lines}
          categories={mapCategories}
          onSelectPoint={handleSelectPoint}
          onSelectLine={handleSelectLine}
          onSelectStack={handleSelectStack}
          onBackgroundClick={selection ? dismissSelection : undefined}
          selectedPointIds={selectedIds}
          selectedLineId={selection?.kind === 'line' ? selection.id : undefined}
          selectionLabel={selection?.kind === 'stack' ? tf('selection.stackCount', locale, { n: selection.ids.length }) : undefined}
          focus={focus}
          overlays={overlays}
          flights={layers.flights ? flights : undefined}
          terminatorPolygon={layers.terminator ? terminatorPolygon : undefined}
          currentDate={currentDate}
          timeWindow={timeWindow}
          aging={live || isPlaying}
          isPlaying={isPlaying}
          events={events}
          showFactCards={layers.factCards}
          mapCenter={mapCenter}
          mapBounds={frame?.bounds ?? mapBounds}
          features={features}
        />

        {compare && beforeWindow && beforeItems && baseMap && (
          <MapCompare
            baseMap={baseMap}
            days={compare}
            onDays={setCompare}
            onEnd={() => setCompare(null)}
            swipe={swipe}
            onSwipe={setSwipe}
            window={timeWindow}
            before={beforeWindow}
            points={beforeItems.points}
            lines={beforeItems.lines}
            counts={{ before: beforeItems.count, after: afterCount }}
            categories={mapCategories}
            events={events}
            features={features}
            aging={live || isPlaying}
            mapCenter={mapCenter}
            mapBounds={frame?.bounds ?? mapBounds}
            selectedPointIds={selectedIds}
            selectedLineId={selection?.kind === 'line' ? selection.id : undefined}
            onSelectPoint={handleSelectPoint}
            onSelectLine={handleSelectLine}
            onSelectStack={handleSelectStack}
          />
        )}

        {shown.points.length === 0 && shown.lines.length === 0 && (
          <div className="map-empty wb-panel" role="status" data-testid="map-empty">
            {points.length === 0 && lines.length === 0
              ? t('map.emptyTracker', locale)
              : tf('map.emptyDate', locale, { date: formatSnapshotDate(currentDate, locale) })}
          </div>
        )}

        {/* Overlay: filter controls (top-left) */}
        <div className="map-controls-overlay">
          {onCloseLayers && (
            <div className="map-sheet-head">
              <h3>{t('map.layersToggle', locale)}</h3>
              <button type="button" className="map-layers-close" onClick={onCloseLayers} aria-label={t('layers.closePanel', locale)} title={t('layers.closePanel', locale)}>&times;</button>
            </div>
          )}
          {groupByFamily(filterCats).map(g => (
            <div key={g.family} className="map-filter-group" role="group" aria-label={t(`family.${g.family}`, locale)} title={t(`family.${g.family}`, locale)} data-family={g.family}>
              {g.cats.map(c => (
                <button
                  key={c.id}
                  className={`map-filter${activeFilters.has(c.id) ? ' active' : ''}`}
                  data-cat={c.id}
                  onClick={() => toggleFilter(c.id)}
                  aria-pressed={activeFilters.has(c.id)}
                >
                  <CategoryMark family={c.id === OTHER_CATEGORY_ID ? 'place' : catIndex.resolve(c.id).family} color={c.color} on={activeFilters.has(c.id)} />
                  {c.label}
                  {activeFilters.has(c.id) && pointCounts[c.id] > 0 && (
                    <span className="filter-count" title={tf('map.filterCount', locale, { name: c.label, n: pointCounts[c.id] })}>{pointCounts[c.id]}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
          {anyApprox && <p className="map-key-note wb-panel">{t('map.approxKey', locale)}</p>}
          {/* Layer toggles, in the same column: always below the last filter, however many a tracker declares. */}
          <MapLayerToggles
            layers={layers}
            onToggle={toggleLayer}
            counts={mergedCounts}
            onShareView={buildShareUrl}
            statuses={{ ...overlayStatuses, flights: layers.flights ? { status: flightStatus, updatedAt: flightUpdatedAt, error: flightError } : undefined }}
            scopedLayerIds={scopedLayerIds}
            hiddenLayers={hiddenLayers}
            extraLayers={extraLayerDefs}
            onToggleExtraLayer={toggleExtraLayer}
            alwaysOpen={!!onCloseLayers}
          />
        </div>

        {dossier.target && (
          <DossierPanel
            loading={dossier.loading}
            error={dossier.error}
            dossier={dossier.dossier}
            onClose={dossier.close}
            basePath={(import.meta as any).env?.BASE_URL ?? '/'}
            className="map-dossier"
          />
        )}

        {selection && (
          <SelectionCard
            variant="2d"
            selection={selection}
            points={points}
            lines={lines}
            categories={mapCategories}
            events={events}
            window={timeWindow}
            trackerSlug={trackerSlug}
            isolated={isolated}
            onClose={dismissSelection}
            onCenter={centreSelection}
            onShowOnTimeline={showOnTimeline}
            onToggleIsolate={() => setIsolated(v => !v)}
            onPick={setSelection}
            onReplayPile={replayPile}
            replay={replay.active && replay.steps[replay.index] ? (
              <ReplayBar
                step={replay.steps[replay.index]}
                index={replay.index}
                total={replay.steps.length}
                playing={replay.playing}
                onPrev={replay.prev}
                onNext={replay.next}
                onToggle={replay.toggle}
                onClose={replay.stop}
                titleLang={locale !== 'en' && replay.steps[replay.index].eventId ? 'en' : undefined}
                itemLabel={replayItemLabel}
              />
            ) : undefined}
          />
        )}

        {/* Events panel (right side) */}
        <EventsPanel
          variant="map"
          events={events}
          window={timeWindow}
          isOpen={eventsOpen}
          onToggle={toggleEventsPanel}
          locatableIds={locatableIds}
          onLocate={locateEvent}
          someHidden={hidden.length > 0}
        />

        {selectedRadioFeature && (
          <RadioStationCard station={selectedRadioFeature} onClose={() => setSelectedRadioFeature(null)} className="map-radio-card" />
        )}

        {/* Enhanced timeline bar (bottom bar) */}
        <UnifiedTimelineBar
          context="2d"
          categories={mapCategories}
          range={dateRange}
          spans={spans}
          window={timeWindow}
          onWindowChange={changeWindow}
          onReplay={replay.active ? undefined : () => beginReplay(replayable)}
          replayCount={replayable.length}
          tools={hasEarlier || compare ? (
            <button
              type="button"
              className="utl-compare wb-pill"
              aria-pressed={!!compare}
              onClick={toggleCompare}
              title={t('compare.startTitle', locale)}
              data-testid="compare-start"
            >
              <span aria-hidden="true">&#8646;</span> {t('compare.start', locale)}
            </button>
          ) : undefined}
          isPlaying={isPlaying}
          playbackSpeed={playbackSpeed}
          events={events}
          lines={lines}
          onTogglePlay={togglePlay}
          onSpeedChange={handleSpeedChange}
          live={live}
          onGoLive={goLive}
          markDate={markDate}
          latestOnMap={latestOnMap}
          onShowLatest={showLatest}
          stats={{ locations: filteredPoints.length, vectors: filteredLines.length, onMap }}
        />
      </div>
      <span id={skipTargetId} tabIndex={-1} className="map-skip-target" />
    </>
  );
}
