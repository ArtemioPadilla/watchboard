import { useEffect, useMemo } from 'react';
import { MAP_MARKER_SELECTOR, applyRovingTabindex, isActivationKey, rovingTarget } from '../../lib/map-keyboard';
import type React from 'react';
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip, ZoomControl, Circle, Marker, Polygon, Pane, useMap } from 'react-leaflet';
import type { LatLngExpression } from 'leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { MapPoint, MapLine } from '../../lib/schemas';
import type { MapCategory } from '../../lib/map-utils';
import { catColor, lineColor, WEAPON_TYPE_WEIGHTS, WEAPON_TYPE_LABELS, STATUS_LABELS, computeArcPositions } from './map-helpers';
import type { OverlayData } from './useMapOverlays';
import type { FlightData } from './useMapFlights';

/** Visible extent reported alongside the centre (feeds the flights bbox). */
export interface ViewBounds { latMin: number; latMax: number; lonMin: number; lonMax: number }
import MapArcAnimator from './MapArcAnimator';
import { buildCategoryIndex, lineDashFor, tierOutline, type CategoryFamily } from '../../lib/map-style';
import { profileFeatures, type ProfileFeatures } from '../../lib/map-profile';
import MapFactCards from './MapFactCards';
import type { FlatEvent } from '../../lib/timeline-utils';
import { t } from '../../i18n/translations';
import type { Locale } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import { isMotionStill } from '../../lib/motion';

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
}

/** Opacity factor of what is not selected while something is. */
const DIMMED = 0.3;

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
    parts.push(WEAPON_TYPE_LABELS[line.weaponType] || line.weaponType.toUpperCase());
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
    parts.push(`${t('map.status', locale)}: ${STATUS_LABELS[line.status] || line.status.toUpperCase()}`);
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

