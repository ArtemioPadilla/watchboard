import { useState, useEffect, useMemo, useCallback, useRef, useId } from 'react';
import { t, tf, type TranslationKey } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import { trackEvent } from '../../lib/analytics';
import type { MapPoint, MapLine } from '../../lib/schemas';
import type { FlatEvent } from '../../lib/timeline-utils';
import type { MapCategory } from '../../lib/map-utils';
import { buildCategoryIndex, filterCategories, groupByFamily } from '../../lib/map-style';
import {
  type MapSelection, selectionForClick, selectionToParam, selectionFromParam,
  reconcileSelection, isolate, selectionAnchor, selectedPointIds,
} from '../../lib/map-selection';
import SelectionCard from './shared/SelectionCard';
import { dayToDate } from '../../lib/timeline-bar-utils';
import LeafletMap from './LeafletMap';
import type { ViewBounds } from './LeafletMap';
import UnifiedTimelineBar from './UnifiedTimelineBar';
import MapEventsPanel from './MapEventsPanel';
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
import { mapDateRange } from '../../lib/map-date-range';
import { profileFeatures, type MapProfile } from '../../lib/map-profile';
import { frameForPoints } from '../../lib/map-declutter';
import { formatSnapshotDate } from './shared/SourceStatusChip';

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

