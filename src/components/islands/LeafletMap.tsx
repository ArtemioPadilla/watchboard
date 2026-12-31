import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MAP_MARKER_SELECTOR, applyRovingTabindex, isActivationKey, rovingTarget } from '../../lib/map-keyboard';
import type React from 'react';
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip, ZoomControl, Circle, Marker, Polygon, Pane, useMap } from 'react-leaflet';
import type { LatLngExpression } from 'leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { MapPoint, MapLine } from '../../lib/schemas';
import type { MapCategory } from '../../lib/map-utils';
import { lineColor, WEAPON_TYPE_WEIGHTS, weaponLabel, strikeStatusLabel, computeArcPositions } from './map-helpers';
import type { OverlayData } from './useMapOverlays';
import type { FlightData } from './useMapFlights';

/** Visible extent reported alongside the centre (feeds the flights bbox). */
export interface ViewBounds { latMin: number; latMax: number; lonMin: number; lonMax: number }
import MapArcAnimator from './MapArcAnimator';
import { buildCategoryIndex, lineDashFor, tierOutline, type CategoryFamily } from '../../lib/map-style';
import { shapeMarkup } from '../../lib/map-shapes';
import { isApprox } from '../../lib/event-places-view';
import { profileFeatures, type ProfileFeatures } from '../../lib/map-profile';
import MapFactCards from './MapFactCards';
import type { FlatEvent } from '../../lib/timeline-utils';
import { t, tf } from '../../i18n/translations';
import type { Locale } from '../../i18n/translations';
import {
  boundsOf, clipLabel, clusterByPixels, clusterMarkerSize, CLUSTER_RADIUS_PX, countSpot, IN_WINDOW_PRIORITY, estimateLabelWidth, labelPriority, markerBox, placeLabels, SELECTED_LABEL_MAX_CHARS, shortLabel, worldPx,
  type LabelCandidate, type Obstacle, type PixelCluster,
} from '../../lib/map-declutter';
import { useLocale } from '../../i18n/useLocale';
import { isMotionStill } from '../../lib/motion';
import { nameLang } from '../../lib/text-lang';
import { lineTimeFactor, newestInWindow, pointTimeFactor, type TimeWindow } from '../../lib/time-window';
import { FRONT_ZONE_COLOR, LAYER_COLORS, MAP_BACKGROUND, MARK_DARK, MARK_LIGHT } from '../../lib/layer-colors';

// ────────────────────────────────────────────
//  Types
// ────────────────────────────────────────────

interface Props {
  points: MapPoint[];
  lines: MapLine[];
  categories?: MapCategory[];
  onSelectPoint: (pt: MapPoint) => void;
  onSelectLine?: (line: MapLine) => void;
  overlays?: OverlayData;
  flights?: FlightData[];
  terminatorPolygon?: [number, number][] | null;
  currentDate?: string;
  /** The timeline's window (plan F4): what came before it is drawn faint. */
  timeWindow?: TimeWindow;
  /** Items inside the window recede with age (a live tracker, or a replay; plan F4b). */
  aging?: boolean;
  isPlaying?: boolean;
  events?: FlatEvent[];
  showFactCards?: boolean;
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  /** Camera from a shared URL; wins over mapBounds when present. */
  initialView?: { lat: number; lon: number; zoom: number };
  /** Called after every moveend with the new centre and zoom. */
  onViewChange?: (lat: number, lon: number, zoom: number, bounds?: ViewBounds) => void;
  /** Right-click / long-press on the map background (E4 dossier). */
  onGroundClick?: (lat: number, lon: number) => void;
  /** Extra react-leaflet children (E5 GeoLayersLeaflet). */
  geoLayers?: React.ReactNode;
  /** A click on the map itself, not on a marker or a line (clears the selection). */
  onBackgroundClick?: () => void;
  /** The selection (audit F1): ringed and named, everything else dimmed. */
  selectedPointIds?: ReadonlySet<string>;
  selectedLineId?: string;
  /** Name shown on the ring of a pile ("4 items here"). */
  selectionLabel?: string;
  /** Moves the camera there; a new `key` moves it again. */
  focus?: { lat: number; lon: number; key: number } | null;
  /** Map profile (map-profile.ts): arcs, dashes, pulses, base glyphs, projectiles. Neutral when absent. */
  features?: ProfileFeatures;
  /** A click on a grouped marker (plan F3): its points, newest first; those of the window are the ones its number counts. */
  onSelectStack?: (ids: string[]) => void;
  /**
   * The earlier half of a date comparison (MapCompare.tsx): no controls and
   * no camera input of its own (its owner moves it with the main map, at any
   * zoom the main map passes through); its markers still answer clicks.
   */
  passive?: boolean;
  /**
   * A picture of one chapter (TopicChapters): what came before its window never
   * joins a group of the window, so a count says how many places the chapter
   * has, and its lines are only drawn (no hover card).
   */
  story?: boolean;
  /** The Leaflet map, once it exists. */
  onMap?: (map: L.Map) => void;
  /** On a touch screen one finger scrolls the page past the map and two move it. */
  pageScroll?: boolean;
  /** What the map is and how many places it has in these dates, for who reaches it with a key. */
  name?: string;
}

const quiet = new WeakSet<L.Map>();
/** A move of ours, not of the reader: full screen and back still frames the places again (SizeWatcher). */
export function moveQuietly(map: L.Map, act: () => void): void {
  quiet.add(map);
  try { act(); } finally { quiet.delete(map); }
}

/** Opacity factor of what is not selected while something is. */
const DIMMED = 0.3;
/** The same for a group: its number can still be read. */
const DIMMED_GROUP = 0.6;

/** Points closer than this on screen are one marker with a count (plan F3). */
/** Height of a one-line tooltip label, padding included. */
const LABEL_HEIGHT_PX = 18;

/**
 * Names of countries and cities over the dark base, under every marker and
 * line (plan F3: the base had none, so a point said "Bandar Abbas" over an
 * unnamed coast). Same Esri service and host as the base tiles.
 */
const PLACE_NAMES_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

