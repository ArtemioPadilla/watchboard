// src/components/islands/mobile/MobileMapTab.tsx
import { useState, useMemo, useCallback, useEffect, useRef, lazy, Suspense } from 'react';
import IntelMap from '../IntelMap';
import { eventGroupColor } from '../../../lib/map-style';
import { eventTypeBadge, eventTypeGroupId } from '../../../lib/ontology/event-types';
import { useLocale } from '../../../i18n/useLocale';
import { t } from '../../../i18n/translations';
import type { MapPoint, MapLine, KpiItem, Meta } from '../../../lib/schemas';
import type { FlatEvent } from '../../../lib/timeline-utils';
import type { MapCategory } from '../../../lib/map-utils';
import IslandErrorBoundary from '../shared/IslandErrorBoundary';
import { firstThumbnail, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';
import type { MapProfile } from '../../../lib/map-profile';

// Lazy-load CesiumGlobe — only imported when user confirms
const CesiumGlobe = lazy(() => import('../CesiumGlobe/CesiumGlobe'));

interface Props {
  mode: '2d' | '3d';
  points: MapPoint[];
  lines: MapLine[];
  events: FlatEvent[];
  categories: MapCategory[];
  kpis: KpiItem[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  /** E5 layers offered on this tracker (registry ids / static layer ids). */
  liveLayers?: string[];
  staticLayers?: string[];
  radioCountryCodes?: string[];
  /** resolveMapProfile(config) (map-profile.ts). */
  mapProfile?: MapProfile;
  trackerSlug: string;
  // Globe-specific props (optional, only needed when globe is enabled)
  meta?: Meta;
  cameraPresets?: Record<string, { lon: number; lat: number; alt: number; pitch: number; heading: number; label?: string }>;
  isHistorical?: boolean;
  endDate?: string;
  clocks?: { label: string; offsetHours: number }[];
}

type GlobeState = 'prompt' | 'loading' | 'loaded' | 'error';

export default function MobileMapTab({
  mode, points, lines, events, categories, kpis,
  mapCenter, mapBounds, trackerSlug, liveLayers, staticLayers, radioCountryCodes, mapProfile,
  meta, cameraPresets, isHistorical, endDate, clocks,
}: Props) {
  const locale = useLocale();
  const topKpis = kpis.slice(0, 5);
  const [globeState, setGlobeState] = useState<GlobeState>('prompt');
  const [cardDismissed, setCardDismissed] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [controlsExpanded, setControlsExpanded] = useState(false);
  // "More" sits on the time bar's top-right corner. It was 90 px from the
  // map's bottom, which since the histogram bar (F4) put it on the latest
  // event card, over that card's close button (audit F5).
  const mapBoxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = mapBoxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const watched = new Set<Element>();
    const set = () => {
      const bar = box.querySelector<HTMLElement>('.utl-bar');
      if (!bar) return;
      if (!watched.has(bar)) { watched.add(bar); ro.observe(bar); }
      const top = bar.getBoundingClientRect().top - box.getBoundingClientRect().top;
      box.style.setProperty('--mtab-bar-top', `${Math.round(top)}px`);
      box.dataset.barTop = '';
    };
    const ro = new ResizeObserver(set);
    ro.observe(box);
    // IntelMap mounts its bar after the map's first render.
    const mo = new MutationObserver(set);
    mo.observe(box, { childList: true, subtree: true });
    set();
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [mode]);

  const toggleLegend = useCallback(() => setLegendOpen(prev => !prev), []);
  const toggleControls = useCallback(() => setControlsExpanded(prev => !prev), []);

  // Latest event for floating card (#6)
  const latestEvent = useMemo(() => {
    if (!events.length) return null;
    return events.slice().sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate))[0];
  }, [events]);

  const handleLoadGlobe = () => {
    setGlobeState('loading');
  };

  const handleGlobeError = () => {
    setGlobeState('error');
  };

  return (
    <div className="mtab-map-tab">
      {topKpis.length > 0 && (
        <div className="mtab-kpi-row" role="group" aria-label={t('mobile.keyIndicators', locale)}>
          {topKpis.map(kpi => (
            <span key={kpi.id} className={`mtab-kpi ${kpi.color}`}>
              <span className="mtab-kpi-val">{kpi.value}</span>
              {' '}
              {kpi.label}
            </span>
          ))}
        </div>
      )}

      {meta?.heroHeadline && (
        <div className="mtab-headline-bar">{meta.heroHeadline}</div>
      )}

      {mode === '2d' ? (
        <div ref={mapBoxRef} className={`mtab-map-container${legendOpen ? ' mtab-legend-active' : ''}${controlsExpanded ? ' mtab-controls-expanded' : ''}`}>
          <button
            className="mtab-legend-toggle"
            onClick={toggleLegend}
            aria-expanded={legendOpen}
          >
            <span aria-hidden="true">{legendOpen ? '\u2715' : '\u2630'}</span> {t('mobile.layers', locale)}
          </button>
          <button
            className="mtab-timeline-expand"
            onClick={toggleControls}
            aria-expanded={controlsExpanded}
            aria-label={t(controlsExpanded ? 'mobile.lessLabel' : 'mobile.moreLabel', locale)}
          >
            <span aria-hidden="true">{controlsExpanded ? '\u25B2' : '\u25BC'}</span> {t(controlsExpanded ? 'mobile.less' : 'mobile.more', locale)}
          </button>
          <IntelMap
            points={points}
            lines={lines}
            events={events}
            categories={categories}
            mapCenter={mapCenter}
            mapBounds={mapBounds}
            trackerSlug={trackerSlug}
            liveLayers={liveLayers}
            staticLayers={staticLayers}
            radioCountryCodes={radioCountryCodes}
            mapProfile={mapProfile}
            isHistorical={isHistorical}
            endDate={endDate}
          />
        </div>
      ) : (
        <div className="mtab-3d-container" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {globeState === 'prompt' && (
            <div className="mtab-3d-placeholder">
              <div className="mtab-3d-icon">🌍</div>
              <p className="mtab-3d-title">{t('mobile.globeTitle', locale)}</p>
              <p className="mtab-3d-hint">{t('mobile.globeHint', locale)}</p>
              <p className="mtab-3d-size">{t('mobile.globeSize', locale)}</p>
              <button type="button" className="mtab-3d-load-btn" onClick={handleLoadGlobe}>
                {t('mobile.loadGlobe', locale)}
              </button>
            </div>
          )}

          {(globeState === 'loading' || globeState === 'loaded') && meta && (
            <IslandErrorBoundary fallback={null} onError={handleGlobeError}>
              <Suspense
                fallback={
                  <div className="mtab-3d-placeholder">
                    <div className="mtab-3d-spinner" />
                    <p className="mtab-3d-title">{t('mobile.loadingGlobe', locale)}</p>
                    <p className="mtab-3d-hint">{t('mobile.loadingGlobeHint', locale)}</p>
                  </div>
                }
              >
                <div style={{ flex: 1, position: 'relative' }}>
                  <CesiumGlobe
                    points={points}
                    lines={lines}
                    kpis={kpis}
                    meta={meta}
                    events={events}
                    cameraPresets={cameraPresets}
                    categories={categories}
                    mapCenter={mapCenter}
                    isHistorical={isHistorical}
                    endDate={endDate}
                    clocks={clocks}
                    trackerSlug={trackerSlug}
                    mapProfile={mapProfile}
                  />
                </div>
              </Suspense>
            </IslandErrorBoundary>
          )}

          {globeState === 'error' && (
            <div className="mtab-3d-placeholder">
              <p className="mtab-3d-title">{t('mobile.globeFailed', locale)}</p>
              <p className="mtab-3d-hint">{t('mobile.globeFailedHint', locale)}</p>
              <button type="button" className="mtab-3d-load-btn" onClick={handleLoadGlobe}>
                {t('mobile.retry', locale)}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Floating latest event card (#6) */}
      {latestEvent && !cardDismissed && (
        <MapEventCard event={latestEvent} onDismiss={() => setCardDismissed(true)} />
      )}
    </div>
  );
}

function MapEventCard({ event, onDismiss }: { event: FlatEvent; onDismiss: () => void }) {
  const locale = useLocale();
  const badge = eventTypeBadge(event.type, locale);
  const thumb = firstThumbnail(event.media, { width: SMALL_THUMB_WIDTH })?.thumbnail;
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="mtab-map-event-card">
      {thumb && !imgFailed ? (
        <img
          className="mtab-map-event-thumb"
          src={thumb}
          alt=""
          width={48}
          height={48}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <div className="mtab-map-event-dot" style={{ background: eventGroupColor(eventTypeGroupId(event.type)) }} />
      )}
      <div className="mtab-map-event-body">
        <div className="mtab-map-event-type" title={badge.title} data-type-id={badge.id}>{badge.text}</div>
        <div className="mtab-map-event-title">{event.title}</div>
      </div>
      <button
        className="mtab-map-event-dismiss"
        onClick={onDismiss}
        aria-label={t('mobile.dismiss', locale)}
      >
        ✕
      </button>
    </div>
  );
}
