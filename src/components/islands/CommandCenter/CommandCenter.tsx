import { useState, useCallback, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import { trackEvent } from '../../../lib/analytics';
import { followAll, loadFollows, onFollowsChange, toggleFollow } from '../../../lib/follows';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { computeCountryDensity } from '../../../lib/geo-utils';
import { type Locale, t, tf, trackerHref } from '../../../i18n/translations';
import { LocaleContext } from '../../../i18n/useLocale';
import { deferImport } from '../../../lib/defer-load';
// Defer Cesium parse+execute (~5s of CPU on mid-tier mobile) past LCP so the
// rest of the homepage can paint and hydrate first. Suspense fallback covers
// the wait with the existing starfield skeleton.
const GlobePanel = lazy(() => deferImport(() => import('./GlobePanel')));
import type { GlobeRadioStation, RadioLayerStatus } from './GlobePanel';
import { fetchGlobalRadioStations, readRadioLayerPref, writeRadioLayerPref } from '../../../lib/radio-global';
import type { RadioStationProperties } from '../../../lib/radio-station';
import RadioStationCard from '../shared/RadioStationCard';
import SidebarPanel from './SidebarPanel';
import type { ViewMode } from './ViewModeToggle';
import MobileStoryCarousel from './MobileStoryCarousel';
import ComparePanel from './ComparePanel';
import AlertsPanel from './AlertsPanel';
import GroupPanel, { type TopicGroup } from './GroupPanel';
import { useAlerts } from '../shared/useAlerts';
import DossierPanel from '../shared/DossierPanel';
import { useDossier } from '../shared/useDossier';
import AreaChips from '../shared/AreaChips';
import MotionToggle from '../shared/MotionToggle';
import { adoptInterests, areasOf, toggleArea, type Area } from '../../../lib/areas';
import { sortByRelevance, snapshotTime } from '../../../lib/relevance';
import { useBroadcastMode } from './useBroadcastMode';
import BroadcastOverlay from './BroadcastOverlay';
import { getTourState, resetTour } from '../../../lib/onboarding';
import OnboardingTour, { TOUR_REPLAY_EVENT } from '../Onboarding/OnboardingTour';
import { MOBILE_TOUR_REPLAY_EVENT } from '../Onboarding/MobileOnboarding';
import IslandErrorBoundary from '../shared/IslandErrorBoundary';
import { pageHref } from '../../../lib/site-menu';
import ShareViewButton from '../shared/ShareViewButton';
import { readViewState, createViewStateWriter } from '../../../lib/view-state';
import { IslandErrorFallback } from '../shared/IslandErrorFallback';

// Stable reference while the radio layer is off: a fresh [] per render would
// make GlobePanel rebuild every DOM pin on the globe each time.
const NO_RADIO_STATIONS: GlobeRadioStation[] = [];
const SIDEBAR_PREF_KEY = 'watchboard-sidebar-pref'; // 'expanded' | 'collapsed'
/** Topics on the closed list's rail. */
const RAIL_TOPICS = 14;

const SHORTCUTS = [
  { key: '/', tKey: 'shortcuts.search' },
  { key: '↑ ↓', tKey: 'shortcuts.navigate' },
  { key: 'Enter', tKey: 'shortcuts.open' },
  { key: 'F', tKey: 'shortcuts.follow' },
  { key: 'C', tKey: 'shortcuts.compare' },
  { key: 'B', tKey: 'shortcuts.broadcast' },
  { key: 'G', tKey: 'shortcuts.rotate' },
  { key: 'L', tKey: 'shortcuts.cityLights' },
  { key: 'R', tKey: 'shortcuts.radio' },
  { key: 'O', tKey: 'shortcuts.openSelected' },
  { key: 'Esc', tKey: 'shortcuts.deselect' },
  { key: 'S', tKey: 'shortcuts.share' },
  { key: 'A', tKey: 'shortcuts.alerts' },
  { key: '?', tKey: 'shortcuts.help' },
] as const;

function computeFeatureCentroidAndAltitude(feature: any): {
  centroid: { lat: number; lng: number };
  altitude: number;
} {
  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;

  function visitCoords(coords: any) {
    if (typeof coords[0] === 'number') {
      const lng = coords[0], lat = coords[1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      return;
    }
    for (const c of coords) visitCoords(c);
  }

  if (feature.geometry?.coordinates) {
    visitCoords(feature.geometry.coordinates);
  }

  const centroid = {
    lat: (minLat + maxLat) / 2,
    lng: (minLng + maxLng) / 2,
  };

  const area = (maxLat - minLat) * (maxLng - minLng);
  let altitude = 1.6;
  if (area < 25) altitude = 1.2;
  else if (area > 2500) altitude = 2.0;

  return { centroid, altitude };
}


interface Props {
  trackers: TrackerCardData[];
  basePath: string;
  /** The page's language: everything in the map is in it from the server's HTML on (LocaleContext). */
  locale: Locale;
  trackerCount: number;
  updatedTodayCount: number;
}

export default function CommandCenter(props: Props) {
  return (
    <IslandErrorBoundary
      fallback={
        <IslandErrorFallback
          feature="the command center"
          style={{ width: '100vw', height: '100vh', margin: 0, maxWidth: 'none', borderRadius: 0 }}
        />
      }
    >
      <LocaleContext.Provider value={props.locale}>
        <CommandCenterInner {...props} />
      </LocaleContext.Provider>
    </IslandErrorBoundary>
  );
}

function CommandCenterInner({
  trackers,
  basePath,
  trackerCount,
  updatedTodayCount,
  locale,
}: Props) {
  const [activeTracker, setActiveTracker] = useState<string | null>(null);
  const [hoveredTracker, setHoveredTracker] = useState<string | null>(null);
  const [followedSlugs, setFollowedSlugs] = useState<string[]>([]);
  // Choosing an area follows its topics: one list for the whole site (areas.ts).
  const areas = useMemo(() => areasOf(trackers.map((x) => ({ slug: x.slug, domain: x.domain, region: x.region, open: x.status === 'active' && x.temporal === 'live' }))), [trackers]);
  const handleToggleArea = useCallback((area: Area) => followAll(toggleArea(area, loadFollows(), areas)), [areas]);
  const [compareSlugs, setCompareSlugs] = useState<string[]>([]);
  /** The reader went to a topic or a place of their own; the tour's card is gone until they resume it. */
  const [leftTour, setLeftTour] = useState(false);
  const [group, setGroup] = useState<TopicGroup | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  // False until the mount effect has applied the stored/viewport preference.
  // Until then the sidebar carries data-sidebar-default, and CriticalCSS
  // reserves the expanded width on wide screens (the default there), so the
  // globe does not jump when the sidebar opens ~0.8 s in (desktop CLS 0.11-
  // 0.12, audit 2026-12-19). Both flip in one render: no frame in between.
  const [sidebarPrefApplied, setSidebarPrefApplied] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window !== 'undefined') {
      const hash = window.location.hash.replace('#', '');
      if (hash === 'geo') return 'geographic';
      if (hash === 'domain') return 'domain';
    }
    return 'operations';
  });
  const [showHelp, setShowHelp] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const dossierTrackers = useMemo(() => trackers.map(t => ({ slug: t.slug, name: locale === 'en' ? t.name : t.shortName, country: t.country, geoPath: t.geoPath, region: t.region, lastUpdated: t.lastUpdated })), [trackers, locale]);
  const dossier = useDossier(dossierTrackers);
  // Count for the nav button; the panel re-uses the same cached file.
  const alertsFeed = useAlerts(true);
  // Geolocated candidates awaiting triage → dotted tier-4 pins on the globe
  // (E6.H2). Resolved ones (a tracker event now cites the URL) drop out.
  const pendingPins = useMemo(() => alertsFeed.entries
    .filter(e => e.geo && !e.resolved)
    .map(e => ({ id: e.id, lat: e.geo!.lat, lon: e.geo!.lon, title: e.title, source: e.source, tracker: e.tracker, url: e.url, place: e.geo!.place, severity: e.severity })),
  [alertsFeed.entries]);
  const topicName = useCallback((slug: string) => trackers.find((x) => x.slug === slug)?.shortName, [trackers]);
  // Capped radio-station pins (Task 9): top 300 by votes, sourced from the
  // static GeoJSON layer. Off by default; the file is only fetched the first
  // time the viewer turns the layer on, then kept for later toggles. A failed
  // fetch is shown on the toggle with a retry, never as an empty globe.
  const [selectedRadioStation, setSelectedRadioStation] = useState<RadioStationProperties | null>(null);
  const [radioLayerOn, setRadioLayerOn] = useState(false);
  const [radioLayerStatus, setRadioLayerStatus] = useState<RadioLayerStatus>('idle');
  const [radioStations, setRadioStations] = useState<GlobeRadioStation[]>([]);
  const [radioRetry, setRadioRetry] = useState(0);
  // Read after mount: SSR always renders the layer off.
  useEffect(() => { if (readRadioLayerPref()) setRadioLayerOn(true); }, []);
  useEffect(() => {
    if (!radioLayerOn || radioLayerStatus === 'ready' || radioLayerStatus === 'loading') return;
    setRadioLayerStatus('loading');
    fetchGlobalRadioStations(basePath)
      .then(top => { setRadioStations(top); setRadioLayerStatus('ready'); })
      .catch(err => {
        console.warn('[radio] global station layer unavailable:', err);
        setRadioLayerStatus('error');
      });
  // radioLayerStatus is read, not a trigger: the effect's own status writes
  // must not re-run it. Turning the layer on again or Retry does.
  }, [radioLayerOn, radioRetry, basePath]);
  const handleToggleRadioLayer = useCallback(() => {
    const next = !radioLayerOn;
    setRadioLayerOn(next);
    writeRadioLayerPref(next);
    trackEvent('radio_layer_toggled', { enabled: next });
    // Turning the layer off closes the card, whose unmount releases the stream.
    if (!next) setSelectedRadioStation(null);
  }, [radioLayerOn]);
  const handleRetryRadioLayer = useCallback(() => {
    setRadioLayerStatus('idle');
    setRadioRetry(n => n + 1);
  }, []);
  const alertCount = alertsFeed.entries.length;
  const criticalCount = alertsFeed.entries.filter(e => e.severity === 'critical').length;
  // Always false on the first render: the server has no viewport and renders
  // the desktop tree, so reading window.innerWidth here made the phone's first
  // client render differ (overlay nav position, mobile tab bar) and React threw
  // #418 and re-rendered the whole island. The resize effect below sets the
  // real value right after mount.
  const [isMobile, setIsMobile] = useState(false);
  const [mobileTab, setMobileTab] = useState<'live' | 'trackers'>('live');
  /** The story under the globe on a phone, marked on it. */
  const [storySlug, setStorySlug] = useState<string | null>(null);
  /** ❚❚ under the globe stops the globe too. */
  const [storiesPlaying, setStoriesPlaying] = useState(true);
  /** The phone's list was open when the topic was chosen: closing the card goes back to it. */
  const backToList = useRef(false);

  // Globe <-> GeoAccordion bidirectional state (geographic mode only)
  const [hoveredCountry, setHoveredCountry] = useState<string | null>(null);
  const [activeGeoPath, setActiveGeoPath] = useState<string[] | null>(null);
  const [countriesGeoJSON, setCountriesGeoJSON] = useState<any>(null);
  const [geoExpandedKeys, setGeoExpandedKeys] = useState<Set<string>>(new Set());

  const countryDensity = useMemo(() => computeCountryDensity(trackers), [trackers]);
  const activeCountry = activeGeoPath && activeGeoPath.length >= 2 ? activeGeoPath[1] : null;

  const searchRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<{
    toggleRotation?: () => void;
    flyTo?: (lat: number, lng: number, altitude: number, durationMs: number) => void;
    setAutoRotate?: (enabled: boolean, speed?: number) => void;
    toggleCityLights?: () => void;
  }>(null);

  // A phone has the stories under the globe instead: two tours used to fly it at once.
  const tour = useBroadcastMode(trackers, globeRef, !isMobile, followedSlugs);
  const { pause: pauseTour, resume: resumeTourAt } = tour;
  const leaveTour = useCallback(() => { pauseTour(); setLeftTour(true); }, [pauseTour]);
  const resumeTour = useCallback(() => { setLeftTour(false); setActiveTracker(null); setGroup(null); resumeTourAt(); }, [resumeTourAt]);
  // The server's first card is on no place of the globe yet: nothing is marked until the tour moves.
  const featuredSlug = isMobile ? storySlug : leftTour || activeTracker || tour.phase === 'idle' ? null : tour.topic?.slug ?? null;

  useEffect(() => {
    // Keep the query string (?tracker=, utm_*) when switching the view hash.
    const hash = viewMode === 'operations' ? '' : viewMode === 'geographic' ? '#geo' : '#domain';
    const base = window.location.pathname + window.location.search;
    if (hash) {
      window.history.replaceState(null, '', base + hash);
    } else if (/^#(geo|domain)$/.test(window.location.hash)) {
      window.history.replaceState(null, '', base);
    }
  }, [viewMode]);


  // Lazy-load country GeoJSON when entering geographic mode
  useEffect(() => {
    if (viewMode !== 'geographic') return;
    if (countriesGeoJSON) return;

    fetch(`${basePath}geo/countries-110m.json`)
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) setCountriesGeoJSON(data); })
      .catch(() => { /* polygon layer simply won't appear */ });
  }, [viewMode, countriesGeoJSON]);

  // Reset geo state when leaving geographic mode
  useEffect(() => {
    if (viewMode !== 'geographic') {
      setHoveredCountry(null);
      setActiveGeoPath(null);
      setGeoExpandedKeys(new Set());
    }
  }, [viewMode]);

  useEffect(() => {
    adoptInterests(areas);
    setFollowedSlugs(loadFollows());

    // Sidebar default: expanded on wide desktops (≥ 1280px), collapsed on narrow
    // screens. User's explicit preference in localStorage overrides the default.
    const storedPref = localStorage.getItem(SIDEBAR_PREF_KEY);
    if (storedPref === 'expanded') {
      setSidebarCollapsed(false);
    } else if (storedPref === 'collapsed') {
      setSidebarCollapsed(true);
    } else if (window.innerWidth >= 1280) {
      setSidebarCollapsed(false);
    }
    setSidebarPrefApplied(true);
    return onFollowsChange(setFollowedSlugs);
  }, []);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Publish overlay nav height as --cc-nav-h so the sidebar can offset by exactly
  // that much without hardcoding a magic number that drifts as the nav changes.
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const publish = () => {
      // getBoundingClientRect is sub-pixel precise; offsetHeight would round to int
      // and can leave a 1px overlap/gap under fractional DPR or zoom.
      const h = Math.ceil(el.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--cc-nav-h', `${h}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMobile]);

  // Dragging, rotating or zooming the globe is the reader's own way: the tour waits.
  const handleGlobeInteract = pauseTour;

  // One card for the chosen topic: in the list on a computer, under the globe
  // on a phone. Nothing opens over the globe, and the tour stops.
  const handleSelect = useCallback((slug: string | null) => {
    setActiveTracker(slug);
    if (!slug) {
      if (backToList.current) { backToList.current = false; setMobileTab('trackers'); }
      return;
    }
    leaveTour();
    setGroup(null);
    setShowAlerts(false);
    setActiveGeoPath(null);
    setSidebarCollapsed(false);
    const topic = trackers.find((x) => x.slug === slug);
    // The list by place shows the card inside its country, which has to be open.
    setGeoExpandedKeys((keys) => new Set([...keys, ...[topic?.region, ...(topic?.geoPath ?? [])].map((k, i) => `${i}-${k}`)]));
    if (window.innerWidth < 768) {
      setMobileTab((tab) => { if (tab === 'trackers') backToList.current = true; return 'live'; });
    }
  }, [trackers, leaveTour]);

  // ── Shareable selection: ?tracker=slug (ADR-0001). Applied after mount so
  // the hydrated first render matches the server HTML.
  const viewWriterRef = useRef(createViewStateWriter(300));
  const [shareTrigger, setShareTrigger] = useState(0);
  const urlTrackerApplied = useRef(false);
  useEffect(() => {
    if (urlTrackerApplied.current) return;
    urlTrackerApplied.current = true;
    const { tracker } = readViewState();
    if (tracker && trackers.some(t => t.slug === tracker)) {
      handleSelect(tracker);
    }
  }, [trackers, handleSelect]);
  useEffect(() => () => viewWriterRef.current.cancel(), []);
  useEffect(() => {
    if (!urlTrackerApplied.current) return;
    viewWriterRef.current.write(activeTracker ? { tracker: activeTracker } : {});
  }, [activeTracker]);
  const report = pageHref('/report/', locale, basePath);
  const buildShareUrl = useCallback(
    () => viewWriterRef.current.flush(activeTracker ? { tracker: activeTracker } : {}),
    [activeTracker],
  );

  // Globe polygon click -> expand sidebar accordion + fly camera
  const handleGeoClick = useCallback((isoA2: string) => {
    const regionForCountry = trackers.find(
      t => t.geoPath && t.geoPath[0] === isoA2 && t.region
    )?.region ?? null;

    if (regionForCountry) {
      const path = [regionForCountry, isoA2];
      setActiveGeoPath(path);
      setActiveTracker(null);
      setGeoExpandedKeys(prev => {
        const next = new Set(prev);
        next.add(`0-${regionForCountry}`);
        next.add(`1-${isoA2}`);
        return next;
      });

      if (countriesGeoJSON) {
        const feature = countriesGeoJSON.features?.find(
          (f: any) => f.properties?.ISO_A2 === isoA2
        );
        if (feature) {
          const { centroid, altitude } = computeFeatureCentroidAndAltitude(feature);
          globeRef.current?.flyTo?.(centroid.lat, centroid.lng, altitude, 1200);
          globeRef.current?.setAutoRotate?.(false);
          // Country click also opens the dossier; the code is known, so no
          // geocoding request is spent on it.
          setShowAlerts(false);
          dossier.open({ lat: centroid.lat, lon: centroid.lng, countryCode: isoA2 });
        }
      }
    }
  }, [trackers, countriesGeoJSON, dossier.open]);

  const handleGlobeRightClick = useCallback((lat: number, lng: number) => {
    setShowAlerts(false); // both are right-side sheets; never stack them
    dossier.open({ lat, lon: lng });
    globeRef.current?.setAutoRotate?.(false);
  }, [dossier.open]);

  // Sidebar hover -> globe highlight
  const handleHoverGeoNode = useCallback((nodeId: string, level: string) => {
    if (level === 'country') {
      setHoveredCountry(nodeId);
    } else if (level === 'region') {
      setHoveredCountry(`region:${nodeId}`);
    } else {
      setHoveredCountry(null);
    }
  }, []);

  const handleLeaveGeoNode = useCallback(() => {
    setHoveredCountry(null);
  }, []);

  // Accordion node click -> fly camera
  const handleClickGeoNode = useCallback((nodeId: string, level: string) => {
    if (level === 'country') {
      handleGeoClick(nodeId);
    } else if (level === 'region') {
      const regionTrackers = trackers.filter(t => t.region === nodeId && t.mapCenter);
      if (regionTrackers.length > 0) {
        const avgLat = regionTrackers.reduce((s, t) => s + t.mapCenter!.lat, 0) / regionTrackers.length;
        const avgLng = regionTrackers.reduce((s, t) => s + t.mapCenter!.lon, 0) / regionTrackers.length;
        globeRef.current?.flyTo?.(avgLat, avgLng, 2.0, 1200);
        globeRef.current?.setAutoRotate?.(false);
      }
      setActiveGeoPath([nodeId]);
      setActiveTracker(null);
    }
  }, [trackers, handleGeoClick]);

  const handleToggleFollow = useCallback((slug: string) => {
    // onFollowsChange brings the new list back to this state.
    trackEvent('tracker_followed', { tracker_slug: slug, following: toggleFollow(slug).includes(slug), from: 'map' });
  }, []);

  const handleToggleCompare = useCallback((slug: string) => {
    setCompareSlugs(prev =>
      prev.includes(slug)
        ? prev.filter(s => s !== slug)
        : [...prev, slug],
    );
  }, []);

  const handleClearCompare = useCallback(() => {
    setCompareSlugs([]);
  }, []);

  // The globe follows the phone's stories.
  const handleStoryTrackerChange = useCallback((slug: string) => {
    setStorySlug(slug);
    const topic = trackers.find((x) => x.slug === slug);
    if (!topic?.mapCenter) return;
    const altitude = topic.aggregate || topic.region === 'global' ? 3 : topic.country ? 1.2 : 2;
    globeRef.current?.flyTo?.(topic.mapCenter.lat, topic.mapCenter.lon, altitude, 2000);
    globeRef.current?.setAutoRotate?.(false);
  }, [trackers]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';

      if (e.key === 'Escape') {
        if (showHelp) { setShowHelp(false); return; }
        if (showAlerts) { setShowAlerts(false); return; }
        if (group) { setGroup(null); return; }
        if (dossier.target) { dossier.close(); return; }
        if (compareSlugs.length > 0) { setCompareSlugs([]); return; }
        if (isInput) { (target as HTMLInputElement).blur(); return; }
        // Esc forgets the chosen topic, and the one under the mouse; the tour stays paused until ▶ (audit F1).
        setHoveredTracker(null);
        handleSelect(null);
        return;
      }

      if (isInput) return;

      switch (e.key) {
        case '/':
          e.preventDefault();
          searchRef.current?.focus();
          break;
        case '?':
          e.preventDefault();
          setShowHelp(prev => !prev);
          break;
        case 'f':
        case 'F':
          if (activeTracker) {
            e.preventDefault();
            handleToggleFollow(activeTracker);
          }
          break;
        case 'b':
        case 'B':
          e.preventDefault();
          trackEvent('broadcast_mode_toggled', { enabled: tour.paused });
          if (tour.paused) resumeTour(); else pauseTour();
          break;
        case 'g':
        case 'G':
          e.preventDefault();
          globeRef.current?.toggleRotation?.();
          break;
        case 'l':
        case 'L':
          e.preventDefault();
          globeRef.current?.toggleCityLights?.();
          break;
        case 'r':
        case 'R':
          if (!e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            handleToggleRadioLayer();
          }
          break;
        case 'c':
        case 'C':
          if (activeTracker) {
            e.preventDefault();
            handleToggleCompare(activeTracker);
          }
          break;
        case 's':
        case 'S':
          if (!e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            setShareTrigger(n => n + 1);
          }
          break;
        case 'a':
        case 'A':
          if (!e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            dossier.close();
            setShowAlerts(prev => !prev);
          }
          break;
        case 'o':
        case 'O':
          if (activeTracker) {
            e.preventDefault();
            window.location.href = trackerHref(basePath, activeTracker, locale);
          }
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activeTracker, showHelp, showAlerts, group, tour.paused, pauseTour, resumeTour, handleSelect, dossier.target, dossier.close, compareSlugs.length, handleToggleFollow, handleToggleCompare, handleToggleRadioLayer, basePath, locale]);

  const sidebarStyle: React.CSSProperties = isMobile
    ? mobileTab === 'trackers' ? styles.sidebar : { ...styles.sidebar, display: 'none' }
    : sidebarCollapsed ? styles.sidebarCollapsed : styles.sidebar;
  const rail = useMemo(
    () => sortByRelevance(trackers.filter((x) => x.status === 'active'), followedSlugs, snapshotTime(trackers)).slice(0, RAIL_TOPICS),
    [trackers, followedSlugs],
  );
  const openList = () => {
    setSidebarCollapsed(false);
    try { localStorage.setItem(SIDEBAR_PREF_KEY, 'expanded'); } catch { /* private mode */ }
  };

  return (
    <div className={`command-center-root cc-mobile-tab-${mobileTab}`} style={styles.container}>

      {/* Overlay Nav */}
      <div ref={navRef} className="cc-nav" role="group" aria-label={t('cc.navLabel', locale)} data-testid="map-bar">
        <h2 className="cc-nav-title">{t('homeEd.mapTitle', locale)}</h2>
        <div className="cc-nav-tools">
          <button
            type="button"
            className={`wb-pill wb-pill--over cc-alerts-btn${criticalCount > 0 ? ' has-critical' : ''}`}
            onClick={() => { dossier.close(); setShowAlerts(prev => !prev); }}
            aria-pressed={showAlerts}
            data-testid="alerts-toggle"
          >
            <span aria-hidden="true">⚠</span>
            {/* On a phone the word is for the ear and the number for the eye. */}
            <span className="cc-alerts-count" data-testid="alerts-count">{tf('alerts.count', locale, { n: alertCount }).split(/(\d+)/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part && <span key={i} className="cc-alerts-word">{part}</span>))}</span>
          </button>
          <ShareViewButton buildUrl={buildShareUrl} trigger={shareTrigger} compact />
          <button type="button" className="wb-pill wb-pill--icon wb-pill--over cc-help-btn" onClick={() => setShowHelp(prev => !prev)} aria-pressed={showHelp} aria-label={t('cc.help', locale)} title={t('cc.help', locale)} data-testid="help-toggle">?</button>
          {/* On a phone the counts would push the buttons off the bar. */}
          {!isMobile && (
            <>
              <span className="cc-nav-fact"><b>{trackerCount}</b> {t('cc.trackersBadge', locale)}</span>
              <span className="cc-nav-fact"><b>{updatedTodayCount}</b> {t('cc.updatedToday', locale)}</span>
            </>
          )}
        </div>
      </div>

      <div id="tour-globe" className="cc-globe" style={{
        ...(sidebarCollapsed && !isMobile ? styles.globeExpanded : styles.globe),
        ...(isMobile ? { paddingTop: '2.5rem' } : {}),
      }} role="region" aria-label={t('cc.globeLabel', locale)}>
        <Suspense fallback={
          <div style={styles.globeLoading}>
            <style>{`
              @keyframes globeScan { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
            `}</style>
            {/* Globe */}
            <div style={styles.globePlaceholder}>
              {/* Scanning line */}
              <div style={{
                position: 'absolute', inset: -10, borderRadius: '50%',
                background: 'conic-gradient(from 0deg, transparent 0%, transparent 70%, var(--accent-blue-dim) 85%, transparent 100%)',
                animation: 'globeScan 3s linear infinite',
              }} />
            </div>
            {/* Status text */}
            <div style={styles.globeLoadingText}>{t('cc.initGlobe', locale)}</div>
          </div>
        }>
          <GlobePanel
            ref={globeRef}
            trackers={trackers}
            activeTracker={activeTracker}
            hoveredTracker={hoveredTracker}
            followedSlugs={followedSlugs}
            featuredSlug={featuredSlug}
            onSelectTracker={handleSelect}
            onHoverTracker={setHoveredTracker}
            onOpenGroup={(next) => { setShowAlerts(false); dossier.close(); pauseTour(); setGroup(next); }}
            viewMode={viewMode}
            countriesGeoJSON={viewMode === 'geographic' ? countriesGeoJSON : null}
            countryDensity={countryDensity}
            hoveredCountry={hoveredCountry}
            activeCountry={activeCountry}
            onPolygonClick={handleGeoClick}
            onGlobeRightClick={handleGlobeRightClick}
            onPolygonHover={setHoveredCountry}
            pendingCandidates={pendingPins}
            radioStations={radioLayerOn ? radioStations : NO_RADIO_STATIONS}
            onSelectRadioStation={setSelectedRadioStation}
            radioLayerOn={radioLayerOn}
            radioLayerStatus={radioLayerStatus}
            onToggleRadioLayer={handleToggleRadioLayer}
            onRetryRadioLayer={handleRetryRadioLayer}
            onUserInteract={handleGlobeInteract}
            resting={isMobile && !storiesPlaying}
          />
        </Suspense>
        {!isMobile && (
          <BroadcastOverlay
            tour={tour}
            left={leftTour || activeTracker !== null}
            onLeave={leaveTour}
            onPause={pauseTour}
            onResume={resumeTour}
            onOpenTopic={handleSelect}
            basePath={basePath}
          />
        )}
      </div>
      {isMobile && (
        <div className="cc-phone-tabs">
          <button
            data-testid="mobile-tab-live"
            onClick={() => setMobileTab('live')}
            className={`cc-feed-tab${mobileTab === 'live' ? ' is-active' : ''}`}
            aria-pressed={mobileTab === 'live'}
          >
            {t('cc.tabLive', locale)}
          </button>
          <button
            data-testid="mobile-tab-trackers"
            onClick={() => setMobileTab('trackers')}
            className={`cc-feed-tab${mobileTab === 'trackers' ? ' is-active' : ''}`}
            aria-pressed={mobileTab === 'trackers'}
          >
            {t('cc.tabTrackers', locale)}
          </button>
        </div>
      )}
      {/* Mobile story carousel — rendered unconditionally so SSR HTML
          contains the LCP-critical text without waiting for JS to detect
          viewport. Hidden on desktop and on mobile when mobileTab !== 'live'
          via the cc-mobile-live-slot CSS class (see MapPage.astro).
          suppressHydrationWarning: useStoryState reads localStorage seenSlugs
          on the client which can reorder eligible stories vs the SSR pass.
          The structure is identical, only the rendered text may differ;
          React updates text in-place without unmounting, so the SSR'd LCP
          element still satisfies LCP. */}
      <div
        className={`cc-mobile-live-slot ${mobileTab === 'live' ? 'cc-mobile-live-active' : ''}`}
        style={{ flex: '1 1 0%', overflow: 'hidden', position: 'relative' as const, minHeight: 0 }}
        suppressHydrationWarning
      >
        <MobileStoryCarousel
          trackers={trackers}
          basePath={basePath}
          followedSlugs={followedSlugs}
          onToggleFollow={handleToggleFollow}
          selected={activeTracker ? trackers.find((x) => x.slug === activeTracker) : undefined}
          onClose={() => handleSelect(null)}
          onTrackerChange={handleStoryTrackerChange}
          onPlayingChange={setStoriesPlaying}
          enabled={isMobile && mobileTab === 'live'}
          locale={locale}
        />
      </div>
      <nav id="tour-sidebar" className="cc-sidebar" style={sidebarStyle} aria-label={t('cc.directoryLabel', locale)} data-sidebar-default={sidebarPrefApplied ? undefined : ''}>
        {!isMobile && sidebarCollapsed ? (
          <div className="cc-rail">
            <button type="button" onClick={openList} className="wb-pill wb-pill--icon" aria-label={t('cc.expandSidebar', locale)} title={t('cc.expandSidebar', locale)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            {rail.map((x) => (
              <button key={x.slug} type="button" className="cc-rail-topic" onClick={() => handleSelect(x.slug)} title={x.shortName} aria-label={x.shortName}>{x.icon}</button>
            ))}
          </div>
        ) : (
          <>
            {!isMobile && (
              <button
                onClick={() => {
                  setSidebarCollapsed(true);
                  try { localStorage.setItem(SIDEBAR_PREF_KEY, 'collapsed'); } catch {}
                }}
                className="wb-pill wb-pill--icon cc-list-close"
                aria-label={t('cc.collapseSidebar', locale)}
                title={t('cc.collapseSidebar', locale)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
            )}
            <SidebarPanel
              trackers={trackers}
              basePath={basePath}
              activeTracker={isMobile ? null : activeTracker}
              followedSlugs={followedSlugs}
              areas={areas}
              onToggleArea={handleToggleArea}
              onSelectTracker={handleSelect}
              onHoverTracker={setHoveredTracker}
              onToggleFollow={handleToggleFollow}
              compareSlugs={compareSlugs}
              onToggleCompare={handleToggleCompare}
              locale={locale}
              searchRef={searchRef}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              geoExpandedKeys={geoExpandedKeys}
              onGeoExpandedKeysChange={setGeoExpandedKeys}
              onHoverGeoNode={handleHoverGeoNode}
              onLeaveGeoNode={handleLeaveGeoNode}
              onClickGeoNode={handleClickGeoNode}
              activeGeoPath={activeGeoPath}
              featuredSlug={isMobile ? null : featuredSlug}
            />
          </>
        )}
      </nav>

      {group && (
        <GroupPanel group={group} trackers={trackers} basePath={basePath} locale={locale} onSelect={handleSelect} onClose={() => setGroup(null)} />
      )}

      {/* Radio-station pin card (Task 9) */}
      {selectedRadioStation && (
        <RadioStationCard station={selectedRadioStation} onClose={() => setSelectedRadioStation(null)} className="home-radio-card" />
      )}

      {/* Click dossier (E4) */}
      {dossier.target && (
        <DossierPanel
          loading={dossier.loading}
          error={dossier.error}
          dossier={dossier.dossier}
          onClose={dossier.close}
          onSelectTracker={handleSelect}
          basePath={basePath}
          className="cc-dossier"
        />
      )}

      {/* Light-scan alerts panel (E3) */}
      <AlertsPanel
        open={showAlerts}
        onClose={() => setShowAlerts(false)}
        onSelectTracker={handleSelect}
        onLocate={(lat, lng) => globeRef.current?.flyTo?.(lat, lng, 1.2, 1200)}
        locale={locale}
        topicName={topicName}
        auditHref={`${basePath}breaking-news-audit/`}
      />

      {/* Tracker comparison panel */}
      {compareSlugs.length >= 2 && (
        <ComparePanel
          trackers={trackers}
          compareSlugs={compareSlugs}
          onClose={handleClearCompare}
          onRemove={handleToggleCompare}
          basePath={basePath}
          locale={locale}
        />
      )}

      {/* Keyboard shortcuts help overlay */}
      {showHelp && (
        <div className="cc-help" onClick={() => setShowHelp(false)}>
          <div className="wb-panel cc-help-panel" onClick={e => e.stopPropagation()}>
            <div className="cc-help-tour">
              <div>
                <div>{t('tour.newHere', locale)}</div>
                {(() => {
                  const ts = getTourState(isMobile ? 'mobile' : 'desktop').completedAt;
                  if (!ts) return null;
                  const date = new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
                  return <div className="cc-help-note">{t('tour.lastCompleted', locale)} {date}</div>;
                })()}
              </div>
              <button
                type="button"
                className="wb-pill"
                onClick={() => {
                  resetTour(isMobile ? 'mobile' : 'desktop');
                  setShowHelp(false);
                  if (isMobile) setMobileTab('live');
                  // The phone's tour lives in the stories' tab: after it is there.
                  setTimeout(() => window.dispatchEvent(new CustomEvent(isMobile ? MOBILE_TOUR_REPLAY_EVENT : TOUR_REPLAY_EVENT)), 0);
                }}
              >
                ▶ {t('tour.replay', locale)}
              </button>
            </div>
            <div className="cc-help-row"><span>{t('cc.helpMotion', locale)}</span> <MotionToggle className="wb-pill wb-pill--icon" /></div>
            <div className="cc-help-title">{t('areas.title', locale)}</div>
            <div className="cc-help-areas">
              <AreaChips areas={areas} follows={followedSlugs} locale={locale} onToggle={handleToggleArea} />
            </div>
            <p className="cc-help-row"><a href={report.href} hrefLang={report.hreflang}>{t('site.report', locale)}</a></p>
            <div className="cc-help-title">{t('shortcuts.title', locale)}</div>
            <div className="cc-help-keys">
              {SHORTCUTS.map(s => (
                <div key={s.key}>
                  <kbd>{s.key}</kbd>
                  <span>{t(s.tKey as any, locale)}</span>
                </div>
              ))}
            </div>
            <div className="cc-help-note cc-help-close"><kbd>?</kbd> / <kbd>Esc</kbd> {t('shortcuts.close', locale)}</div>
          </div>
        </div>
      )}

      {!isMobile && <OnboardingTour areas={areas} follows={followedSlugs} onToggleArea={handleToggleArea} />}
    </div>
  );
}

const styles = {
  container: {
    display: 'flex',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    background: 'var(--bg-primary)',
    position: 'relative' as const,
  } as React.CSSProperties,

  globe: {
    flex: '6 1 0%',
    position: 'relative' as const,
    minWidth: 0,
    transition: 'flex 0.3s ease',
  } as React.CSSProperties,

  globeExpanded: {
    flex: '1 1 0%',
    position: 'relative' as const,
    minWidth: 0,
    transition: 'flex 0.3s ease',
  } as React.CSSProperties,

  globeLoading: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    background: 'radial-gradient(ellipse at 50% 40%, #0f1923 0%, var(--bg-primary) 60%)',
    position: 'relative' as const,
    overflow: 'hidden',
  } as React.CSSProperties,

  globePlaceholder: {
    width: 160,
    height: 160,
    borderRadius: '50%',
    background: 'radial-gradient(circle at 38% 32%, #1a4a7a 0%, #122a4a 30%, #0a1628 60%, #050a12 100%)',
    position: 'relative' as const,
    boxShadow: 'var(--shadow-panel)',
  } as React.CSSProperties,

  globeLoadingText: {
    marginTop: 16,
    fontFamily: "var(--font-text)",
    fontSize: '0.75rem',
    // Full-opacity muted grey (~6:1 on the dark background). At 60 % it failed
    // WCAG AA contrast and made the axe gate flaky whenever it scanned before
    // the globe finished loading.
    color: 'var(--text-secondary)',
  } as React.CSSProperties,

  sidebar: {
    flex: '4 1 0%',
    minWidth: 280,
    maxWidth: 440,
    borderLeft: '1px solid var(--border)',
    overflow: 'hidden',
    transition: 'flex 0.35s cubic-bezier(0.4, 0, 0.2, 1), min-width 0.35s cubic-bezier(0.4, 0, 0.2, 1), max-width 0.35s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.25s ease',
    position: 'relative' as const,
    opacity: 1,
  } as React.CSSProperties,

  sidebarCollapsed: {
    flex: '0 0 60px',
    minWidth: 60,
    maxWidth: 60,
    borderLeft: '1px solid var(--border)',
    overflow: 'hidden',
    transition: 'flex 0.35s cubic-bezier(0.4, 0, 0.2, 1), min-width 0.35s cubic-bezier(0.4, 0, 0.2, 1), max-width 0.35s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.25s ease',
  } as React.CSSProperties,
};

/* Note: mobile layout overrides are in MapPage.astro's <style is:global> block */