/** Diameter of a numbered cluster marker. */
const clusterSize = clusterMarkerSize;

const clusterIcons = new Map<string, L.DivIcon>();
/** One icon object per look: a new one would make Leaflet rebuild the element, and drop its name. */
function clusterIcon(count: number, color: string, past: boolean): L.DivIcon {
  const key = `${count}|${color}|${past}`;
  let icon = clusterIcons.get(key);
  if (!icon) {
    const size = clusterSize(count);
    icon = L.divIcon({
      className: 'map-cluster-icon',
      html: `<span class="map-cluster${past ? ' is-past' : ''}" style="--cluster-color:${color};width:${size}px;height:${size}px">${count}</span>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
    clusterIcons.set(key, icon);
  }
  return icon;
}

const byNewest = (a: MapPoint, b: MapPoint) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.label.localeCompare(b.label));

// ────────────────────────────────────────────
//  Marker helpers
// ────────────────────────────────────────────

/** Determine marker radius based on category and tier */
function markerRadius(cat: string, tier: number): number {
  if (cat === 'front') return 8;
  if (cat === 'asset') return 6;
  if (tier === 1) return 6;
  return 5;
}

/** Determine if point should show permanent label — driven by data fields */
function showPermanentLabel(pt: MapPoint): boolean {
  return pt.base === true || pt.showLabel === true;
}

// ────────────────────────────────────────────
//  Line rendering helpers (OSINT-aware)
// ────────────────────────────────────────────

/** Line weight: the weapon's when the data names one, else by category family. */
function resolveLineWeight(line: MapLine, family: CategoryFamily): number {
  if (line.weaponType) {
    return WEAPON_TYPE_WEIGHTS[line.weaponType] || 1.5;
  }
  return family === 'kinetic' ? 1.8 : 1.2;
}

/** Determine line opacity -- low confidence reduces opacity */
function resolveLineOpacity(line: MapLine): number {
  if (line.confidence === 'low') return 0.3;
  return 0.5;
}

/**
 * A line's path in [lat, lon]: the conflict profile bends it into an arc
 * (vectors), every other profile draws the straight segment between its
 * two places (audit F2: "a science tracker looks like a map of places").
 */
function linePath(line: MapLine, curved: boolean): [number, number][] {
  const from: [number, number] = [line.from[1], line.from[0]];
  const to: [number, number] = [line.to[1], line.to[0]];
  return curved ? computeArcPositions(from, to) : [from, to];
}

/** Build a rich tooltip string for a line with OSINT data */
function buildLineTooltip(line: MapLine, locale: Locale = 'en'): string {
  const parts: string[] = [line.label];

  if (line.weaponType) {
    parts.push(weaponLabel(line.weaponType, locale));
  }

  if (line.platform) {
    parts.push(`${t('map.platform', locale)}: ${line.platform}`);
  }

  if (line.launched != null || line.intercepted != null) {
    const launched = line.launched != null ? `${line.launched} ${t('map.launched', locale)}` : '';
    const intercepted = line.intercepted != null ? `${line.intercepted} ${t('map.intercepted', locale)}` : '';
    const counts = [launched, intercepted].filter(Boolean).join(', ');
    if (counts) parts.push(counts);
  }

  if (line.status) {
    parts.push(`${t('map.status', locale)}: ${strikeStatusLabel(line.status, locale)}`);
  }

  if (line.damage) {
    parts.push(`${t('map.damage', locale)}: ${line.damage}`);
  }

  if (line.casualties) {
    parts.push(`${t('map.casualties', locale)}: ${line.casualties}`);
  }

  if (line.time) {
    parts.push(`${t('map.time', locale)}: ${line.time}`);
  }

  return parts.join(' | ');
}

const shapeIcons = new Map<string, L.DivIcon>();
/**
 * A place's mark: the silhouette of its category's family (map-shapes.ts, the
 * globe's own) in the category's colour, outlined by source tier; hollow when
 * the place was read from a headline. A drawing, never part of the name
 * (A11Y-06). One icon object per look, as with clusterIcon.
 */
function shapeIcon(family: CategoryFamily, color: string, tier: number, radius: number, approx: boolean, base: boolean): L.DivIcon {
  const key = `${family}|${color}|${tier}|${radius}|${approx}|${base}`;
  let icon = shapeIcons.get(key);
  if (!icon) {
    const size = Math.round(radius * 2.9);
    const box = 32 / size;
    const outline = tierOutline(tier);
    const markup = shapeMarkup(family, {
      fill: color,
      fillOpacity: approx ? 0.15 : 0.9 * outline.fill,
      stroke: approx ? color : outline.ring ?? color,
      strokeWidth: (approx ? 2 : outline.weight) * box,
      dashArray: outline.dashArray?.split(',').map(n => Number(n) * box).join(','),
      dot: approx ? color : MARK_LIGHT,
    });
    icon = L.divIcon({
      className: base ? 'map-mark base-marker' : 'map-mark',
      html: `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true" data-shape="${family}"${approx ? ' data-approx' : ''}>${markup}</svg>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
    shapeIcons.set(key, icon);
  }
  return icon;
}

// ────────────────────────────────────────────
//  Earthquake rendering helpers
// ────────────────────────────────────────────

/** Compute earthquake marker radius from magnitude */
function quakeRadius(mag: number): number {
  return Math.max(4, mag * 3);
}

/** Compute earthquake color from depth using HSL (shallow = red, deep = blue) */
function quakeColor(depth: number): string {
  // depth 0 -> hue 0 (red), depth 100+ -> hue 240 (blue)
  const hue = Math.min(240, Math.round((depth / 100) * 240));
  return `hsl(${hue}, 90%, 55%)`;
}

// ────────────────────────────────────────────
//  Scroll-zoom guard
// ────────────────────────────────────────────

/**
 * While `on` (a page scrolls behind the map), the wheel zooms only once the
 * reader has clicked or focused the map, until the pointer or focus leaves:
 * the page scrolls past it. In full screen there is no page, so it zooms.
 */
function ScrollZoomGuard({ on }: { on: boolean }) {
  const map = useMap();

  useEffect(() => {
    if (!on) {
      map.scrollWheelZoom.enable();
      return;
    }
    const container = map.getContainer();
    const enable = () => map.scrollWheelZoom.enable();
    const disable = () => map.scrollWheelZoom.disable();

    disable();
    container.addEventListener('click', enable);
    container.addEventListener('focusin', enable);
    container.addEventListener('mouseleave', disable);
    container.addEventListener('focusout', disable);

    return () => {
      container.removeEventListener('click', enable);
      container.removeEventListener('focusin', enable);
      container.removeEventListener('mouseleave', disable);
      container.removeEventListener('focusout', disable);
    };
  }, [map, on]);

  return null;
}

/**
 * A map as wide as the phone caught every finger that meant to scroll the
 * page. While `on`, one finger scrolls (Leaflet's own two-finger gesture still
 * pans and zooms) and a line over the map says so. Mouse and pen drag as ever.
 */
function TouchPanGuard({ on }: { on: boolean }) {
  const map = useMap();
  const locale = useLocale();
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!on || typeof matchMedia === 'undefined' || !matchMedia('(pointer: coarse)').matches) return;
    map.dragging.disable();
    const el = map.getContainer();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMove = (e: TouchEvent) => {
      // A finger on a card or a control over the map is using that, not the map.
      if (e.touches.length !== 1) { setHint(false); return; }
      setHint(true);
      clearTimeout(timer);
      timer = setTimeout(() => setHint(false), 1400);
    };
    el.addEventListener('touchmove', onMove, { passive: true });
    return () => {
      el.removeEventListener('touchmove', onMove);
      clearTimeout(timer);
      setHint(false);
      map.dragging.enable();
    };
  }, [map, on]);
  return hint ? <div className="map-touch-hint" aria-hidden="true">{t('map.twoFingers', locale)}</div> : null;
}

