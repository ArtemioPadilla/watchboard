import { useEffect, useRef, useState, useMemo, forwardRef, useImperativeHandle } from 'react';
import { useMotionPreference } from '../shared/useMotionPreference';
import { t } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import type { RadioStationProperties } from '../../../lib/radio-station';
import { RADIO_STATION_SVG } from '../../../lib/radio-icons';
import type { GlobeRadioStation } from '../../../lib/radio-global';

export type { GlobeRadioStation };
export type RadioLayerStatus = 'idle' | 'loading' | 'ready' | 'error';

interface GlobePoint {
  type: 'hub' | 'event';
  slug: string;
  lat: number;
  lng: number;
  color: string;
  name: string;
}

interface GlobeRing {
  slug: string;
  lat: number;
  lng: number;
  color: string;
  freshness: 'fresh' | 'recent';
}

interface GlobeArc {
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  color: string;
  seriesId: string;
}

interface Props {
  trackers: TrackerCardData[];
  activeTracker: string | null;
  hoveredTracker: string | null;
  followedSlugs: string[];
  broadcastMode?: boolean;
  featuredSlug?: string | null;
  cityLights?: boolean;
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  // Geographic mode polygon layer
  viewMode?: 'operations' | 'geographic' | 'domain';
  countriesGeoJSON?: any | null;
  countryDensity?: Map<string, number>;
  hoveredCountry?: string | null;
  activeCountry?: string | null;
  onPolygonClick?: (isoA2: string) => void;
  onPolygonHover?: (isoA2: string | null) => void;
  /** Right-click anywhere on the globe (E4 dossier). */
  onGlobeRightClick?: (lat: number, lng: number) => void;
  /** Geolocated light-scan candidates awaiting triage (E6.H2): dotted tier-4 pins. */
  pendingCandidates?: PendingPin[];
  /** Capped radio-station pins (Task 9): pink dots, click opens RadioStationCard. */
  radioStations?: GlobeRadioStation[];
  onSelectRadioStation?: (s: RadioStationProperties) => void;
  /** Radio layer toggle (off by default, owned by CommandCenter). */
  radioLayerOn?: boolean;
  radioLayerStatus?: RadioLayerStatus;
  onToggleRadioLayer?: () => void;
  onRetryRadioLayer?: () => void;
  /** The visitor dragged, rotated or zoomed the globe (stops the tour, audit F1). */
  onUserInteract?: () => void;
}

export interface PendingPin {
  id: string;
  lat: number;
  lon: number;
  title: string;
  source: string;
  tracker: string | null;
  url: string;
  place?: string;
}

function hexToRgb(hex: string): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `${r},${g},${b}`;
}

const base = import.meta.env.BASE_URL || '/watchboard';
const basePath = base.endsWith('/') ? base : `${base}/`;
const EARTH_LIGHTS_URL = `${basePath}textures/earth-dark-blend-4k.webp`;
const EARTH_DARK_URL = `${basePath}textures/earth-dark-threejs.jpg`;
const BUMP_URL = `${basePath}textures/earth-topology.webp`;

function computeFreshnessClass(lastUpdated: string): 'fresh' | 'recent' | 'stale' {
  const ageHrs = (Date.now() - new Date(lastUpdated).getTime()) / 3600000;
  if (ageHrs < 24) return 'fresh';
  if (ageHrs < 48) return 'recent';
  return 'stale';
}

function buildRings(trackers: TrackerCardData[]): GlobeRing[] {
  const rings: GlobeRing[] = [];
  for (const t of trackers) {
    if (!t.mapCenter) continue;
    const freshness = computeFreshnessClass(t.lastUpdated);
    if (freshness === 'stale') continue;
    rings.push({
      slug: t.slug,
      lat: t.mapCenter.lat,
      lng: t.mapCenter.lon,
      color: t.color || '#3498db',
      freshness,
    });
  }
  return rings;
}

function buildArcs(trackers: TrackerCardData[]): GlobeArc[] {
  const arcs: GlobeArc[] = [];
  const seriesMap = new Map<string, TrackerCardData[]>();

  for (const t of trackers) {
    if (!t.seriesId || !t.mapCenter) continue;
    if (!seriesMap.has(t.seriesId)) seriesMap.set(t.seriesId, []);
    seriesMap.get(t.seriesId)!.push(t);
  }

  for (const [seriesId, members] of seriesMap) {
    if (members.length < 2) continue;
    members.sort((a, b) => (a.seriesOrder ?? 0) - (b.seriesOrder ?? 0));
    for (let i = 0; i < members.length - 1; i++) {
      const a = members[i];
      const b = members[i + 1];
      if (!a.mapCenter || !b.mapCenter) continue;
      // Skip arcs between trackers at the same location
      if (Math.abs(a.mapCenter.lat - b.mapCenter.lat) < 1 && Math.abs(a.mapCenter.lon - b.mapCenter.lon) < 1) continue;
      arcs.push({
        startLat: a.mapCenter.lat,
        startLng: a.mapCenter.lon,
        endLat: b.mapCenter.lat,
        endLng: b.mapCenter.lon,
        color: a.color || '#3498db',
        seriesId,
      });
    }
  }
  return arcs;
}

