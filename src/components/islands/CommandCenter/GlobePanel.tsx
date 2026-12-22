import { useEffect, useRef, useState, useMemo, forwardRef, useImperativeHandle, useId } from 'react';
import { useMotionPreference } from '../shared/useMotionPreference';
import { t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import type { AlertSeverity } from '../../../lib/alert-severity';
import { scrollsItself } from '../../../lib/scroll-within';
import {
  altitudeBucket,
  clusterByDistance,
  clusterRadiusKm,
  viewHeightBucket,
  placeCounters,
  centralAngleDeg,
  COUNTER_LIMB_DEG,
  REFERENCE_VIEW_PX,
  mergePendingPins,
  PENDING_SEVERITY_COLORS,
} from '../../../lib/home-globe';
import type { RadioStationProperties } from '../../../lib/radio-station';
import { RADIO_STATION_SVG } from '../../../lib/radio-icons';
import type { GlobeRadioStation } from '../../../lib/radio-global';

export type { GlobeRadioStation };
export type RadioLayerStatus = 'idle' | 'loading' | 'ready' | 'error';

interface GlobePoint {
  type: 'hub' | 'event';
  /** Hub: the marker's lead tracker (its seed). Event: the tracker it belongs to. */
  slug: string;
  /** Hub only: every tracker this marker stands for, the lead first (plan F3). */
  members?: string[];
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
  /** From the alerts file; colours the pin (plan F3). */
  severity?: AlertSeverity;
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

/** A tracker on the globe: its centre, and how much it should lead a shared marker. */
interface HubInput {
  slug: string;
  lat: number;
  lon: number;
  color: string;
  name: string;
  priority: number;
  breaking: boolean;
  lastUpdated: string;
}

function hubInputs(trackers: TrackerCardData[]): HubInput[] {
  const out: HubInput[] = [];
  for (const t of trackers) {
    if (!t.mapCenter) continue;
    out.push({
      slug: t.slug,
      lat: t.mapCenter.lat,
      lon: t.mapCenter.lon,
      color: t.color || '#3498db',
      name: t.shortName,
      // A breaking tracker leads its marker, then the most active one.
      priority: (t.isBreaking ? 1000 : 0) + (t.activity?.score ?? 0),
      breaking: Boolean(t.isBreaking),
      lastUpdated: t.lastUpdated,
    });
  }
  return out;
}

/**
 * One marker per group of trackers whose centres are close at this zoom,
 * at the true position of its lead tracker (plan F3). The old code nudged
 * overlapping hubs 1.5° apart, which moved them off their places.
 */
function buildHubPoints(inputs: HubInput[], radiusKm: number): GlobePoint[] {
  return clusterByDistance(inputs, radiusKm, h => h.slug, h => h.priority).map(c => ({
    type: 'hub' as const,
    slug: c.members[0].slug,
    members: c.members.map(m => m.slug),
    lat: c.lat,
    lng: c.lon,
    color: c.members[0].color,
    name: c.members[0].name,
  }));
}

/**
 * Rings mark breaking news only (plan F3: they used to pulse on every
 * tracker updated in 48 h, about a hundred at once). One ring per marker,
 * and a breaking flag older than 48 h does not count.
 */
function buildRings(hubs: GlobePoint[], inputs: Map<string, HubInput>): GlobeRing[] {
  const rings: GlobeRing[] = [];
  for (const hub of hubs) {
    for (const slug of hub.members ?? [hub.slug]) {
      const h = inputs.get(slug);
      if (!h?.breaking) continue;
      const freshness = computeFreshnessClass(h.lastUpdated);
      if (freshness === 'stale') continue;
      rings.push({ slug, lat: hub.lat, lng: hub.lng, color: h.color, freshness });
      break;
    }
  }
  return rings;
}

function buildArcs(trackers: TrackerCardData[], hubOf: Map<string, GlobePoint>): GlobeArc[] {
  const arcs: GlobeArc[] = [];
  const seriesMap = new Map<string, TrackerCardData[]>();

  for (const t of trackers) {
    if (!t.seriesId || !hubOf.has(t.slug)) continue;
    if (!seriesMap.has(t.seriesId)) seriesMap.set(t.seriesId, []);
    seriesMap.get(t.seriesId)!.push(t);
  }

  for (const [seriesId, members] of seriesMap) {
    if (members.length < 2) continue;
    members.sort((a, b) => (a.seriesOrder ?? 0) - (b.seriesOrder ?? 0));
    for (let i = 0; i < members.length - 1; i++) {
      const a = hubOf.get(members[i].slug)!;
      const b = hubOf.get(members[i + 1].slug)!;
      // Both ends on one marker: nothing to connect.
      if (a === b) continue;
      if (Math.abs(a.lat - b.lat) < 1 && Math.abs(a.lng - b.lng) < 1) continue;
      arcs.push({
        startLat: a.lat,
        startLng: a.lng,
        endLat: b.lat,
        endLng: b.lng,
        color: members[i].color || '#3498db',
        seriesId,
      });
    }
  }
  return arcs;
}

type EventPointData = Record<string, Array<{ lat: number; lon: number; color: string }>>;

/** The selected tracker's recent places (plan F3: never every tracker's at once). */
function eventPointsFor(slug: string | null, eventData: EventPointData | null, name: string): GlobePoint[] {
  if (!slug || !eventData?.[slug]) return [];
  return eventData[slug].map(ep => ({
    type: 'event' as const,
    slug,
    lat: ep.lat,
    lng: ep.lon,
    color: ep.color,
    name,
  }));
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

/** Where the camera starts, in globe radii above the surface. */
const INITIAL_ALTITUDE = 2.2;
/** At most this many names in a grouped marker's tooltip; the rest are counted. */
const CLUSTER_TOOLTIP_NAMES = 6;

/**
 * globe.gl turns a press-and-release anywhere in its container into a click
 * on whatever the pointer is over, a frame later — so a click on a DOM pin
 * also landed on the globe behind it and cleared the selection the pin had
 * just made. It only counts presses that reach the container: stop them at
 * the pin.
 */
function shieldFromGlobe(el: HTMLElement): void {
  el.addEventListener('pointerdown', ev => ev.stopPropagation());
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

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
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const clusterIdBase = useId();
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

  // Clusters follow the camera: the radius is about what a marker covers on
  // screen, so a group splits as the visitor zooms in. Bucketed so a drag
  // that barely changes the altitude does not rebuild anything.
  const [altBucket, setAltBucket] = useState(() => altitudeBucket(INITIAL_ALTITUDE));
  // The globe's height on screen: a phone's small globe groups more, so its
  // counters keep the same pixels apart as on a desktop.
  const [viewPx, setViewPx] = useState(REFERENCE_VIEW_PX);
  const inputs = useMemo(() => hubInputs(trackers), [trackers]);
  const inputBySlug = useMemo(() => new Map(inputs.map(h => [h.slug, h])), [inputs]);
  const hubPoints = useMemo(() => buildHubPoints(inputs, clusterRadiusKm(altBucket, viewPx)), [inputs, altBucket, viewPx]);
  /** Tracker slug → the marker that stands for it. */
  const hubOf = useMemo(() => {
    const m = new Map<string, GlobePoint>();
    for (const hub of hubPoints) for (const slug of hub.members ?? [hub.slug]) m.set(slug, hub);
    return m;
  }, [hubPoints]);
  const hubOfRef = useRef(hubOf);
  hubOfRef.current = hubOf;
  const inputBySlugRef = useRef(inputBySlug);
  inputBySlugRef.current = inputBySlug;

  const [eventData, setEventData] = useState<EventPointData | null>(null);
  const points = useMemo(
    () => [...eventPointsFor(activeTracker, eventData, inputBySlug.get(activeTracker ?? '')?.name ?? ''), ...hubPoints],
    [activeTracker, eventData, hubPoints, inputBySlug],
  );
  const pointsRef = useRef<GlobePoint[]>(points);
  pointsRef.current = points;

  const rings = useMemo(() => buildRings(hubPoints, inputBySlug), [hubPoints, inputBySlug]);
  const ringsRef = useRef(rings);
  ringsRef.current = rings;

  const arcs = useMemo(() => buildArcs(trackers, hubOf), [trackers, hubOf]);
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

  // Point accessors — handle both hub and event types. A marker that groups
  // several trackers answers for whichever of them is selected or hovered.
  function shownSlug(d: GlobePoint): string {
    const members = d.members ?? [d.slug];
    const active = activeRef.current;
    const hovered = hoveredRef.current;
    if (active && members.includes(active)) return active;
    if (hovered && members.includes(hovered)) return hovered;
    return d.slug;
  }
  const holds = (d: GlobePoint, slug: string | null | undefined) =>
    Boolean(slug) && (d.members ?? [d.slug]).includes(slug as string);

  function getPointColor(d: any): string {
    if (d.type === 'event') return d.color + 'cc';
    const active = activeRef.current;
    const hovered = hoveredRef.current;
    const followed = followedRef.current;
    const color = inputBySlugRef.current.get(shownSlug(d))?.color ?? d.color;
    // Hub markers: followed trackers stay bright even when another is selected
    if (active && !holds(d, active) && !holds(d, hovered)) {
      if ((d.members ?? [d.slug]).some((s: string) => followed.includes(s))) return color + '90';
      return color + '40';
    }
    return color;
  }

  function getPointRadius(d: any): number {
    if (d.type === 'event') return 0.12;
    const followed = followedRef.current;
    if (holds(d, activeRef.current)) return 0.55;
    if (holds(d, hoveredRef.current)) return 0.4;
    if ((d.members ?? [d.slug]).some((s: string) => followed.includes(s))) return 0.35;
    return (d.members?.length ?? 1) > 1 ? 0.32 : 0.28;
  }

  function getPointAltitude(d: any): number {
    if (d.type === 'event') return 0.02;
    const followed = followedRef.current;
    if (holds(d, activeRef.current)) return 0.06;
    if (holds(d, hoveredRef.current)) return 0.03;
    if ((d.members ?? [d.slug]).some((s: string) => followed.includes(s))) return 0.02;
    return 0.012;
  }

  // A marker that stands for several trackers carries a counter; the counter
  // opens their list, and each entry selects its tracker (plan F3). Plain
  // DOM, built once per marker, so it follows the globe like the other pins.
  function buildClusterBadge(d: { id: string; lat: number; lon: number; members: { slug: string; name: string; color: string }[] }): HTMLElement {
    const loc = localeRef.current;
    const wrap = document.createElement('div');
    // Hidden until placeCounters() has seen it.
    wrap.className = 'cc-cluster cc-cluster--crowded';
    wrap.dataset.clusterId = d.id;
    // Read by declutterCounters() to place the counters in screen space.
    wrap.dataset.lat = String(d.lat);
    wrap.dataset.lng = String(d.lon);
    wrap.dataset.weight = String(d.members.length);
    const listId = `${clusterIdBase}-cluster-${d.id}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cc-cluster-count';
    btn.dataset.testid = 'globe-cluster';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', listId);
    btn.setAttribute('aria-label', tf('globe.clusterCount', loc, { n: d.members.length }));
    btn.title = d.members.map(m => m.name).join(' · ');
    const chip = document.createElement('span');
    chip.className = 'cc-cluster-chip';
    chip.setAttribute('aria-hidden', 'true');
    chip.textContent = String(d.members.length);
    btn.appendChild(chip);
    const list = document.createElement('ul');
    list.className = 'cc-cluster-list';
    list.id = listId;
    list.hidden = true;
    list.setAttribute('aria-label', t('globe.clusterList', loc));
    for (const m of d.members) {
      const li = document.createElement('li');
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'cc-cluster-item';
      item.dataset.slug = m.slug;
      const dot = document.createElement('span');
      dot.className = 'cc-cluster-dot';
      dot.setAttribute('aria-hidden', 'true');
      dot.style.background = m.color;
      item.append(dot, document.createTextNode(m.name));
      item.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setClusterListOpen(wrap, false);
        onSelectRef.current(m.slug);
      });
      li.appendChild(item);
      list.appendChild(li);
    }
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setClusterListOpen(wrap, list.hidden);
    });
    wrap.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || list.hidden) return;
      ev.stopPropagation();
      setClusterListOpen(wrap, false);
      btn.focus();
    });
    wrap.append(btn, list);
    shieldFromGlobe(btn);
    shieldFromGlobe(list);
    return wrap;
  }

  function setClusterListOpen(wrap: HTMLElement, open: boolean) {
    const list = wrap.querySelector<HTMLElement>('.cc-cluster-list');
    const btn = wrap.querySelector<HTMLElement>('.cc-cluster-count');
    if (!list || !btn) return;
    if (open) closeClusterLists(wrap);
    list.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    wrap.classList.toggle('cc-cluster--open', open);
    countersDirtyRef.current = true;
    if (!open) return;
    for (const item of list.querySelectorAll<HTMLElement>('.cc-cluster-item')) {
      if (item.dataset.slug === activeRef.current) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  }

  function closeClusterLists(except?: HTMLElement) {
    containerRef.current?.querySelectorAll<HTMLElement>('.cc-cluster--open').forEach(w => {
      if (w !== except) setClusterListOpen(w, false);
    });
  }

  function openClusterList(id: string) {
    const wrap = containerRef.current?.querySelector<HTMLElement>(`.cc-cluster[data-cluster-id="${CSS.escape(id)}"]`);
    if (wrap) setClusterListOpen(wrap, true);
  }

  // Counters that would touch one another are hidden, biggest group first
  // (placeCounters). The cluster radius keeps markers apart at the view
  // centre only: towards the limb the sphere squeezes them together.
  //
  // They are placed while the globe draws the frame they belong to
  // (scene.onAfterRender, below), never in the next one: a slow phone moves
  // the globe a long way between two frames, and counters placed for another
  // camera sat on top of each other during the whole flight.
  const countersDirtyRef = useRef(true);
  function declutterCounters() {
    const globe = globeRef.current;
    const root = containerRef.current;
    if (!globe || !root || typeof globe.getScreenCoords !== 'function') return;
    countersDirtyRef.current = false;
    const pov = globe.pointOfView() as { lat: number; lng: number };
    const centre = { lat: pov.lat, lon: pov.lng };
    const wraps = Array.from(root.querySelectorAll<HTMLElement>('.cc-cluster[data-cluster-id]'));
    const cands = wraps.map(el => {
      const lat = Number(el.dataset.lat);
      const lon = Number(el.dataset.lng);
      const { x, y } = globe.getScreenCoords(lat, lon, 0.012) as { x: number; y: number };
      return {
        id: el.dataset.clusterId ?? '',
        x, y,
        weight: Number(el.dataset.weight) || 0,
        facing: centralAngleDeg(centre, { lat, lon }) < COUNTER_LIMB_DEG,
        open: el.classList.contains('cc-cluster--open'),
      };
    });
    const shown = placeCounters(cands);
    wraps.forEach((el, i) => el.classList.toggle('cc-cluster--crowded', !shown.has(cands[i].id)));
  }

  // globe.gl puts a new badge in the page whenever it next draws, and the
  // camera may never move again: place the counters when they come and go.
  useEffect(() => {
    if (!containerRef.current) return;
    const seen = new MutationObserver((changes) => {
      if (changes.some((c) => [...c.addedNodes, ...c.removedNodes].some((n) => n instanceof HTMLElement && n.classList.contains('cc-cluster')))) countersDirtyRef.current = true;
    });
    seen.observe(containerRef.current, { childList: true, subtree: true });
    return () => seen.disconnect();
  }, []);

  // Initialize globe
  useEffect(() => {
    if (!containerRef.current) return;
    let destroyed = false;
    let seenObserver: IntersectionObserver | undefined;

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
      //
      // `animateIn` is the library's own entrance: a whole turn in 1.2 s when
      // the texture arrives. It ignored the reader's motion preference, and
      // everything placed on the screen meanwhile (the counters) was placed
      // for a globe that had already stopped.
      const globe = new Globe(containerRef.current, { animateIn: false })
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
          const members: string[] = d.members ?? [d.slug];
          const names = members
            .slice(0, CLUSTER_TOOLTIP_NAMES)
            .map(slug => inputBySlugRef.current.get(slug)?.name ?? slug);
          const more = members.length - names.length;
          const lines = names.map(n => `<div style="font-weight: 600;">${escapeHtml(n)}</div>`).join('')
            + (more > 0 ? `<div style="color: #8b949e;">${escapeHtml(tf('globe.clusterMore', localeRef.current, { n: more }))}</div>` : '');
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
            ">${lines}</div>
          `;
        })
        .onPointClick((point: any) => {
          pointClickedRef.current = true;
          setTimeout(() => { pointClickedRef.current = false; }, 50);
          // An event dot belongs to the selected tracker: clicking it keeps
          // the selection (it used to toggle it off).
          if (point.type === 'event') return;
          const members: string[] = point.members ?? [point.slug];
          if (members.length > 1) {
            // Several trackers here: open the list on the marker's counter.
            openClusterList(point.slug);
            return;
          }
          onSelectRef.current(activeRef.current === point.slug ? null : point.slug);
        })
        .onPointHover((point: any) => {
          if (point?.type === 'hub') {
            onHoverRef.current(point.slug);
            if (containerRef.current) containerRef.current.style.cursor = 'pointer';
          } else if (point?.type === 'event') {
            if (containerRef.current) containerRef.current.style.cursor = 'default';
          } else {
            onHoverRef.current(null);
            if (containerRef.current) containerRef.current.style.cursor = 'grab';
          }
        })
        .onZoom((pov: { altitude: number }) => {
          // Same bucket → React bails out, nothing is rebuilt.
          setAltBucket(altitudeBucket(pov.altitude));
          countersDirtyRef.current = true;
        })
        .onGlobeClick(() => {
          closeClusterLists();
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
          if (active && hubOfRef.current.get(d.slug) !== hubOfRef.current.get(active)) return `${d.color}15`;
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
      globe.pointOfView({ lat: 20, lng: 30, altitude: INITIAL_ALTITUDE });

      // Auto-rotate
      const controls = globe.controls();
      if (controls) {
        controls.autoRotate = !stillRef.current;
        controls.autoRotateSpeed = 0.3;
        // Paused, the globe stops at once: the damping would carry the last
        // turn on for dozens of frames, more than a minute on a slow machine.
        controls.enableDamping = !stillRef.current;
        controls.dampingFactor = 0.1;
        controls.minDistance = 120;
        controls.maxDistance = 500;
        // OrbitControls fires 'start' only for the visitor's own drag, pinch
        // or wheel — never for auto-rotation or pointOfView() flights.
        controls.addEventListener?.('start', () => onUserInteractRef.current?.());
        // The globe is part of a page that scrolls (plan 1.5): the wheel
        // moves the page until the reader presses the globe, or holds Ctrl/⌘
        // (a trackpad's pinch), and one finger moving up or down scrolls;
        // sideways it turns the globe, and two fingers zoom.
        controls.enableZoom = false;
        const el = containerRef.current;
        const canvas = globe.renderer?.()?.domElement as HTMLElement | undefined;
        if (canvas) canvas.style.touchAction = 'pan-y';
        // The whole region, not only the canvas: the headline card lies over
        // the middle of the globe, and a reader who picked its topic is using
        // the map.
        const region = (el?.closest('[role="region"]') as HTMLElement | null) ?? el;
        region?.addEventListener('pointerdown', () => { controls.enableZoom = true; }, { capture: true });
        region?.addEventListener('pointerleave', (ev) => {
          // Chrome also sends this when the drag's pointer capture ends, with the mouse still on the globe.
          const r = region.getBoundingClientRect();
          const inside = ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top && ev.clientY < r.bottom;
          if (ev.pointerType === 'mouse' && !inside) controls.enableZoom = false;
        });
        region?.addEventListener('wheel', (ev) => {
          if (ev.ctrlKey || ev.metaKey) controls.enableZoom = true;
          // A pin that turned under the mouse, or that card, is not the canvas:
          // pass it on, unless what is under the mouse scrolls by itself.
          const over = ev.target as Element;
          if (!controls.enableZoom || !canvas || over === canvas || over.closest('.broadcast-ticker') || scrollsItself(over, region)) return;
          ev.preventDefault();
          canvas.dispatchEvent(new WheelEvent('wheel', ev));
        }, { capture: true, passive: false });
      }
      // Drawing a globe nobody sees costs battery and makes the page above it stutter.
      if (typeof IntersectionObserver !== 'undefined' && containerRef.current) {
        seenObserver = new IntersectionObserver((entries) => {
          if (entries[entries.length - 1].isIntersecting) globe.resumeAnimation?.();
          else globe.pauseAnimation?.();
        });
        seenObserver.observe(containerRef.current);
      }

      globeRef.current = globe;
      // After the scene and before the badges, which are drawn next from the same camera.
      globe.scene().onAfterRender = () => { if (countersDirtyRef.current) declutterCounters(); };
      // e2e hook, dev server only: `import.meta.env.DEV` is false in `astro
      // build`, so this is compiled out of the published site. It lets
      // e2e/dossier.spec.ts aim the camera at an empty spot before its
      // right-click, instead of hitting whatever live pin sits at the centre.
      if (import.meta.env.DEV) (window as unknown as { __watchboardGlobe?: unknown }).__watchboardGlobe = globe;
      setLoading(false);

      // Lazy-load event points from static endpoint; only the selected
      // tracker's are drawn (plan F3).
      fetch(`${basePath}api/event-points.json`)
        .then(r => r.ok ? r.json() : {})
        .then((data: EventPointData) => { if (!destroyed) setEventData(data); })
        .catch(() => { /* keep hub-only points */ });

      // Responsive sizing
      const handleResize = () => {
        if (containerRef.current && globeRef.current) {
          globeRef.current
            .width(containerRef.current.clientWidth)
            .height(containerRef.current.clientHeight);
          countersDirtyRef.current = true;
          // Same bucket → React bails out, nothing is rebuilt.
          if (!destroyed) setViewPx(viewHeightBucket(containerRef.current.clientHeight));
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
      seenObserver?.disconnect();
      if (globeRef.current) {
        globeRef.current._destructor();
        globeRef.current = null;
      }
    };
  }, []);

  // Markers, regrouped as the camera moves, plus the selected tracker's places.
  useEffect(() => {
    if (globeRef.current && !loading) globeRef.current.pointsData(points);
  }, [points, loading]);

  // Breaking rings and series arcs follow the markers they sit on.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || loading) return;
    globe.ringsData(stillRef.current ? [] : rings).arcsData(arcs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rings, arcs, loading]);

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
  // On a grouped marker the reticle sits on the marker, named after the
  // tracker it is for.
  const reticles = useMemo(() => {
    const out: { kind: 'reticle'; id: string; lat: number; lon: number; title: string; color: string; variant: 'selected' | 'featured' }[] = [];
    const add = (slug: string | null | undefined, variant: 'selected' | 'featured') => {
      const hub = slug ? hubOf.get(slug) : undefined;
      const tracker = slug ? inputBySlug.get(slug) : undefined;
      if (hub && tracker) out.push({ kind: 'reticle', id: `${variant}-${tracker.slug}`, lat: hub.lat, lon: hub.lng, title: tracker.name, color: tracker.color, variant });
    };
    add(activeTracker, 'selected');
    if (featuredSlug && featuredSlug !== activeTracker) add(featuredSlug, 'featured');
    return out;
  }, [activeTracker, featuredSlug, hubOf, inputBySlug]);
  // Each list is memoised on its own: globe.gl keeps a DOM pin while its
  // datum object is the same, so a new selection rebuilds the reticles only.
  const clusterBadges = useMemo(() => hubPoints
    .filter(h => (h.members?.length ?? 1) > 1)
    .map(h => ({
      kind: 'cluster' as const,
      id: h.slug,
      lat: h.lat,
      lon: h.lng,
      members: h.members!.map(slug => {
        const tr = inputBySlug.get(slug);
        return { slug, name: tr?.name ?? slug, color: tr?.color ?? '#3498db' };
      }),
    })), [hubPoints, inputBySlug]);
  const pendingPins = useMemo(
    () => mergePendingPins(pendingCandidates).map(p => ({ kind: 'pending' as const, ...p })),
    [pendingCandidates],
  );
  const radioPins = useMemo(
    () => radioStations.map((s, i) => ({ kind: 'radio' as const, id: s.stationUuid, lat: s.lat, lon: s.lon, title: s.name, station: s, pulse: i < RADIO_PULSE_TOP_N })),
    [radioStations],
  );
  const htmlPins = useMemo(
    () => [...reticles, ...clusterBadges, ...pendingPins, ...radioPins],
    [reticles, clusterBadges, pendingPins, radioPins],
  );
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
          shieldFromGlobe(el);
          return el;
        }
        if (d.kind === 'cluster') return buildClusterBadge(d);
        // Unverified candidates that share a place are one pin, in the colour
        // of the worst severity among them (plan F3).
        const label = pendingLabelRef.current;
        const items: PendingPin[] = d.items;
        const first = items[0];
        const sev = t(`alerts.sev.${d.severity as AlertSeverity}` as const, localeRef.current);
        const color = PENDING_SEVERITY_COLORS[d.severity as AlertSeverity];
        const el = document.createElement('div');
        el.className = 'cc-pending-pin';
        el.dataset.testid = 'pending-pin';
        el.dataset.alertId = d.id;
        el.dataset.severity = d.severity;
        el.dataset.count = String(items.length);
        el.title = items.length === 1
          ? `${label} · ${sev} · ${first.source}${first.place ? ` · ${first.place}` : ''}\n${first.title}`
          : `${label} ×${items.length} · ${sev}\n${items.slice(0, 5).map(i => `${i.source}${i.place ? ` · ${i.place}` : ''}: ${i.title}`).join('\n')}`;
        el.setAttribute('role', 'img'); // see the radio pin above (A11Y-06)
        el.setAttribute('aria-label', `${label}${items.length > 1 ? ` ×${items.length}` : ''}: ${items.map(i => i.title).join('; ')}`);
        const size = items.length > 1 ? 11 : 9;
        el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;border:2px dotted ${color};background:${color}26;box-shadow:0 0 5px ${color}80;pointer-events:auto;cursor:help;transform:translate(-50%,-50%);box-sizing:content-box;`;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const tracker = items.find(i => i.tracker)?.tracker;
          if (tracker) onSelectRef.current(tracker);
        });
        shieldFromGlobe(el);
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
        if (activeTracker && hubOf.get(d.slug) !== hubOf.get(activeTracker)) return `${d.color}15`;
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
  }, [activeTracker, hoveredTracker, followedSlugs, featuredSlug, hubOf]);

  // Fly-to on selection — skipped in broadcast mode because the broadcast
  // hook already flew the camera (with its own distance-aware altitude),
  // and a second pointOfView() call here would re-trigger the fly animation
  // after the first one lands, causing a visible double-spin.
  // Depends on `trackers` so a tracker data refresh moves the camera if the
  // user is still on that tracker, and not on the clusters, which change
  // with the zoom. It flies to the tracker's own centre, where its places
  // are, not to the marker of the group it may share.
  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !activeTracker || broadcastMode) return;

    const tracker = inputBySlug.get(activeTracker);
    if (tracker) {
      globe.pointOfView({ lat: tracker.lat, lng: tracker.lon, altitude: 1.8 }, stillRef.current ? 0 : 1000);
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
    controls.enableDamping = !still;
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