/**
 * Reports centre/zoom to the parent after each move so the URL can be kept
 * in sync (ADR-0001). Emits once on mount so a fresh page has a URL too.
 */
/** Leaflet fires `contextmenu` for right-click and for long-press on touch. */
function GroundClickReporter({ onGroundClick }: { onGroundClick?: (lat: number, lon: number) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!onGroundClick) return;
    const handler = (e: L.LeafletMouseEvent) => {
      e.originalEvent?.preventDefault?.();
      onGroundClick(e.latlng.lat, e.latlng.lng);
    };
    map.on('contextmenu', handler);
    // Keyboard path (A11Y-02): right-click and long-press have no keyboard
    // equivalent, so Shift+Enter on the focused map (Leaflet makes the container
    // focusable; arrows pan, +/- zoom) opens the dossier for the map centre.
    // Enter alone did, and opened it for who only asked where they were.
    // Only when the container itself has focus — Enter on a marker or a
    // popup button keeps its own meaning.
    const container = map.getContainer();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !e.shiftKey || e.target !== container) return;
      e.preventDefault();
      const c = map.getCenter();
      onGroundClick(c.lat, c.lng);
    };
    container.addEventListener('keydown', onKey);
    container.setAttribute('aria-keyshortcuts', 'Shift+Enter');
    return () => {
      map.off('contextmenu', handler);
      container.removeEventListener('keydown', onKey);
      container.removeAttribute('aria-keyshortcuts');
    };
  }, [map, onGroundClick]);
  return null;
}

/** Map clicks that reach the map: markers and lines stop theirs (bubblingMouseEvents false). */
function BackgroundClickReporter({ onBackgroundClick }: { onBackgroundClick?: () => void }) {
  const map = useMap();
  useEffect(() => {
    if (!onBackgroundClick) return;
    const handler = () => onBackgroundClick();
    map.on('click', handler);
    return () => { map.off('click', handler); };
  }, [map, onBackgroundClick]);
  return null;
}

/** "Centre" in the selection card; a jump instead of a flight when motion is still. */
function FocusOn({ focus }: { focus?: { lat: number; lon: number; key: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    const zoom = Math.min(Math.max(map.getZoom(), 6), map.getMaxZoom());
    if (isMotionStill()) map.setView([focus.lat, focus.lon], zoom);
    else map.flyTo([focus.lat, focus.lon], zoom, { duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, focus?.key]);
  return null;
}

/**
 * The markers as one roving-tabindex group (map-keyboard.ts): one Tab stop
 * instead of one per marker, arrows/Home/End move, Enter or Space selects.
 * Markers come and go with the date slider, so the group is re-applied on
 * every change to the panes (one pass per animation frame).
 */
/** `add` handler naming a marker's element for MarkerKeyboardNav (its tooltip text is not in the DOM until opened). */
function nameMarker(label: string | undefined, locale: Locale) {
  return (e: L.LeafletEvent) => {
    const el = (e.target as { getElement?: () => Element | undefined }).getElement?.();
    if (!el || !label) return;
    el.setAttribute('aria-label', label);
    const lang = nameLang(label, locale);
    if (lang) el.setAttribute('lang', lang);
  };
}

function MarkerKeyboardNav() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    let active = 0;
    let frame = 0;
    // Only named markers are in the group (named by `nameMarker` when added);
    // an unnamed interactive shape (an overlay polygon) leaves the Tab order.
    const all = () => Array.from(container.querySelectorAll<HTMLElement | SVGElement>(MAP_MARKER_SELECTOR));
    const markers = () => all().filter((el) => el.hasAttribute('aria-label'));
    const apply = () => {
      frame = 0;
      for (const el of all()) {
        if (!el.hasAttribute('aria-label')) {
          if (el.getAttribute('tabindex') !== '-1') el.setAttribute('tabindex', '-1');
        } else if (el.getAttribute('role') !== 'button') {
          el.setAttribute('role', 'button');
        }
      }
      active = applyRovingTabindex(markers(), active);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(apply); };
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (!target || !target.matches?.(MAP_MARKER_SELECTOR)) return;
      const els = markers();
      const current = els.indexOf(target as HTMLElement);
      if (current < 0) return;
      if (isActivationKey(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        // Leaflet routes DOM clicks on its shapes to the layer's click handler.
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        return;
      }
      const next = rovingTarget(current, e.key, els.length);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      active = applyRovingTabindex(els, next);
      (els[next] as HTMLElement).focus();
    };
    const onFocus = (e: FocusEvent) => {
      const els = markers();
      const i = els.indexOf(e.target as HTMLElement);
      if (i >= 0 && i !== active) active = applyRovingTabindex(els, i);
    };
    const observer = new MutationObserver(schedule);
    for (const pane of container.querySelectorAll('.leaflet-overlay-pane, .leaflet-marker-pane')) {
      observer.observe(pane, { childList: true, subtree: true });
    }
    container.addEventListener('keydown', onKey, true);
    container.addEventListener('focusin', onFocus);
    apply();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      container.removeEventListener('keydown', onKey, true);
      container.removeEventListener('focusin', onFocus);
    };
  }, [map]);
  return null;
}

