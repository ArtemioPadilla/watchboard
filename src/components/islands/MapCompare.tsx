/**
 * Compare two dates on the 2D map (audit F6, after NASA Worldview's swipe):
 * on the left of a divider the reader drags, the same map some days earlier;
 * on the right, the map of the reader's window. The earlier map is a second,
 * passive Leaflet map laid over the main one and clipped at the divider; it
 * follows the main map's camera, so panning or zooming either side moves
 * both. Its markers still answer clicks (they open the same selection card);
 * everything else under it reaches the main map.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { LeafletEvent, Map as LeafletMapInstance, ZoomAnimEvent } from 'leaflet';
import LeafletMap from './LeafletMap';
import './map-compare.css';
import type { MapPoint, MapLine } from '../../lib/schemas';
import type { MapCategory } from '../../lib/map-utils';
import type { FlatEvent } from '../../lib/timeline-utils';
import type { ProfileFeatures } from '../../lib/map-profile';
import type { TimeWindow } from '../../lib/time-window';
import { COMPARE_KEY_STEP_PCT, COMPARE_OFFSETS, clampSwipe, type CompareOffset } from '../../lib/map-compare';
import { formatDateRange } from '../../lib/timeline-bar-utils';
import { t, tf } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';

interface Props {
  /** The main map, to follow. */
  baseMap: LeafletMapInstance | null;
  days: CompareOffset;
  onDays: (days: CompareOffset) => void;
  onEnd: () => void;
  /** Divider position, percent of the map's width from the left. */
  swipe: number;
  onSwipe: (pct: number) => void;
  /** The reader's window (right) and the earlier one (left). */
  window: TimeWindow;
  before: TimeWindow;
  /** What the earlier map draws (already filtered by category and date). */
  points: MapPoint[];
  lines: MapLine[];
  /** Dated items inside each window. */
  counts: { before: number; after: number };
  categories?: MapCategory[];
  events?: FlatEvent[];
  features?: ProfileFeatures;
  aging?: boolean;
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  selectedPointIds?: ReadonlySet<string>;
  selectedLineId?: string;
  onSelectPoint: (pt: MapPoint) => void;
  onSelectLine?: (line: MapLine) => void;
  onSelectStack?: (ids: string[]) => void;
}

const PAGE_STEP_PCT = 20;