// Offset overlapping hub markers so they don't stack
function offsetOverlappingHubs(points: GlobePoint[]): GlobePoint[] {
  const hubs = points.filter(p => p.type === 'hub');
  const THRESHOLD = 3; // degrees
  for (let i = 0; i < hubs.length; i++) {
    for (let j = i + 1; j < hubs.length; j++) {
      const a = hubs[i];
      const b = hubs[j];
      const dlat = Math.abs(a.lat - b.lat);
      const dlng = Math.abs(a.lng - b.lng);
      if (dlat < THRESHOLD && dlng < THRESHOLD) {
        // Offset both slightly in opposite directions
        const angle = Math.atan2(b.lat - a.lat, b.lng - a.lng) || (j * 0.5);
        const offset = 1.5;
        a.lat -= Math.sin(angle) * offset;
        a.lng -= Math.cos(angle) * offset;
        b.lat += Math.sin(angle) * offset;
        b.lng += Math.cos(angle) * offset;
      }
    }
  }
  return points;
}

function buildHubPoints(trackers: TrackerCardData[]): GlobePoint[] {
  const points: GlobePoint[] = [];
  for (const t of trackers) {
    if (t.mapCenter) {
      points.push({
        type: 'hub',
        slug: t.slug,
        lat: t.mapCenter.lat,
        lng: t.mapCenter.lon,
        color: t.color || '#3498db',
        name: t.shortName,
      });
    }
  }
  return offsetOverlappingHubs(points);
}

function mergeEventPoints(
  hubs: GlobePoint[],
  eventData: Record<string, Array<{ lat: number; lon: number; color: string }>>,
  trackers: TrackerCardData[],
): GlobePoint[] {
  const eventPoints: GlobePoint[] = [];
  for (const t of trackers) {
    const eps = eventData[t.slug];
    if (!eps) continue;
    for (const ep of eps) {
      eventPoints.push({
        type: 'event',
        slug: t.slug,
        lat: ep.lat,
        lng: ep.lon,
        color: ep.color,
        name: t.shortName,
      });
    }
  }
  return [...eventPoints, ...hubs];
}

export interface GlobePanelHandle {
  toggleRotation?: () => void;
  flyTo?: (lat: number, lng: number, altitude: number, durationMs: number) => void;
  setAutoRotate?: (enabled: boolean, speed?: number) => void;
  toggleCityLights?: () => void;
}

// Only the top N stations (by votes — radioStations arrives pre-sorted
// descending from CommandCenter) get the pulse ring: 300 infinite CSS
// animations stacked on top of globe.gl's own render loop is measurably
// costly, and the ring is a "look here" affordance the busiest stations
// don't need duplicated 300 times over.
const RADIO_PULSE_TOP_N = 20;