/** The credit in words: Leaflet's own prefix brings a flag of Ukraine, which sat on the map of Gaza. */
function PlainCredit() {
  const map = useMap();
  useEffect(() => { map.attributionControl?.setPrefix('<a href="https://leafletjs.com">Leaflet</a>'); }, [map]);
  return null;
}

/** The focusable container's name: without one a reader heard every number of the map in a row. */
function MapName({ name }: { name: string }) {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', name);
  }, [map, name]);
  return null;
}

/** Hands the Leaflet map to the owner once (the compare view syncs two maps). */
function MapReady({ onMap }: { onMap: (map: L.Map) => void }) {
  const map = useMap();
  useEffect(() => { onMap(map); }, [map, onMap]);
  return null;
}

/** Height of the time bar, which IntelMap lays over the bottom of the map and measures as `--map-bar-h`. */
function coveredBelow(map: L.Map): number {
  return parseFloat(getComputedStyle(map.getContainer()).getPropertyValue('--map-bar-h')) || 0;
}

/**
 * A map laid out while hidden (the mobile MAP tab is mounted with
 * `display:none`) has a 0×0 size and draws one tile when shown (audit round 3,
 * web #2). Leaflet re-reads its size only when told: tell it whenever the
 * container's size changes. The first view is fitted here, once there is a
 * size and the time bar's height is known: `MapContainer` centres the bounds
 * in the whole container, and on a computer the bar hid the southern third of
 * them (47 of sudan-conflict's places, 2026-12-24).
 *
 * A new size (full screen and back) frames the places again while the reader
 * has not moved the map, and keeps the centre once they have. Leaflet's own
 * way kept the top left corner: Colombia ended up in it, with Cuba and Haiti
 * in sight.
 */
function SizeWatcher({ bounds, refit }: { bounds?: L.LatLngBounds; refit: boolean }) {
  const map = useMap();
  const fitted = useRef(false);
  const moved = useRef(false);
  useEffect(() => {
    const container = map.getContainer();
    let ours = false;
    let frame = 0;
    const byUs = (act: () => void) => { ours = true; act(); ours = false; };
    const onMove = () => { if (!ours && !quiet.has(map)) moved.current = true; };
    const fit = () => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      fitted.current = true;
      if (refit && bounds && !moved.current) byUs(() => map.fitBounds(bounds, { paddingBottomRight: [0, coveredBelow(map)], animate: false }));
    };
    if (!fitted.current) fit();
    map.on('movestart zoomstart', onMove);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      byUs(() => map.invalidateSize({ pan: true, animate: false }));
      // Once the time bar has its new height too.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer?.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      map.off('movestart zoomstart', onMove);
      observer?.disconnect();
    };
  }, [map, bounds, refit]);
  return null;
}

/** Reports the zoom once laid out and after every zoom (clusters and labels depend on it). */
function ZoomTracker({ onZoom }: { onZoom: (zoom: number) => void }) {
  const map = useMap();
  useEffect(() => {
    const report = () => onZoom(map.getZoom());
    map.on('zoomend', report);
    report();
    return () => { map.off('zoomend', report); };
  }, [map, onZoom]);
  return null;
}

/**
 * "+N off the map" (plan F3): the first view frames where most points are,
 * so the few outside are counted here, named in the tooltip, and one click
 * frames them all. Hidden once most of the points are off screen: then the
 * reader zoomed in on purpose.
 */
function OffMapChip({ points }: { points: readonly MapPoint[] }) {
  const map = useMap();
  const locale = useLocale();
  const [outside, setOutside] = useState<MapPoint[]>([]);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const update = () => {
      const el = map.getContainer();
      if (el.clientWidth === 0 || el.clientHeight === 0) { setOutside([]); return; }
      // What the reader sees ends where the time bar begins, not at the
      // container's edge: Diego Garcia was "on the map", behind the bar.
      const seen = L.bounds([0, 0], [el.clientWidth, el.clientHeight - coveredBelow(map)]);
      setOutside(points.filter(p => !seen.contains(map.latLngToContainerPoint([p.lat, p.lon]))));
    };
    map.on('moveend', update);
    update();
    return () => { map.off('moveend', update); };
  }, [map, points]);
  useEffect(() => {
    if (!ref.current) return;
    L.DomEvent.disableClickPropagation(ref.current);
    L.DomEvent.disableScrollPropagation(ref.current);
  });
  if (outside.length === 0 || outside.length > points.length / 2) return null;
  const names = [...new Set(outside.map(p => p.label))].slice(0, 5).join(', ') + (outside.length > 5 ? '…' : '');
  return (
    <button
      ref={ref}
      type="button"
      className="map-offmap-chip wb-pill wb-pill--over"
      data-testid="map-offmap-chip"
      title={tf('map.offMapTitle', locale, { names })}
      onClick={() => {
        const b = boundsOf(points);
        if (b) map.fitBounds([[b.latMin, b.lonMin], [b.latMax, b.lonMax]], { paddingTopLeft: [40, 40], paddingBottomRight: [40, 40 + coveredBelow(map)], animate: !isMotionStill() });
      }}
    >
      {tf('map.offMap', locale, { n: outside.length })}
    </button>
  );
}