function IntelMapInner({ points, lines, events, categories, mapCenter, mapBounds, weatherPoints, trackerSlug, liveLayers = [], staticLayers = [], radioCountryCodes, mapProfile }: Props) {
  // The tracker's own categories, passed down to LeafletMap so catColor()
  // resolves colours without a module singleton. An undeclared category is
  // grouped under one "Other" filter instead of vanishing (map-style.ts).
  const mapCategories = useMemo(() => categories ?? [], [categories]);
  const catIndex = useMemo(() => buildCategoryIndex(mapCategories), [mapCategories]);
  const usedCatIds = useMemo(
    () => [...new Set([...points.map(p => p.cat), ...lines.map(l => l.cat)])],
    [points, lines],
  );
  // ── Filters ──
  const [activeFilters, setActiveFilters] = useState<Set<string>>(
    () => new Set(filterCategories(mapCategories, usedCatIds, '').map(c => c.id)),
  );
  const [selectedRadioFeature, setSelectedRadioFeature] = useState<any | null>(null);

  // ── Timeline ──
  // Newest point, line or event, capped at today (map-date-range.ts): the
  // "LIVE" date was the newest map point, weeks behind the events.
  const dateRange = useMemo(
    () => mapDateRange(points.map(p => p.date), lines.map(l => l.date), events.map(e => e.resolvedDate), new Date().toISOString().slice(0, 10)),
    [points, lines, events],
  );

  // Shareable view state: client:only island, so reading window is safe.
  const urlView = useMemo(() => readViewState([...MAP_LAYER_KEYS, 'deepstate-frontline', 'gdacs-alerts', ...staticLayers]), [staticLayers]);
  const viewWriter = useMemo(() => createViewStateWriter(500), []);
  // One selection (audit F1): a point, a line or a pile of points on one
  // spot, drawn on the map and shown in SelectionCard. A shared link
  // carries it as `sel` (view-state.ts).
  const [selection, setSelection] = useState<MapSelection | null>(() => selectionFromParam(urlView.sel, points, lines));
  const [isolated, setIsolated] = useState(false);
  const [currentDate, setCurrentDate] = useState(() => {
    if (urlView.date && urlView.date >= dateRange.min && urlView.date <= dateRange.max) return urlView.date;
    // A line is drawn on its own day only: a shared line opens on that day.
    const line = selection?.kind === 'line' ? lines.find(l => l.id === selection.id) : undefined;
    return line && line.date >= dateRange.min && line.date <= dateRange.max ? line.date : dateRange.max;
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(200);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [persistLines, setPersistLines] = useState(false);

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
  const dateRef = useRef(currentDate);
  dateRef.current = currentDate;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const buildViewState = useCallback((): ViewState => ({
    ...cameraRef.current,
    // Built-in layers first, then every E5 layer that is on, so a shared
    // link reproduces the frontline / GDACS / static layers too.
    layers: [...MAP_LAYER_KEYS.filter(k => layersRef.current[k]), ...Object.keys(extraLayersRef.current).filter(id => extraLayersRef.current[id])],
    date: dateRef.current,
    sel: selectionToParam(selectionRef.current),
  }), []);
  // The tracker page mounts this island twice (desktop layout + mobile tab
  // shell) and CSS hides one; only the visible instance may write the URL,
  // or the hidden one (with different props) overwrites the visible state.
  const rootRef = useRef<HTMLDivElement>(null);
  const isHiddenInstance = () => { const el = rootRef.current; return !!el && (el.offsetParent === null || el.clientWidth === 0); };
  useEffect(() => { if (!isHiddenInstance()) viewWriter.write(buildViewState()); }, [layers, extraLayers, currentDate, selection, buildViewState, viewWriter]);
  useEffect(() => () => viewWriter.cancel(), [viewWriter]);
  // Live viewport for the flights bbox (E2.H2: "bbox de map.getBounds()").
  // Kept in state, not a ref, because the bbox is a hook input.
  const [viewBounds, setViewBounds] = useState<ViewBounds | null>(null);
  const handleViewChange = useCallback((lat: number, lon: number, zoom: number, bounds?: ViewBounds) => {
    cameraRef.current = { lat, lon, zoom };
    if (bounds) setViewBounds(prev => (prev && prev.latMin === bounds.latMin && prev.latMax === bounds.latMax && prev.lonMin === bounds.lonMin && prev.lonMax === bounds.lonMax) ? prev : bounds);
    if (!isHiddenInstance()) viewWriter.write(buildViewState());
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
  const isLatestDate = currentDate === dateRange.max;
  const { flights, flightCount, status: flightStatus, updatedAt: flightUpdatedAt, error: flightError } = useMapFlights(layers.flights, isLatestDate, viewBounds ?? mapBounds ?? null, mapCenter ?? null);

  // ── Day/night terminator ──
  const terminatorPolygon = useTerminator(layers.terminator, currentDate);

  // ── Merged counts (overlay counts + external counts) ──
  const mergedCounts = useMemo(() => ({
    ...counts,
    flights: flightCount,
    terminator: terminatorPolygon ? 1 : 0,
  }), [counts, flightCount, terminatorPolygon]);

  // Play/pause auto-advance using playbackSpeed
  useEffect(() => {
    if (!isPlaying) return;
    const interval = setInterval(() => {
      setCurrentDate(prev => {
        // One UTC day: local-time arithmetic added a 23-hour day on the DST
        // switch and the date never advanced again (audit F0).
        const next = dayToDate(1, prev);
        if (next > dateRange.max) {
          setIsPlaying(false);
          return dateRange.max;
        }
        return next;
      });
    }, playbackSpeed);
    return () => clearInterval(interval);
  }, [isPlaying, dateRange.max, playbackSpeed]);

  const togglePlay = useCallback(() => {
    setIsPlaying(prev => {
      if (!prev) {
        setCurrentDate(cur =>
          cur >= dateRange.max ? dateRange.min : cur,
        );
      }
      return !prev;
    });
  }, [dateRange]);

  const handleSpeedChange = useCallback((speed: number) => {
    setPlaybackSpeed(speed);
  }, []);

  const toggleEventsPanel = useCallback(() => {
    setEventsOpen(prev => !prev);
  }, []);

  const togglePersist = useCallback(() => {
    setPersistLines(prev => !prev);
  }, []);

  // ── Filtering ──
  const toggleFilter = (cat: string) => {
    trackEvent('map_filter_toggled', { category: cat });
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const filteredPoints = useMemo(
    () =>
      points.filter(
        p => activeFilters.has(catIndex.resolve(p.cat).filterId) && (p.base || p.date <= currentDate),
      ),
    [points, activeFilters, currentDate, catIndex],
  );

  const filteredLines = useMemo(
    () =>
      lines.filter(l => {
        if (!activeFilters.has(catIndex.resolve(l.cat).filterId)) return false;
        if (persistLines) {
          return l.date <= currentDate;
        }
        return l.date === currentDate;
      }),
    [lines, activeFilters, currentDate, persistLines, catIndex],
  );

  // A selection that left the visible set (filter, date) is dropped; a pile
  // shrinks. "Only this" ends with the selection.
  useEffect(() => {
    setSelection(prev => reconcileSelection(prev, filteredPoints, filteredLines));
  }, [filteredPoints, filteredLines]);
  useEffect(() => { if (!selection) setIsolated(false); }, [selection]);
  const shown = useMemo(
    () => (isolated && selection ? isolate(selection, filteredPoints, filteredLines) : { points: filteredPoints, lines: filteredLines }),
    [isolated, selection, filteredPoints, filteredLines],
  );
  const selectedIds = useMemo(() => selectedPointIds(selection), [selection]);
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
  const showOnTimeline = useCallback((date: string) => {
    setIsPlaying(false);
    if (date >= dateRange.min && date <= dateRange.max) setCurrentDate(date);
  }, [dateRange]);
  // Esc clears the selection (the dossier and dialogs handle their own Esc first).
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isHiddenInstance()) return;
      setSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection]);

  // Count points per category (for filter badges)
  const locale = useLocale();
  const filterCats = useMemo(
    () => filterCategories(mapCategories, usedCatIds, t('map.otherCategory', locale)),
    [mapCategories, usedCatIds, locale],
  );
  const pointCounts = useMemo(() => {
    const cnts: Record<string, number> = {};
    for (const c of filterCats) cnts[c.id] = 0;
    for (const p of filteredPoints) {
      const id = catIndex.resolve(p.cat).filterId;
      cnts[id] = (cnts[id] || 0) + 1;
    }
    return cnts;
  }, [filteredPoints, filterCats, catIndex]);
  // The page mounts this island twice (desktop + mobile shell): unique ids.
  const skipTargetId = `map-end-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <section className="section" id="sec-map">
      <div className="section-header">
        <span className="section-num">02</span>
        {/* Neutral for every tracker: "Theater of Operations" sat over vaccine
            trial sites and K-pop venues (audit F0). */}
        <h2 className="section-title">{t('map.sectionTitle', locale)}</h2>
        <span className="section-count">{tf('map.locationsVectors', locale, { locations: filteredPoints.length, vectors: filteredLines.length })}</span>
      </div>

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
      <div className={`map-container${selection ? ' has-selection' : ''}`} ref={rootRef}>
        <LeafletMap
          initialView={urlView.lat !== undefined && urlView.lon !== undefined ? { lat: urlView.lat, lon: urlView.lon, zoom: urlView.zoom ?? 5 } : undefined}
          onViewChange={handleViewChange}
          onGroundClick={handleGroundClick}
          geoLayers={<GeoLayersLeaflet frontline={extraLayers['deepstate-frontline'] ? frontline.data : null} gdacs={extraLayers['gdacs-alerts'] ? gdacs.data : null} statics={staticData} onSelectRadioFeature={setSelectedRadioFeature} />}
          points={shown.points}
          lines={shown.lines}
          categories={mapCategories}
          onSelectPoint={handleSelectPoint}
          onSelectLine={handleSelectLine}
          onSelectStack={handleSelectStack}
          onBackgroundClick={selection ? clearSelection : undefined}
          selectedPointIds={selectedIds}
          selectedLineId={selection?.kind === 'line' ? selection.id : undefined}
          selectionLabel={selection?.kind === 'stack' ? tf('selection.stackCount', locale, { n: selection.ids.length }) : undefined}
          focus={focus}
          overlays={overlays}
          flights={layers.flights ? flights : undefined}
          terminatorPolygon={layers.terminator ? terminatorPolygon : undefined}
          currentDate={currentDate}
          isPlaying={isPlaying}
          events={events}
          showFactCards={layers.factCards}
          mapCenter={mapCenter}
          mapBounds={frame?.bounds ?? mapBounds}
          features={features}
        />

        {shown.points.length === 0 && shown.lines.length === 0 && (
          <div className="map-empty" role="status" data-testid="map-empty">
            {points.length === 0 && lines.length === 0
              ? t('map.emptyTracker', locale)
              : tf('map.emptyDate', locale, { date: formatSnapshotDate(currentDate, locale) })}
          </div>
        )}

        {/* Overlay: filter controls (top-left) */}
        <div className="map-controls-overlay">
          {groupByFamily(filterCats).map(g => (
            <div key={g.family} className="map-filter-group" role="group" aria-label={t(`family.${g.family}` as TranslationKey, locale)} title={t(`family.${g.family}` as TranslationKey, locale)} data-family={g.family}>
              {g.cats.map(c => (
                <button
                  key={c.id}
                  className={`map-filter${activeFilters.has(c.id) ? ' active' : ''}`}
                  data-cat={c.id}
                  onClick={() => toggleFilter(c.id)}
                  aria-pressed={activeFilters.has(c.id)}
                >
                  <span className="fdot" style={{ background: c.color }} />
                  {c.label}
                  {activeFilters.has(c.id) && pointCounts[c.id] > 0 && (
                    <span className="filter-count">{pointCounts[c.id]}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>

        {/* Overlay: layer toggles (below filter controls) */}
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
        />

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
            trackerSlug={trackerSlug}
            isolated={isolated}
            onClose={clearSelection}
            onCenter={centreSelection}
            onShowOnTimeline={showOnTimeline}
            onToggleIsolate={() => setIsolated(v => !v)}
            onPick={setSelection}
          />
        )}

        {/* Events panel (right side) */}
        <MapEventsPanel
          events={events}
          currentDate={currentDate}
          isOpen={eventsOpen}
          onToggle={toggleEventsPanel}
        />

        {selectedRadioFeature && (
          <RadioStationCard station={selectedRadioFeature} onClose={() => setSelectedRadioFeature(null)} className="map-radio-card" />
        )}

        {/* Enhanced timeline bar (bottom bar) */}
        <UnifiedTimelineBar
          context="2d"
          categories={mapCategories}
          minDate={dateRange.min}
          maxDate={dateRange.max}
          currentDate={currentDate}
          isPlaying={isPlaying}
          playbackSpeed={playbackSpeed}
          events={events}
          lines={lines}
          persistLines={persistLines}
          onDateChange={setCurrentDate}
          onTogglePlay={togglePlay}
          onSpeedChange={handleSpeedChange}
          onTogglePersist={togglePersist}
          onGoLive={() => setCurrentDate(dateRange.max)}
          stats={{ locations: filteredPoints.length, vectors: filteredLines.length }}
        />
      </div>
      <span id={skipTargetId} tabIndex={-1} className="map-skip-target" />
    </section>
  );
}