const GlobePanel = forwardRef<GlobePanelHandle, Props>(function GlobePanel({
  trackers,
  activeTracker,
  hoveredTracker,
  followedSlugs,
  broadcastMode = false,
  featuredSlug = null,
  cityLights: cityLightsProp = true,
  onSelectTracker,
  onHoverTracker,
  viewMode,
  countriesGeoJSON,
  countryDensity,
  hoveredCountry,
  activeCountry,
  onPolygonClick,
  onGlobeRightClick,
  onPolygonHover,
  pendingCandidates = [],
  radioStations = [],
  onSelectRadioStation,
  radioLayerOn = false,
  radioLayerStatus = 'idle',
  onToggleRadioLayer,
  onRetryRadioLayer,
  onUserInteract,
}, ref) {
  const locale = useLocale();
  // Reduced motion / pause button: no auto-rotation, no pulsing rings or
  // animated arcs, and every camera move is a jump instead of a fly-to.
  // Enforced here, at the one place that drives the camera, so callers
  // (broadcast hook, CommandCenter clicks) need not each remember it.
  const { still, stillRef } = useMotionPreference();
  const [loading, setLoading] = useState(true);
  const [cityLights, setCityLights] = useState(cityLightsProp);
  const containerRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<any>(null);
  const activeRef = useRef(activeTracker);
  const hoveredRef = useRef(hoveredTracker);

  const followedRef = useRef(followedSlugs);
  activeRef.current = activeTracker;
  hoveredRef.current = hoveredTracker;
  followedRef.current = followedSlugs;

  // Refs for polygon color accessors (read current values without re-configuring globe)
  const hoveredCountryRef = useRef(hoveredCountry);
  const activeCountryRef = useRef(activeCountry);
  const countryDensityRef = useRef(countryDensity);
  const onPolygonClickRef = useRef(onPolygonClick);
  const onGlobeRightClickRef = useRef(onGlobeRightClick);
  const onPolygonHoverRef = useRef(onPolygonHover);
  const pointClickedRef = useRef(false);

  hoveredCountryRef.current = hoveredCountry;
  activeCountryRef.current = activeCountry;
  countryDensityRef.current = countryDensity;
  onPolygonClickRef.current = onPolygonClick;
  onGlobeRightClickRef.current = onGlobeRightClick;
  onPolygonHoverRef.current = onPolygonHover;

  // Compute maxDensity for polygon opacity formula
  const maxDensity = useMemo(() => {
    if (!countryDensity || countryDensity.size === 0) return 1;
    return Math.max(1, ...countryDensity.values());
  }, [countryDensity]);

  const maxDensityRef = useRef(maxDensity);
  maxDensityRef.current = maxDensity;

  // Build ISO -> region lookup from trackers
  const isoToRegionRef = useRef(new Map<string, string>());
  useMemo(() => {
    const map = new Map<string, string>();
    for (const t of trackers) {
      if (t.geoPath && t.geoPath[0] && t.region) {
        map.set(t.geoPath[0], t.region);
      }
    }
    isoToRegionRef.current = map;
  }, [trackers]);

  function isCountryInRegion(iso: string, hoveredRegion: string): boolean {
    const regionId = hoveredRegion.replace('region:', '');
    return isoToRegionRef.current.get(iso) === regionId;
  }

  function getPolygonCapColor(feature: any): string {
    const iso = feature.properties?.ISO_A2;
    const density = countryDensityRef.current;
    const maxD = maxDensityRef.current;
    const count = density?.get(iso) ?? 0;
    const baseOpacity = 0.04 + 0.22 * (count / maxD);
    const hovered = hoveredCountryRef.current;
    const active = activeCountryRef.current;

    if (iso === hovered || (hovered?.startsWith('region:') && isCountryInRegion(iso, hovered))) {
      return 'rgba(52,152,219,0.35)';
    }
    if (iso === active) {
      return 'rgba(52,152,219,0.28)';
    }
    if (count > 0) {
      return `rgba(52,152,219,${baseOpacity.toFixed(3)})`;
    }
    return 'rgba(52,152,219,0.04)';
  }

  function getPolygonStrokeColor(feature: any): string {
    const iso = feature.properties?.ISO_A2;
    const density = countryDensityRef.current;
    const count = density?.get(iso) ?? 0;
    const hovered = hoveredCountryRef.current;
    const active = activeCountryRef.current;

    if (iso === hovered || iso === active ||
        (hovered?.startsWith('region:') && isCountryInRegion(iso, hovered))) {
      return 'rgba(52,152,219,0.6)';
    }
    if (count > 0) {
      return 'rgba(52,152,219,0.18)';
    }
    return 'rgba(255,255,255,0.06)';
  }

  const hubPoints = buildHubPoints(trackers);
  const pointsRef = useRef<GlobePoint[]>(hubPoints);

  const rings = buildRings(trackers);
  const ringsRef = useRef(rings);
  ringsRef.current = rings;

  const arcs = buildArcs(trackers);
  const arcsRef = useRef(arcs);
  arcsRef.current = arcs;

  const onSelectRef = useRef(onSelectTracker);
  onSelectRef.current = onSelectTracker;
  const onUserInteractRef = useRef(onUserInteract);
  onUserInteractRef.current = onUserInteract;
  const onHoverRef = useRef(onHoverTracker);
  onHoverRef.current = onHoverTracker;
  const onSelectRadioRef = useRef(onSelectRadioStation);
  onSelectRadioRef.current = onSelectRadioStation;

  useImperativeHandle(ref, () => ({
    toggleRotation: () => {
      const controls = globeRef.current?.controls();
      if (controls) controls.autoRotate = !controls.autoRotate;
    },
    flyTo: (lat: number, lng: number, altitude: number, durationMs: number) => {
      if (globeRef.current) {
        globeRef.current.pointOfView({ lat, lng, altitude }, stillRef.current ? 0 : durationMs);
      }
    },
    setAutoRotate: (enabled: boolean, speed = 0.3) => {
      if (globeRef.current) {
        const controls = globeRef.current.controls();
        if (controls) {
          controls.autoRotate = enabled && !stillRef.current;
          controls.autoRotateSpeed = speed;
        }
      }
    },
    toggleCityLights: () => {
      setCityLights(prev => !prev);
    },
  }));

  // Point accessors — handle both hub and event types
  function getPointColor(d: any): string {
    const active = activeRef.current;
    const hovered = hoveredRef.current;
    const followed = followedRef.current;
    if (d.type === 'event') {
      if (active && d.slug !== active) return d.color + '20';
      if (active && d.slug === active) return d.color + 'cc';
      return d.color + '60';
    }
    // Hub markers: followed trackers stay bright even when another is selected
    if (active && d.slug !== active && d.slug !== hovered) {
      if (followed.includes(d.slug)) return d.color + '90';
      return d.color + '40';
    }
    return d.color;
  }

  function getPointRadius(d: any): number {
    const followed = followedRef.current;
    if (d.type === 'event') {
      if (activeRef.current === d.slug) return 0.12;
      return 0.08;
    }
    if (d.slug === activeRef.current) return 0.55;
    if (d.slug === hoveredRef.current) return 0.4;
    if (followed.includes(d.slug)) return 0.35;
    return 0.28;
  }

  function getPointAltitude(d: any): number {
    const followed = followedRef.current;
    if (d.type === 'event') {
      if (activeRef.current === d.slug) return 0.02;
      return 0.005;
    }
    if (d.slug === activeRef.current) return 0.06;
    if (d.slug === hoveredRef.current) return 0.03;
    if (followed.includes(d.slug)) return 0.02;
    return 0.012;
  }

  // Initialize globe
  useEffect(() => {
    if (!containerRef.current) return;
    let destroyed = false;

    // Defer globe init to avoid blocking main thread (TBT improvement)
    const initGlobe = () => import('globe.gl').then(({ default: Globe }) => {
      if (destroyed || !containerRef.current) return;

      // Preload the dark (no-lights) texture for toggle
      const darkImg = new Image();
      darkImg.crossOrigin = 'anonymous';
      darkImg.src = EARTH_DARK_URL;

      // `new Globe(el)` is the only form globe.gl 2.45 declares
      // (`new(element, configOptions?): GlobeInstance`). The legacy Kapsule
      // call `Globe()(el)` still works at runtime, which is why this went
      // unnoticed as the last entry in the type baseline.
      const globe = new Globe(containerRef.current)
        .globeImageUrl(EARTH_LIGHTS_URL)
        .bumpImageUrl(BUMP_URL)
        .backgroundColor('rgba(0,0,0,0)')
        .showAtmosphere(true)
        .atmosphereColor('#3498db')
        .atmosphereAltitude(0.18)
        .pointsData(pointsRef.current)
        .pointLat('lat')
        .pointLng('lng')
        .pointColor(getPointColor)
        .pointAltitude(getPointAltitude)
        .pointRadius(getPointRadius)
        .pointsMerge(false)
        .pointLabel((d: any) => {
          if (d.type === 'event') return '';
          return `
            <div style="
              background: rgba(13,17,23,0.95);
              border: 1px solid ${d.color}50;
              border-radius: 6px;
              padding: 6px 10px;
              font-family: 'JetBrains Mono', monospace;
              font-size: 11px;
              color: #e6edf3;
              backdrop-filter: blur(8px);
              pointer-events: none;
            ">
              <div style="font-weight: 600;">${d.name}</div>
            </div>
          `;
        })
        .onPointClick((point: any) => {
          pointClickedRef.current = true;
          setTimeout(() => { pointClickedRef.current = false; }, 50);
          const slug = point.slug;
          onSelectRef.current(activeRef.current === slug ? null : slug);
        })
        .onPointHover((point: any) => {
          if (point?.type === 'hub') {
            onHoverRef.current(point.slug);
            if (containerRef.current) containerRef.current.style.cursor = 'pointer';
          } else if (point?.type === 'event') {
            onHoverRef.current(point.slug);
            if (containerRef.current) containerRef.current.style.cursor = 'pointer';
          } else {
            onHoverRef.current(null);
            if (containerRef.current) containerRef.current.style.cursor = 'grab';
          }
        })
        .onGlobeClick(() => {
          onSelectRef.current(null);
        })
        .onGlobeRightClick(({ lat, lng }: { lat: number; lng: number }) => {
          onGlobeRightClickRef.current?.(lat, lng);
        })
        // In geographic view the choropleth polygons sit above the globe
        // mesh and swallow the raycast, so land right-clicks never reach
        // onGlobeRightClick: forward them with the same coordinates.
        .onPolygonRightClick((_poly: any, _ev: MouseEvent, coords: { lat: number; lng: number }) => {
          if (coords) onGlobeRightClickRef.current?.(coords.lat, coords.lng);
        })
        // Animated rings on fresh/recent tracker hubs (none while still)
        .ringsData(stillRef.current ? [] : ringsRef.current)
        .ringLat('lat')
        .ringLng('lng')
        .ringColor((d: any) => {
          const active = activeRef.current;
          if (active && d.slug !== active) return `${d.color}15`;
          return (t: number) => `rgba(${hexToRgb(d.color)}, ${1 - t})`;
        })
        .ringMaxRadius((d: any) => d.freshness === 'fresh' ? 3 : 2)
        .ringPropagationSpeed((d: any) => d.freshness === 'fresh' ? 2 : 1)
        .ringRepeatPeriod((d: any) => d.freshness === 'fresh' ? 1200 : 2400)
        // Connection arcs between series trackers
        .arcsData(arcsRef.current)
        .arcStartLat('startLat')
        .arcStartLng('startLng')
        .arcEndLat('endLat')
        .arcEndLng('endLng')
        .arcColor((d: any) => `${d.color}30`)
        .arcDashLength(0.4)
        .arcDashGap(0.2)
        .arcDashAnimateTime(stillRef.current ? 0 : 2000)
        .arcStroke(0.3);

      // Initial camera position
      globe.pointOfView({ lat: 20, lng: 30, altitude: 2.2 });

      // Auto-rotate
      const controls = globe.controls();
      if (controls) {
        controls.autoRotate = !stillRef.current;
        controls.autoRotateSpeed = 0.3;
        controls.enableDamping = true;
        controls.dampingFactor = 0.1;
        controls.minDistance = 120;
        controls.maxDistance = 500;
        // OrbitControls fires 'start' only for the visitor's own drag, pinch
        // or wheel — never for auto-rotation or pointOfView() flights.
        controls.addEventListener?.('start', () => onUserInteractRef.current?.());
      }

      globeRef.current = globe;
      // e2e hook, dev server only: `import.meta.env.DEV` is false in `astro
      // build`, so this is compiled out of the published site. It lets
      // e2e/dossier.spec.ts aim the camera at an empty spot before its
      // right-click, instead of hitting whatever live pin sits at the centre.
      if (import.meta.env.DEV) (window as unknown as { __watchboardGlobe?: unknown }).__watchboardGlobe = globe;
      setLoading(false);

      // Lazy-load event points from static endpoint
      fetch(`${basePath}api/event-points.json`)
        .then(r => r.ok ? r.json() : {})
        .then((eventData: Record<string, Array<{ lat: number; lon: number; color: string }>>) => {
          if (destroyed) return;
          const allPoints = mergeEventPoints(hubPoints, eventData, trackers);
          pointsRef.current = allPoints;
          globe.pointsData(allPoints);
        })
        .catch(() => { /* keep hub-only points */ });

      // Responsive sizing
      const handleResize = () => {
        if (containerRef.current && globeRef.current) {
          globeRef.current
            .width(containerRef.current.clientWidth)
            .height(containerRef.current.clientHeight);
        }
      };
      window.addEventListener('resize', handleResize);
      handleResize();

      return () => {
        window.removeEventListener('resize', handleResize);
      };
    });

    const idle = typeof requestIdleCallback === 'function'
      ? requestIdleCallback : (cb: () => void) => setTimeout(cb, 100);
    idle(initGlobe);

    return () => {
      destroyed = true;
      if (globeRef.current) {
        globeRef.current._destructor();
        globeRef.current = null;
      }
    };
  }, []);

  // Update hub points when trackers change
  useEffect(() => {
    if (globeRef.current) {
      pointsRef.current = hubPoints;
      globeRef.current.pointsData(hubPoints);
    }
  }, [trackers]);

  // Pending light-scan candidates (E6.H2): DOM pins so they can be dotted,
  // labelled "unverified" and found by tests; separate from pointsData so a
  // candidate can never be mistaken for a verified event.
  const pendingLabelRef = useRef(t('globe.pendingCandidate', locale));
  pendingLabelRef.current = t('globe.pendingCandidate', locale);
  const radioLabelRef = useRef(t('layers.radioStations', locale));
  radioLabelRef.current = t('layers.radioStations', locale);
  const pendingConfiguredRef = useRef(false);
  // Audit F1: what is selected wears a solid reticle with its name; the
  // tour's current stop a dotted one. A bigger dot alone did not say which.
  const hubBySlug = useMemo(() => new Map(hubPoints.map(h => [h.slug, h])), [trackers]); // eslint-disable-line react-hooks/exhaustive-deps
  const reticles = useMemo(() => {
    const out: { kind: 'reticle'; id: string; lat: number; lon: number; title: string; color: string; variant: 'selected' | 'featured' }[] = [];
    const add = (slug: string | null | undefined, variant: 'selected' | 'featured') => {
      const hub = slug ? hubBySlug.get(slug) : undefined;
      if (hub) out.push({ kind: 'reticle', id: `${variant}-${hub.slug}`, lat: hub.lat, lon: hub.lng, title: hub.name, color: hub.color, variant });
    };
    add(activeTracker, 'selected');
    if (featuredSlug && featuredSlug !== activeTracker) add(featuredSlug, 'featured');
    return out;
  }, [activeTracker, featuredSlug, hubBySlug]);
  const htmlPins = useMemo(() => [
    ...reticles,
    ...pendingCandidates.map(p => ({ kind: 'pending' as const, ...p })),
    ...radioStations.map((s, i) => ({ kind: 'radio' as const, id: s.stationUuid, lat: s.lat, lon: s.lon, title: s.name, station: s, pulse: i < RADIO_PULSE_TOP_N })),
  ], [reticles, pendingCandidates, radioStations]);
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || loading) return;
    // Configure the element factory once: globe.gl rebuilds every DOM pin
    // whenever the accessor identity changes, so a new closure per poll
    // would re-render the whole layer every five minutes.
    if (!pendingConfiguredRef.current) {
      pendingConfiguredRef.current = true;
      globe
      .htmlLat('lat')
      .htmlLng('lon')
      .htmlAltitude(0.012)
      .htmlElement((d: any) => {
        if (d.kind === 'reticle') {
          // Decorative: the selection is announced by the sidebar row and
          // the card; clicks pass through to the hub underneath.
          const el = document.createElement('div');
          el.className = `cc-reticle cc-reticle--${d.variant}`;
          el.dataset.testid = `globe-reticle-${d.variant}`;
          el.setAttribute('aria-hidden', 'true');
          el.style.setProperty('--reticle-color', d.color);
          const name = document.createElement('span');
          name.className = 'cc-reticle-name';
          name.textContent = d.title;
          el.appendChild(name);
          return el;
        }
        if (d.kind === 'radio') {
          const el = document.createElement('div');
          el.className = d.pulse ? 'cc-radio-pin pulse' : 'cc-radio-pin';
          el.dataset.testid = 'radio-pin';
          el.title = d.title;
          // aria-label on a <div> with no role is ignored by assistive tech
          // and flagged by axe (aria-prohibited-attr); "img" makes it count.
          el.setAttribute('role', 'img');
          el.setAttribute('aria-label', `${radioLabelRef.current}: ${d.title}`);
          el.style.cssText = 'width:20px;height:20px;pointer-events:auto;cursor:pointer;transform:translate(-50%,-50%);position:relative;';
          el.innerHTML = RADIO_STATION_SVG;
          el.addEventListener('click', (ev) => { ev.stopPropagation(); onSelectRadioRef.current?.(d.station); });
          return el;
        }
        const label = pendingLabelRef.current;
        const el = document.createElement('div');
        el.className = 'cc-pending-pin';
        el.dataset.testid = 'pending-pin';
        el.dataset.alertId = d.id;
        el.title = `${label} · ${d.source}${d.place ? ` · ${d.place}` : ''}\n${d.title}`;
        el.setAttribute('role', 'img'); // see the radio pin above (A11Y-06)
        el.setAttribute('aria-label', `${label}: ${d.title}`);
        el.style.cssText = 'width:12px;height:12px;border-radius:50%;border:2px dotted var(--tier-4, #8b949e);background:rgba(139,148,158,0.15);box-shadow:0 0 6px rgba(139,148,158,0.5);pointer-events:auto;cursor:help;transform:translate(-50%,-50%);';
        el.addEventListener('click', (ev) => { ev.stopPropagation(); if (d.tracker) onSelectRef.current(d.tracker); });
        return el;
      });
    }
    globe.htmlElementsData(htmlPins);
  }, [htmlPins, loading]);

  // The WebGL canvas had no role and no name (A11Y-06); its text
  // alternative is the sidebar, which lists the same trackers.
  useEffect(() => {
    if (loading) return;
    const canvas = containerRef.current?.querySelector('canvas');
    if (!canvas) return;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', t('a11y.homeGlobeCanvas', locale));
  }, [loading, locale]);

  // Update visuals when selection/hover/broadcast changes
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    globe
      .pointColor(getPointColor)
      .pointRadius(getPointRadius)
      .pointAltitude(getPointAltitude)
      .ringColor((d: any) => {
        if (activeTracker && d.slug !== activeTracker) return `${d.color}15`;
        return (t: number) => `rgba(${hexToRgb(d.color)}, ${1 - t})`;
      })
      .ringMaxRadius((d: any) => {
        if (featuredSlug && d.slug === featuredSlug) return 5;
        return d.freshness === 'fresh' ? 3 : 2;
      })
      .ringPropagationSpeed((d: any) => {
        if (featuredSlug && d.slug === featuredSlug) return 4;
        return d.freshness === 'fresh' ? 2 : 1;
      });
  }, [activeTracker, hoveredTracker, followedSlugs, featuredSlug]);

  // Fly-to on selection — skipped in broadcast mode because the broadcast
  // hook already flew the camera (with its own distance-aware altitude),
  // and a second pointOfView() call here would re-trigger the fly animation
  // after the first one lands, causing a visible double-spin.
  // Depends on `trackers` (not the unmemoized `hubPoints`) so a tracker
  // data refresh moves the camera if the user is still on that tracker,
  // without re-running every render.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !activeTracker || broadcastMode) return;

    const hub = hubPoints.find(p => p.slug === activeTracker);
    if (hub) {
      globe.pointOfView({ lat: hub.lat, lng: hub.lng, altitude: 1.8 }, stillRef.current ? 0 : 1000);
      const controls = globe.controls();
      if (controls) controls.autoRotate = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTracker, broadcastMode, trackers]);

  // Resume auto-rotate on deselect (skip during broadcast — hook controls camera)
  useEffect(() => {
    if (!activeTracker && globeRef.current && !broadcastMode) {
      const controls = globeRef.current.controls();
      if (controls) controls.autoRotate = !stillRef.current;
    }
  }, [activeTracker, broadcastMode]);

  // Pause button / OS setting flipped after the globe exists. Pausing stops
  // everything at once; playing restores rings and arcs, and the rotation
  // only where the globe would rotate anyway (nothing selected, broadcast
  // off — in broadcast the hook turns it back on at its next dwell).
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.ringsData(still ? [] : ringsRef.current).arcDashAnimateTime(still ? 0 : 2000);
    const controls = globe.controls();
    if (!controls) return;
    if (still) controls.autoRotate = false;
    else if (!activeRef.current && !broadcastMode) controls.autoRotate = true;
    // Only a change of `still` acts; the globe's own init reads stillRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);

  // Toggle city lights texture
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.globeImageUrl(cityLights ? EARTH_LIGHTS_URL : EARTH_DARK_URL);
  }, [cityLights]);

  // Manage polygon layer when countriesGeoJSON changes (Task 6)
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;

    if (countriesGeoJSON && countriesGeoJSON.features) {
      globe
        .polygonsData(countriesGeoJSON.features)
        .polygonGeoJsonGeometry((d: any) => d.geometry)
        .polygonCapColor(getPolygonCapColor)
        .polygonSideColor(() => 'rgba(0,0,0,0)')
        .polygonStrokeColor(getPolygonStrokeColor)
        .polygonAltitude(0.001)
        .onPolygonClick((polygon: any) => {
          if (pointClickedRef.current) return; // point click takes priority (Task 10)
          const iso = polygon?.properties?.ISO_A2;
          if (iso) onPolygonClickRef.current?.(iso);
        })
        .onPolygonHover((polygon: any) => {
          const iso = polygon?.properties?.ISO_A2 ?? null;
          onPolygonHoverRef.current?.(iso);
          if (containerRef.current) {
            containerRef.current.style.cursor = polygon ? 'pointer' : 'grab';
          }
        });
    } else {
      // Clear polygon layer when not in geographic mode
      globe.polygonsData([]);
    }
  }, [countriesGeoJSON]);

  // Refresh polygon colors when hover/active state changes (Task 9)
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !countriesGeoJSON) return;

    globe
      .polygonCapColor(getPolygonCapColor)
      .polygonStrokeColor(getPolygonStrokeColor);
  }, [hoveredCountry, activeCountry, countryDensity]);

  return (
    <div style={styles.container}>
      {loading && (
        <div style={styles.loadingOverlay}>
          <div style={styles.loadingGlobe}>
            <div style={styles.loadingRing} />
          </div>
          <div style={styles.loadingText}>{t('cc.initGlobe', locale)}</div>
        </div>
      )}
      <div ref={containerRef} style={styles.globeWrap} data-testid="globe-canvas-wrap" />
      {!broadcastMode && (
        <div style={styles.statusBar}>
          <span>{t('cc.globeHint', locale)}</span>
        </div>
      )}
      <button
        className="globe-lights-toggle"
        onClick={() => setCityLights(prev => !prev)}
        title={`City lights: ${cityLights ? 'ON' : 'OFF'} (L)`}
        style={{
          ...styles.lightsToggle,
          opacity: cityLights ? 0.9 : 0.4,
        }}
        aria-label={`Toggle city lights (currently ${cityLights ? 'on' : 'off'})`}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 18h6"/><path d="M10 22h4"/>
          <path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>
        </svg>
      </button>
      {onToggleRadioLayer && (
        <button
          className="globe-radio-toggle"
          data-testid="radio-layer-toggle"
          onClick={onToggleRadioLayer}
          title={`${t('layers.radioStations', locale)}: ${radioLayerOn ? 'ON' : 'OFF'} (R)`}
          style={{
            ...styles.lightsToggle,
            top: 44,
            opacity: radioLayerOn ? 0.9 : 0.4,
            color: radioLayerOn ? '#ff66cc' : styles.lightsToggle.color,
          }}
          aria-pressed={radioLayerOn}
          aria-label={t('layers.radioStations', locale)}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="2"/>
            <path d="M16.24 7.76a6 6 0 0 1 0 8.49"/><path d="M7.76 16.24a6 6 0 0 1 0-8.49"/>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M4.93 19.07a10 10 0 0 1 0-14.14"/>
          </svg>
        </button>
      )}
      {onToggleRadioLayer && radioLayerOn && (
        <div className={`cc-radio-layer-status cc-radio-layer-${radioLayerStatus}`} data-testid="radio-layer-status" role="status">
          {radioLayerStatus === 'error' ? (
            <>
              {t('radio.layerError', locale)}
              {onRetryRadioLayer && (
                <button type="button" onClick={onRetryRadioLayer}>{t('radio.layerRetry', locale)}</button>
              )}
            </>
          ) : radioLayerStatus === 'ready'
            ? t('radio.layerAttribution', locale)
            : t('radio.layerLoading', locale)}
        </div>
      )}
    </div>
  );
});