function ViewReporter({ onViewChange }: { onViewChange?: (lat: number, lon: number, zoom: number, bounds?: ViewBounds) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!onViewChange) return;
    const report = () => {
      // A Leaflet with no size yet has a meaningless centre.
      const el = map.getContainer();
      if (el.offsetParent === null || el.clientWidth === 0) return;
      const c = map.getCenter();
      const b = map.getBounds();
      onViewChange(c.lat, c.lng, map.getZoom(), { latMin: b.getSouth(), latMax: b.getNorth(), lonMin: b.getWest(), lonMax: b.getEast() });
    };
    map.on('moveend', report);
    report();
    return () => { map.off('moveend', report); };
  }, [map, onViewChange]);
  return null;
}

// ────────────────────────────────────────────
//  Component
// ────────────────────────────────────────────

export default function LeafletMap({
  points, lines, categories, onSelectPoint, onSelectLine, overlays,
  flights, terminatorPolygon, currentDate, timeWindow, aging = false, isPlaying,
  events, showFactCards, mapCenter, mapBounds, initialView, onViewChange, onGroundClick, geoLayers,
  onBackgroundClick, selectedPointIds, selectedLineId, selectionLabel, focus,
  features = profileFeatures('neutral'), onSelectStack, passive = false, story = false, onMap, pageScroll = false, name,
}: Props) {
  const locale = useLocale();
  const center: LatLngExpression = mapCenter ? [mapCenter.lat, mapCenter.lon] : [29, 49];
  const catIndex = buildCategoryIndex(categories);

  // Bases get the ⬟ glyph only in the conflict profile; elsewhere a base is
  // a plain point that keeps its permanent label (showPermanentLabel).
  const basePoints = useMemo(() => (features.baseGlyph ? points.filter(p => p.base) : []), [points, features.baseGlyph]);
  const frontPoints = useMemo(() => points.filter(p => p.cat === 'front'), [points]);
  const regularPoints = useMemo(
    () => points.filter(p => p.cat !== 'front' && !(features.baseGlyph && p.base)),
    [points, features.baseGlyph],
  );

  // Selection (audit F1): one ring with the name, the rest at DIMMED.
  const hasSelection = !!selectedLineId || (selectedPointIds?.size ?? 0) > 0;
  const dim = (selected: boolean) => (hasSelection && !selected ? DIMMED : 1);
  // Time (plan F4): a point from before the window is faint, not gone; a
  // base never fades. The selection is always drawn in full.
  const timeOf = (pt: MapPoint) => (timeWindow ? pointTimeFactor(pt.date, timeWindow, pt.base, aging) : 1);
  const fade = (pt: MapPoint, selected: boolean) => (selected ? 1 : dim(false) * timeOf(pt));
  const inWindow = (pt: MapPoint) => !timeWindow || pointTimeFactor(pt.date, timeWindow, pt.base) === 1;
  // The newest of the window wears a ring while time moves (a live tracker or
  // a replay; plan F4b), its group's when it has one. A finished story shown
  // whole has no "newest".
  const freshest = useMemo(
    () => (timeWindow && aging ? newestInWindow(points, timeWindow) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, timeWindow?.start, timeWindow?.end, aging],
  );
  const ringPoint = selectedPointIds && selectedPointIds.size > 0 ? points.find(p => selectedPointIds.has(p.id)) : undefined;
  const selectedLine = selectedLineId ? lines.find(l => l.id === selectedLineId) : undefined;
  const selectedLineMid = useMemo(() => {
    if (!selectedLine) return undefined;
    const path = linePath(selectedLine, features.styledLines);
    if (path.length === 2) return [(path[0][0] + path[1][0]) / 2, (path[0][1] + path[1][1]) / 2] as [number, number];
    return path[Math.floor(path.length / 2)] as [number, number];
  }, [selectedLine, features.styledLines]);

  // ── Declutter (plan F3, map-declutter.ts) ──
  // Both depend on the zoom only: relative screen positions do not change
  // with a pan.
  const [zoom, setZoom] = useState<number | null>(null);
  const onZoom = useCallback((z: number) => setZoom(z), []);
  const newest = useMemo(() => points.reduce((m, p) => (p.date > m ? p.date : m), ''), [points]);
  // Points close together on screen are one marker. What is inside the window
  // leads it and is what its number counts; what came before is under it, in
  // the list it opens. The one selected point stays out, so the ring sits on
  // the point itself.
  const clusters = useMemo((): PixelCluster<MapPoint>[] => {
    const single = (p: MapPoint): PixelCluster<MapPoint> => ({ id: p.id, lat: p.lat, lon: p.lon, members: [p] });
    if (zoom === null) return regularPoints.map(single);
    const alone = selectedPointIds?.size === 1 ? selectedPointIds : undefined;
    const free = regularPoints.filter(p => !alone?.has(p.id));
    const pinned = regularPoints.filter(p => alone?.has(p.id));
    const group = (pts: MapPoint[]) => clusterByPixels(pts, zoom, CLUSTER_RADIUS_PX, p => labelPriority(p, newest) + (inWindow(p) ? IN_WINDOW_PRIORITY : 0));
    if (story) {
      const now = group(free.filter(inWindow));
      // A spot the chapter marks needs no second, faint mark of what was there before.
      const at = now.map(c => worldPx(c.lat, c.lon, zoom));
      const clear = (c: PixelCluster<MapPoint>) => { const w = worldPx(c.lat, c.lon, zoom); return !at.some(n => Math.hypot(n.x - w.x, n.y - w.y) < 2 * CLUSTER_RADIUS_PX); };
      return [...group(free.filter(p => !inWindow(p))).filter(clear), ...now, ...pinned.map(single)];
    }
    return [...group(free), ...pinned.map(single)];
    // inWindow reads timeWindow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regularPoints, zoom, selectedPointIds, newest, story, timeWindow?.start, timeWindow?.end]);
  /** How many a marker's number counts. */
  const countOf = (c: PixelCluster<MapPoint>) => countSpot(c.members, inWindow).counted.length;
  // Permanent labels never overlap: the highest priority is placed first and
  // one that would collide stays a hover tooltip. The selection's name is
  // placed first, whatever its rank.
  const labelled = useMemo(() => {
    if (zoom === null) return new Set<string>();
    const cands: LabelCandidate[] = [];
    const always = new Set<string>();
    const add = (pt: MapPoint, offset: number, text = shortLabel(pt.label)) => {
      const w = worldPx(pt.lat, pt.lon, zoom);
      cands.push({ id: pt.id, x: w.x, y: w.y, w: estimateLabelWidth(text), h: LABEL_HEIGHT_PX, priority: labelPriority(pt, newest) + (inWindow(pt) ? IN_WINDOW_PRIORITY : 0), offset });
    };
    if (ringPoint) {
      add(ringPoint, 14, clipLabel(selectionLabel ?? ringPoint.label, SELECTED_LABEL_MAX_CHARS));
      always.add(ringPoint.id);
    }
    for (const pt of basePoints) if (!selectedPointIds?.has(pt.id)) add(pt, 14);
    for (const pt of frontPoints) if (showPermanentLabel(pt) && inWindow(pt) && !selectedPointIds?.has(pt.id)) add(pt, 10);
    for (const c of clusters) {
      const lead = c.members[0];
      // A city from before these dates has its name where there is room left: the
      // map of Sudan named the capitals round it and none of its own.
      if (showPermanentLabel(lead) && (inWindow(lead) || !story) && !selectedPointIds?.has(lead.id)) add(lead, countOf(c) > 1 ? 13 : 8);
    }
    // A name never covers another marker of the window (audit F5).
    const obstacles: Obstacle[] = [];
    const block = (pt: MapPoint, r: number) => {
      const w = worldPx(pt.lat, pt.lon, zoom);
      obstacles.push(markerBox(w.x, w.y, r, pt.id));
    };
    for (const pt of basePoints) block(pt, 12);
    for (const pt of frontPoints) if (inWindow(pt)) block(pt, markerRadius(pt.cat, pt.tier));
    for (const c of clusters) {
      const lead = c.members[0];
      if (!c.members.some(inWindow)) continue;
      block(lead, countOf(c) > 1 ? clusterSize(countOf(c)) / 2 : markerRadius(lead.cat, lead.tier));
    }
    return placeLabels(cands, { always, obstacles });
    // inWindow reads timeWindow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, clusters, basePoints, frontPoints, ringPoint, selectionLabel, selectedPointIds, newest, timeWindow?.start, timeWindow?.end]);
  // The selection's name is the ring's tooltip; its own label would repeat it.
  const isLabelled = (id: string) => labelled.has(id) && !selectedPointIds?.has(id);
  // A permanent label names the place; hovering an unlabelled point shows it all.
  const tooltipText = (pt: MapPoint) => (isLabelled(pt.id) ? shortLabel(pt.label) : pt.label);

  // One ring per spot: the newest three of a day are often in one group.
  const freshSpots: { pt: MapPoint; spot: PixelCluster<MapPoint> }[] = [];
  for (const pt of freshest) {
    const spot = clusters.find(c => c.members.includes(pt)) ?? { id: pt.id, lat: pt.lat, lon: pt.lon, members: [pt] };
    if (!freshSpots.some(f => f.spot === spot)) freshSpots.push({ pt, spot });
  }

  // What the window holds is drawn over what came before it, the best source on top.
  const above = (pt: MapPoint) => (selectedPointIds?.has(pt.id) ? 40_000 : inWindow(pt) ? 20_000 : 0) + (4 - pt.tier) * 2_000;
  /** A marker's name: always drawn when it fits, else on hover. */
  const tag = (pt: MapPoint, gap: number) => (
    <Tooltip key={isLabelled(pt.id) ? 'label' : 'hover'} permanent={isLabelled(pt.id)} direction="top" offset={[0, -gap]} className={isLabelled(pt.id) && !inWindow(pt) ? 'dark-tooltip is-past' : 'dark-tooltip'}>
      {tooltipText(pt)}
    </Tooltip>
  );
  /** One place, in the shape and colour of its category. */
  const mark = (pt: MapPoint, o: { radius?: number; base?: boolean; open?: () => void; name?: string; selected?: boolean } = {}) => {
    const { family, color } = catIndex.resolve(pt.cat);
    const radius = o.radius ?? markerRadius(pt.cat, pt.tier);
    return (
      <Marker
        key={`${pt.id}-${o.name ?? ''}`}
        position={[pt.lat, pt.lon]}
        icon={shapeIcon(family, color, pt.tier, radius, isApprox(pt), !!o.base)}
        opacity={fade(pt, o.selected ?? !!selectedPointIds?.has(pt.id))}
        zIndexOffset={above(pt)}
        keyboard={false}
        eventHandlers={{ click: o.open ?? (() => onSelectPoint(pt)), add: nameMarker(o.name ?? pt.label, locale) }}
      >
        {tag(pt, radius + 4)}
      </Marker>
    );
  };

  // Memoised: SizeWatcher's effect depends on it.
  const bounds = useMemo(() => (mapBounds
    ? L.latLngBounds(
        [mapBounds.latMin, mapBounds.lonMin],
        [mapBounds.latMax, mapBounds.lonMax],
      )
    : undefined), [mapBounds?.latMin, mapBounds?.lonMin, mapBounds?.latMax, mapBounds?.lonMax]);

  return (
    <MapContainer
      {...(initialView
        ? { center: [initialView.lat, initialView.lon] as LatLngExpression, zoom: initialView.zoom }
        : bounds ? { bounds } : { center, zoom: 5 })}
      minZoom={2}
      maxZoom={12}
      style={{ width: '100%', height: '100%', background: MAP_BACKGROUND }}
      scrollWheelZoom={false}
      zoomControl={false}
      {...(passive ? {
        dragging: false, touchZoom: false, doubleClickZoom: false, boxZoom: false,
        keyboard: false, attributionControl: false, zoomSnap: 0,
      } : {})}
    >
      {onMap && <MapReady onMap={onMap} />}
      <SizeWatcher bounds={bounds} refit={!initialView && !passive} />
      <ZoomTracker onZoom={onZoom} />
      {!passive && (
        <>
          <ScrollZoomGuard on={pageScroll} />
          <PlainCredit />
          {name && <MapName name={name} />}
          <TouchPanGuard on={pageScroll} />
          <MarkerKeyboardNav />
          <ViewReporter onViewChange={onViewChange} />
          <GroundClickReporter onGroundClick={onGroundClick} />
          <BackgroundClickReporter onBackgroundClick={onBackgroundClick} />
          <FocusOn focus={focus} />
          <OffMapChip points={points} />
          <ZoomControl position="topright" zoomInTitle={t('map.zoomIn', locale)} zoomOutTitle={t('map.zoomOut', locale)} />
        </>
      )}
      {geoLayers}
      <TileLayer
        url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://www.esri.com">Esri</a>'
      />
      {/* Country and city names: over the base, under the overlay pane (400) where every marker and line is drawn. */}
      <Pane name="place-names-pane" style={{ zIndex: 390, pointerEvents: 'none' }}>
        <TileLayer url={PLACE_NAMES_URL} />
      </Pane>

      {/* ── Day/night terminator (behind everything) ── */}
      {terminatorPolygon && (
        <Pane name="terminator-pane" style={{ zIndex: 200 }}>
          <Polygon
            positions={terminatorPolygon}
            pathOptions={{
              fillColor: MARK_DARK,
              fillOpacity: 0.15,
              weight: 0,
              stroke: false,
            }}
            interactive={false}
          />
        </Pane>
      )}

      {/* ── Overlay: No-fly zones ── */}
      {overlays?.noFlyZones.map(zone => (
        <Polygon
          key={zone.id}
          positions={zone.polygon}
          pathOptions={{
            color: zone.color,
            fillColor: zone.color,
            fillOpacity: 0.08,
            weight: 2,
            opacity: 0.5,
            dashArray: '6,4',
          }}
        >
          <Tooltip className="dark-tooltip nfz-tooltip" sticky>
            <span>{zone.label}</span>
          </Tooltip>
        </Polygon>
      ))}

      {/* ── Overlay: GPS jamming hexagons ── */}
      {overlays?.gpsJamming.map(zone => (
        <Polygon
          key={zone.id}
          positions={zone.hexLatLngs}
          pathOptions={{
            color: zone.color,
            fillColor: zone.color,
            fillOpacity: zone.fillAlpha,
            weight: 1.5,
            opacity: 0.4,
            dashArray: '4,4',
          }}
        >
          <Tooltip className="dark-tooltip jam-tooltip" sticky>
            <span>{zone.label}</span>
          </Tooltip>
        </Polygon>
      ))}

      {/* ── Overlay: Internet blackout zones ── */}
      {overlays?.internetBlackout.map(zone => (
        <Polygon
          key={zone.id}
          positions={zone.polygon}
          pathOptions={{
            color: zone.color,
            fillColor: zone.color,
            fillOpacity: zone.fillAlpha,
            weight: 2,
            opacity: zone.outlineAlpha,
            dashArray: '8,6',
          }}
        >
          <Tooltip className="dark-tooltip blackout-tooltip" sticky>
            <span>{zone.label}</span>
          </Tooltip>
        </Polygon>
      ))}

      {/* ── Overlay: Earthquakes ── */}
      {overlays?.earthquakes.map(quake => (
        <CircleMarker
          key={quake.id}
          center={[quake.lat, quake.lon]}
          radius={quakeRadius(quake.mag)}
          pathOptions={{
            color: quakeColor(quake.depth),
            fillColor: quakeColor(quake.depth),
            fillOpacity: 0.6,
            weight: 1.5,
          }}
        >
          <Tooltip className="dark-tooltip" sticky>
            <span>{quake.label}<br />{t('map.depth', locale)}: {quake.depth.toFixed(1)} km</span>
          </Tooltip>
        </CircleMarker>
      ))}

      {/* ── Overlay: Weather (cloud cover circles + wind tooltips) ── */}
      {overlays?.weather
        .filter(w => w.cloudCover > 15)
        .map(w => (
          <Circle
            key={`wx-${w.label}`}
            center={[w.lat, w.lon]}
            radius={Math.max(15000, w.cloudCover * 800)}
            pathOptions={{
              color: LAYER_COLORS.weather,
              fillColor: LAYER_COLORS.weather,
              fillOpacity: Math.min(0.25, w.cloudCover / 400),
              weight: 0.5,
              opacity: Math.min(0.3, w.cloudCover / 300),
            }}
          >
            <Tooltip className="dark-tooltip weather-tooltip" sticky>
              <span>{w.label}: {Math.round(w.cloudCover)}% cloud {w.windText}</span>
            </Tooltip>
          </Circle>
        ))}

      {/* Active front zones -- soft glowing circles */}
      {frontPoints.map(pt => (
        <Circle
          key={`zone-${pt.id}`}
          center={[pt.lat, pt.lon]}
          radius={pt.zoneRadius ?? 40000}
          pathOptions={{
            color: FRONT_ZONE_COLOR,
            fillColor: FRONT_ZONE_COLOR,
            fillOpacity: 0.08,
            weight: 1,
            opacity: 0.3,
            dashArray: '4,4',
          }}
        />
      ))}

      {/* Connection lines -- arc vectors with OSINT enhancements */}
      {lines.map((line, i) => {
        const positions = linePath(line, features.styledLines);
        const color = lineColor(line.cat, categories);
        const family = catIndex.resolve(line.cat).family;
        const tooltipContent = buildLineTooltip(line, locale);

        const isSel = line.id === selectedLineId;
        return (
          <Polyline
            key={`line-${i}`}
            interactive={!story}
            positions={positions}
            bubblingMouseEvents={false}
            pathOptions={{
              color,
              weight: resolveLineWeight(line, family) + (isSel ? 2 : 0),
              opacity: isSel ? 1 : resolveLineOpacity(line) * (hasSelection ? DIMMED / 2 : 1) * (timeWindow ? lineTimeFactor(line.date, timeWindow, aging) : 1),
              dashArray: lineDashFor(family, features.styledLines, line.status),
            }}
            eventHandlers={onSelectLine ? { click: () => onSelectLine(line), add: nameMarker(line.label, locale) } : undefined}
          >
            <Tooltip className="dark-tooltip osint-tooltip">
              <span>
                {tooltipContent.split(' | ').map((part, j) => (
                  <span key={j}>{j > 0 && <br />}{part}</span>
                ))}
              </span>
            </Tooltip>
          </Polyline>
        );
      })}

      {/* Bases and front zones: always a mark of their own, never in a group. */}
      {basePoints.map(pt => mark(pt, { radius: 8, base: true }))}
      {frontPoints.map(pt => mark(pt))}

      {/* Everything else: one marker per screen spot (plan F3). */}
      {clusters.map(c => {
        const pt = c.members[0];
        if (c.members.length === 1) return mark(pt);
        const { counted, earlier } = countSpot(c.members, inWindow);
        const ids = [...c.members].sort(byNewest).map(m => m.id);
        const open = () => (onSelectStack ? onSelectStack(ids) : onSelectPoint(pt));
        const before = earlier.length > 0 ? ` · ${tf('map.clusterEarlier', locale, { n: earlier.length })}` : '';
        const selected = ids.some(id => selectedPointIds?.has(id));
        // One of these dates over older ones: its own mark, and the list behind it.
        if (counted.length === 1) return mark(pt, { open, name: pt.label + before, selected });
        const name = tf('map.clusterLabel', locale, { n: counted.length, place: pt.label }) + before;
        return (
          <Marker
            key={`cl-${c.id}-${c.members.length}-${counted.length}`}
            position={[c.lat, c.lon]}
            icon={clusterIcon(counted.length, catIndex.resolve(pt.cat).color, !inWindow(pt))}
            title={name}
            // A number has to be read: what is from before these dates is quieter by its look (`is-past`).
            opacity={hasSelection && !selected ? DIMMED_GROUP : 1}
            zIndexOffset={above(pt)}
            keyboard={false}
            eventHandlers={{ click: open, add: nameMarker(name, locale) }}
          >
            {tag(pt, 12)}
          </Marker>
        );
      })}

      {/* ── The newest of the window: a thin static ring (plan F4b), none
          while something is selected. ── */}
      {!hasSelection && freshSpots.map(({ pt, spot }) => (
        <CircleMarker
          key={`fresh-${pt.id}`}
          center={[spot.lat, spot.lon]}
          radius={(countOf(spot) > 1 ? clusterSize(countOf(spot)) / 2 : markerRadius(pt.cat, pt.tier) + 1) + 4}
          interactive={false}
          className="map-newest-ring"
          pathOptions={{ color: MARK_LIGHT, weight: 1.5, fill: false, opacity: 0.8 }}
        />
      ))}

      {/* ── Selection ring + name (above the markers, never clickable). The
          name goes to the tooltip pane itself, or the Pane context would
          put it under every other label. ── */}
      {(ringPoint || selectedLineMid) && (
        <Pane name="selection-pane" style={{ zIndex: 620, pointerEvents: 'none' }}>
          {ringPoint && (
            <CircleMarker
              key={`sel-${ringPoint.id}-${selectionLabel ?? ''}`}
              center={[ringPoint.lat, ringPoint.lon]}
              radius={markerRadius(ringPoint.cat, ringPoint.tier) + 7}
              interactive={false}
              pathOptions={{ color: MARK_LIGHT, weight: 2, fill: false, opacity: 0.95 }}
            >
              {/* The selected point's own label is not drawn (labelled skips it): this is its name. */}
              <Tooltip pane="tooltipPane" permanent direction="top" offset={[0, -14]} className="dark-tooltip sel-tooltip">
                {clipLabel(selectionLabel ?? ringPoint.label, SELECTED_LABEL_MAX_CHARS)}
              </Tooltip>
            </CircleMarker>
          )}
          {selectedLine && selectedLineMid && (
            <CircleMarker
              key={`sel-line-${selectedLine.id}`}
              center={selectedLineMid}
              radius={4}
              interactive={false}
              pathOptions={{ color: MARK_LIGHT, weight: 2, fillColor: lineColor(selectedLine.cat, categories), fillOpacity: 1 }}
            >
              <Tooltip pane="tooltipPane" permanent direction="top" offset={[0, -8]} className="dark-tooltip sel-tooltip">
                {clipLabel(selectedLine.label, SELECTED_LABEL_MAX_CHARS)}
              </Tooltip>
            </CircleMarker>
          )}
        </Pane>
      )}

      {/* ── Live flights ── */}
      {flights?.map(f => (
        <CircleMarker
          key={f.icao24}
          center={[f.lat, f.lon]}
          radius={f.isMilitary ? 5 : 3}
          pathOptions={{
            color: f.isMilitary ? LAYER_COLORS.militaryFlights : LAYER_COLORS.flights,
            fillColor: f.isMilitary ? LAYER_COLORS.militaryFlights : LAYER_COLORS.flights,
            fillOpacity: 0.8,
            weight: f.isMilitary ? 2 : 1,
          }}
        >
          <Tooltip className="dark-tooltip flight-tooltip" sticky>
            <span>
              {f.callsign || f.icao24}
              {f.isMilitary && <b> {t('map.mil', locale)}</b>}
              <br />
              {f.country} | {f.altitude.toLocaleString()} ft | {f.velocity} kts
            </span>
          </Tooltip>
        </CircleMarker>
      ))}

      {/* ── Animated strike arcs ── */}
      {currentDate && (
        <MapArcAnimator
          lines={lines}
          currentDate={currentDate}
          isPlaying={isPlaying ?? false}
          features={features}
        />
      )}

      {/* ── Fact cards overlay ── */}
      {showFactCards && currentDate && events && (
        <MapFactCards
          points={points}
          events={events}
          lines={lines}
          currentDate={currentDate}
        />
      )}
    </MapContainer>
  );
}