export default function MapCompare({
  baseMap, days, onDays, onEnd, swipe, onSwipe, window: win, before, points, lines, counts,
  categories, events, features, aging, mapCenter, mapBounds,
  selectedPointIds, selectedLineId, onSelectPoint, onSelectLine, onSelectStack,
}: Props) {
  const locale = useLocale();
  const rootRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [beforeMap, setBeforeMap] = useState<LeafletMapInstance | null>(null);
  const selectId = `cmp-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  // Where the main map looks when the earlier one is created: it starts
  // there instead of fitting the tracker's bounds and jumping.
  const [startView] = useState(() => {
    if (!baseMap) return undefined;
    const c = baseMap.getCenter();
    return { lat: c.lat, lon: c.lng, zoom: baseMap.getZoom() };
  });

  // Follow the main map: every frame of a pan or a fly-to, and a zoom with
  // the same animation, so the two halves never disagree at the divider.
  useEffect(() => {
    if (!baseMap || !beforeMap) return;
    const copy = () => {
      beforeMap.setView(baseMap.getCenter(), baseMap.getZoom(), { animate: false });
    };
    const onZoomAnim = (e: LeafletEvent) => {
      const z = e as ZoomAnimEvent;
      beforeMap.setView(z.center, z.zoom, { animate: true });
    };
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { beforeMap.invalidateSize({ animate: false }); copy(); });
    };
    copy();
    baseMap.on('move', copy);
    baseMap.on('moveend', copy);
    baseMap.on('zoomanim', onZoomAnim);
    baseMap.on('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      baseMap.off('move', copy);
      baseMap.off('moveend', copy);
      baseMap.off('zoomanim', onZoomAnim);
      baseMap.off('resize', onResize);
    };
  }, [baseMap, beforeMap]);

  const pctAt = useCallback((clientX: number) => {
    const r = rootRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return swipe;
    return clampSwipe(((clientX - r.left) / r.width) * 100);
  }, [swipe]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragging.current = true;
    onSwipe(pctAt(e.clientX));
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) onSwipe(pctAt(e.clientX));
  };
  const endDrag = () => { dragging.current = false; };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = {
      ArrowLeft: -COMPARE_KEY_STEP_PCT, ArrowDown: -COMPARE_KEY_STEP_PCT,
      ArrowRight: COMPARE_KEY_STEP_PCT, ArrowUp: COMPARE_KEY_STEP_PCT,
      PageDown: -PAGE_STEP_PCT, PageUp: PAGE_STEP_PCT,
    };
    let next: number | undefined;
    if (e.key in step) next = swipe + step[e.key];
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 100;
    if (next === undefined) return;
    e.preventDefault();
    onSwipe(clampSwipe(next));
  };

  const beforeRange = formatDateRange(before.start, before.end, locale);
  const afterRange = formatDateRange(win.start, win.end, locale);
  const offsetLabel = (o: CompareOffset) => (o === 365 ? t('compare.yearBefore', locale) : tf('compare.daysBefore', locale, { n: o }));

  return (
    <div className="map-compare" ref={rootRef} data-testid="map-compare" style={{ ['--cmp-x' as string]: `${swipe}%` }}>
      <div
        className="map-compare-before"
        aria-hidden="true"
        data-testid="map-compare-before"
        style={{ clipPath: `inset(0 ${100 - swipe}% 0 0)` }}
      >
        <LeafletMap
          passive
          onMap={setBeforeMap}
          initialView={startView}
          points={points}
          lines={lines}
          categories={categories}
          onSelectPoint={onSelectPoint}
          onSelectLine={onSelectLine}
          onSelectStack={onSelectStack}
          selectedPointIds={selectedPointIds}
          selectedLineId={selectedLineId}
          currentDate={before.end}
          timeWindow={before}
          aging={aging}
          events={events}
          showFactCards={false}
          mapCenter={mapCenter}
          mapBounds={mapBounds}
          features={features}
        />
      </div>

      <div
        className="map-compare-divider"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        data-testid="map-compare-divider"
      >
        <div
          className="map-compare-handle"
          role="slider"
          tabIndex={0}
          aria-label={t('compare.divider', locale)}
          aria-valuemin={5}
          aria-valuemax={95}
          aria-valuenow={swipe}
          aria-valuetext={tf('compare.dividerValue', locale, { n: swipe })}
          aria-orientation="horizontal"
          onKeyDown={onKeyDown}
          data-testid="map-compare-handle"
        >
          <span aria-hidden="true">&#8249;&#8250;</span>
        </div>
      </div>

      <div className="map-compare-label map-compare-label--before" data-testid="map-compare-label-before">
        <span className="map-compare-label-head">
          <label className="sr-only" htmlFor={selectId}>{t('compare.offset', locale)}</label>
          <select
            id={selectId}
            className="map-compare-offset"
            value={days}
            onChange={(e) => onDays(Number(e.target.value) as CompareOffset)}
            data-testid="map-compare-offset"
          >
            {COMPARE_OFFSETS.map((o) => <option key={o} value={o}>{offsetLabel(o)}</option>)}
          </select>
        </span>
        <span className="map-compare-label-body">
          <span className="map-compare-range">{beforeRange}</span>
          <span className="map-compare-count">{tf('compare.inWindow', locale, { n: counts.before })}</span>
        </span>
      </div>
      <div className="map-compare-label map-compare-label--after" data-testid="map-compare-label-after">
        <span className="map-compare-label-head">
          <span className="map-compare-current">{t('compare.current', locale)}</span>
          <button
            type="button"
            className="map-compare-end"
            onClick={onEnd}
            aria-label={t('compare.end', locale)}
            title={t('compare.end', locale)}
            data-testid="map-compare-end"
          >
            <span aria-hidden="true">&times;</span>
          </button>
        </span>
        <span className="map-compare-label-body">
          <span className="map-compare-range">{afterRange}</span>
          <span className="map-compare-count">{tf('compare.inWindow', locale, { n: counts.after })}</span>
        </span>
      </div>

      <p className="sr-only" role="status">
        {tf('compare.summary', locale, { before: beforeRange, a: counts.before, after: afterRange, b: counts.after })}
      </p>
    </div>
  );
}