export default GlobePanel;

const styles = {
  container: {
    position: 'relative' as const,
    width: '100%',
    height: '100%',
    background: '#000',
    overflow: 'hidden',
  },
  loadingOverlay: {
    position: 'absolute' as const,
    inset: 0,
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    background: '#000',
  },
  loadingGlobe: {
    width: 120,
    height: 120,
    borderRadius: '50%',
    background: 'radial-gradient(circle at 35% 30%, #1e3a5f 0%, #0e1f35 50%, #060a10 100%)',
    boxShadow: '0 0 40px rgba(52,152,219,0.15)',
    position: 'relative' as const,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingRing: {
    position: 'absolute' as const,
    inset: -8,
    borderRadius: '50%',
    border: '2px solid transparent',
    borderTopColor: 'rgba(52,152,219,0.5)',
    animation: 'spin 1.5s linear infinite',
  },
  loadingText: {
    marginTop: 20,
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.6rem',
    color: 'var(--text-muted)',
    letterSpacing: '0.15em',
  },
  globeWrap: {
    width: '100%',
    height: '100%',
  },
  statusBar: {
    position: 'absolute' as const,
    bottom: 0,
    left: 0,
    right: 0,
    padding: '5px 12px',
    background: 'rgba(13,17,23,0.7)',
    borderTop: '1px solid var(--border)',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.56rem',
    color: 'var(--text-secondary)',
    opacity: 0.85,
    backdropFilter: 'blur(4px)',
    pointerEvents: 'none' as const,
  },
  lightsToggle: {
    position: 'absolute' as const,
    top: 10,
    right: 10,
    zIndex: 15,
    background: 'rgba(13,17,23,0.7)',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: 6,
    color: '#e6edf3',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    padding: 0,
    transition: 'opacity 0.2s',
    backdropFilter: 'blur(4px)',
  },
};