/** Create a DivIcon for military bases */
function baseIcon(): L.DivIcon {
  return L.divIcon({
    className: 'base-marker',
    // The glyph is decoration: with it in the name, ten bases read as
    // "⬟ ⬟ ⬟ …" to a screen reader (A11Y-06). The marker's `title` names it.
    html: '<span class="base-marker-inner" aria-hidden="true">\u2B1F</span>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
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
 * Disables Leaflet scroll-wheel zoom until the user clicks/focuses the map,
 * and re-disables it when the pointer/focus leaves. Restores normal page
 * scrolling over the (viewport-dominating) map; +/- zoom controls and
 * drag/pinch remain unaffected.
 */
function ScrollZoomGuard() {
  const map = useMap();

  useEffect(() => {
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
  }, [map]);

  return null;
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
    // equivalent, so Enter on the focused map (Leaflet makes the container
    // focusable; arrows pan, +/- zoom) opens the dossier for the map centre.
    // Only when the container itself has focus — Enter on a marker or a
    // popup button keeps its own meaning.
    const container = map.getContainer();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.target !== container) return;
      e.preventDefault();
      const c = map.getCenter();
      onGroundClick(c.lat, c.lng);
    };
    container.addEventListener('keydown', onKey);
    container.setAttribute('aria-keyshortcuts', 'Enter');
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
function nameMarker(label: string | undefined) {
  return (e: L.LeafletEvent) => {
    const el = (e.target as { getElement?: () => Element | undefined }).getElement?.();
    if (el && label) el.setAttribute('aria-label', label);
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

/**
 * A map laid out while hidden (the mobile MAP tab is mounted with
 * `display:none`) has a 0×0 size and draws one tile when shown (audit round 3,
 * web #2). Leaflet re-reads its size only when told: tell it whenever the
 * container's size changes, and refit the tracker's bounds the first time it
 * gets a real size if it was created without one.
 */
function SizeWatcher({ bounds, refit }: { bounds?: L.LatLngBounds; refit: boolean }) {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    if (typeof ResizeObserver === 'undefined') return;
    let laidOut = container.clientWidth > 0 && container.clientHeight > 0;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      map.invalidateSize({ pan: false });
      if (!laidOut) {
        laidOut = true;
        if (refit && bounds) map.fitBounds(bounds);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map, bounds, refit]);
  return null;
}

function ViewReporter({ onViewChange }: { onViewChange?: (lat: number, lon: number, zoom: number, bounds?: ViewBounds) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!onViewChange) return;
    const report = () => {
      // The tracker page mounts the map twice (desktop layout + mobile tab
      // shell) and CSS hides one. A hidden Leaflet has a 0x0 container and
      // a meaningless centre; it must never write the URL.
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
  flights, terminatorPolygon, currentDate, isPlaying,
  events, showFactCards, mapCenter, mapBounds, initialView, onViewChange, onGroundClick, geoLayers,
  onBackgroundClick, selectedPointIds, selectedLineId, selectionLabel, focus,
  features = profileFeatures('neutral'),
}: Props) {
  const locale = useLocale();
  const center: LatLngExpression = mapCenter ? [mapCenter.lat, mapCenter.lon] : [29, 49];
  const catIndex = buildCategoryIndex(categories);

  // Bases get the ⬟ glyph only in the conflict profile; elsewhere a base is
  // a plain point that keeps its permanent label (showPermanentLabel).
  const basePoints = features.baseGlyph ? points.filter(p => p.base) : [];
  const frontPoints = points.filter(p => p.cat === 'front');
  const regularPoints = points.filter(p => p.cat !== 'front' && !(features.baseGlyph && p.base));

  // Selection (audit F1): one ring with the name, the rest at DIMMED.
  const hasSelection = !!selectedLineId || (selectedPointIds?.size ?? 0) > 0;
  const dim = (selected: boolean) => (hasSelection && !selected ? DIMMED : 1);
  const ringPoint = selectedPointIds && selectedPointIds.size > 0 ? points.find(p => selectedPointIds.has(p.id)) : undefined;
  const selectedLine = selectedLineId ? lines.find(l => l.id === selectedLineId) : undefined;
  const selectedLineMid = useMemo(() => {
    if (!selectedLine) return undefined;
    const path = linePath(selectedLine, features.styledLines);
    if (path.length === 2) return [(path[0][0] + path[1][0]) / 2, (path[0][1] + path[1][1]) / 2] as [number, number];
    return path[Math.floor(path.length / 2)] as [number, number];
  }, [selectedLine, features.styledLines]);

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
      minZoom={3}
      maxZoom={12}
      style={{ width: '100%', height: '100%', background: '#0d0f14' }}
      scrollWheelZoom={false}
      zoomControl={false}
    >
      <ScrollZoomGuard />
      <SizeWatcher bounds={bounds} refit={!initialView} />
      <MarkerKeyboardNav />
      <ViewReporter onViewChange={onViewChange} />
      <GroundClickReporter onGroundClick={onGroundClick} />
      <BackgroundClickReporter onBackgroundClick={onBackgroundClick} />
      <FocusOn focus={focus} />
      {geoLayers}
      <ZoomControl position="topright" />
      <TileLayer
        url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://www.esri.com">Esri</a>'
      />

      {/* ── Day/night terminator (behind everything) ── */}
      {terminatorPolygon && (
        <Pane name="terminator-pane" style={{ zIndex: 200 }}>
          <Polygon
            positions={terminatorPolygon}
            pathOptions={{
              fillColor: '#000',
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
          className={quake.mag >= 4.5 ? 'earthquake-marker' : undefined}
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
              color: '#88ccff',
              fillColor: '#88ccff',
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
            color: '#9b59b6',
            fillColor: '#9b59b6',
            fillOpacity: 0.08,
            weight: 1,
            opacity: 0.3,
            dashArray: '4,4',
          }}
          className={features.pulses ? 'front-zone-pulse' : undefined}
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
            positions={positions}
            bubblingMouseEvents={false}
            pathOptions={{
              color,
              weight: resolveLineWeight(line, family) + (isSel ? 2 : 0),
              opacity: isSel ? 1 : resolveLineOpacity(line) * (hasSelection ? DIMMED / 2 : 1),
              dashArray: lineDashFor(family, features.styledLines, line.status),
            }}
            eventHandlers={onSelectLine ? { click: () => onSelectLine(line), add: nameMarker(line.label) } : undefined}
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

      {/* Military bases -- pentagon icon, always visible */}
      {basePoints.map(pt => (
        <Marker
          key={pt.id}
          position={[pt.lat, pt.lon]}
          icon={baseIcon()}
          title={pt.label}
          opacity={dim(!!selectedPointIds?.has(pt.id))}
          keyboard={false}
          eventHandlers={{ click: () => onSelectPoint(pt), add: nameMarker(pt.label) }}
        >
          <Tooltip
            permanent
            direction="top"
            offset={[0, -14]}
            className="dark-tooltip base-tooltip"
          >
            {pt.label}
          </Tooltip>
        </Marker>
      ))}

      {/* Front zone markers */}
      {frontPoints.map(pt => {
        const color = catColor(pt.cat, categories);
        return (
          <CircleMarker
            key={pt.id}
            center={[pt.lat, pt.lon]}
            radius={markerRadius(pt.cat, pt.tier)}
            bubblingMouseEvents={false}
            pathOptions={{
              color,
              fillColor: color,
              fillOpacity: 0.7 * dim(!!selectedPointIds?.has(pt.id)),
              opacity: dim(!!selectedPointIds?.has(pt.id)),
              weight: 2,
            }}
            className={features.pulses ? 'marker-pulse' : undefined}
            eventHandlers={{ click: () => onSelectPoint(pt), add: nameMarker(pt.label) }}
          >
            <Tooltip
              permanent={showPermanentLabel(pt)}
              direction="top"
              offset={[0, -10]}
              className="dark-tooltip"
            >
              {pt.label}
            </Tooltip>
          </CircleMarker>
        );
      })}

      {/* Regular map points -- sorted so tier-1 renders on top */}
      {[...regularPoints]
        .sort((a, b) => b.tier - a.tier)
        .map(pt => {
          const color = catColor(pt.cat, categories);
          const isPermanent = showPermanentLabel(pt);
          const radius = markerRadius(pt.cat, pt.tier);
          // Tier is the outline (map-style.ts tierOutline), never a pulse.
          const outline = tierOutline(pt.tier);

          return (
            <CircleMarker
              key={pt.id}
              center={[pt.lat, pt.lon]}
              radius={radius}
              bubblingMouseEvents={false}
              pathOptions={{
                color: outline.ring ?? color,
                fillColor: color,
                fillOpacity: 0.8 * outline.fill * dim(!!selectedPointIds?.has(pt.id)),
                opacity: dim(!!selectedPointIds?.has(pt.id)),
                weight: outline.weight,
                dashArray: outline.dashArray,
              }}
              eventHandlers={{ click: () => onSelectPoint(pt), add: nameMarker(pt.label) }}
            >
              <Tooltip
                permanent={isPermanent}
                direction="top"
                offset={[0, -8]}
                className="dark-tooltip"
              >
                {pt.label}
              </Tooltip>
            </CircleMarker>
          );
        })}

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
              pathOptions={{ color: '#ffffff', weight: 2, fill: false, opacity: 0.95 }}
            >
              {(selectionLabel || !showPermanentLabel(ringPoint)) && (
                <Tooltip pane="tooltipPane" permanent direction="top" offset={[0, -14]} className="dark-tooltip sel-tooltip">
                  {selectionLabel ?? ringPoint.label}
                </Tooltip>
              )}
            </CircleMarker>
          )}
          {selectedLine && selectedLineMid && (
            <CircleMarker
              key={`sel-line-${selectedLine.id}`}
              center={selectedLineMid}
              radius={4}
              interactive={false}
              pathOptions={{ color: '#ffffff', weight: 2, fillColor: lineColor(selectedLine.cat, categories), fillOpacity: 1 }}
            >
              <Tooltip pane="tooltipPane" permanent direction="top" offset={[0, -8]} className="dark-tooltip sel-tooltip">
                {selectedLine.label}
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
            color: f.isMilitary ? '#ffdd00' : '#00aaff',
            fillColor: f.isMilitary ? '#ffdd00' : '#00aaff',
            fillOpacity: 0.8,
            weight: f.isMilitary ? 2 : 1,
          }}
          className={f.isMilitary ? 'flight-marker-military' : undefined}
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
