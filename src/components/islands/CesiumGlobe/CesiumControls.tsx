import { useState, useRef, useEffect, useId, type CSSProperties, type ReactNode } from 'react';
import { t, type TranslationKey } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { VisualMode } from './cesium-shaders';
import type { OrbitMode } from './useCesiumCamera';
import { SAT_GROUPS, type SatGroupCounts } from './useSatellites';
import type { VectorToggles } from './useMissionVectors';
import ShareViewButton from '../shared/ShareViewButton';
import SourceStatusSummary, { SourceStatusChip, type SourceStatusItem } from '../shared/SourceStatusChip';
import { groupLayers, layerOrigin, type LayerOrigin } from '../../../lib/layer-groups';
import { groupByFamily } from '../../../lib/map-style';
import { LayerGroupHeading, useLayerInfo } from '../shared/LayerInfo';
import CategoryMark from '../shared/CategoryMark';
import LayerRow from '../shared/LayerRow';
import { GLOBE_LAYER_COLORS, LAYER_COLORS, MARK_LIGHT, REFERENCE_LAYER_COLOR, SHIP_COLORS, VECTOR_COLORS } from '../../../lib/layer-colors';
import { ORBIT_MODES, VECTORS, VISUAL_MODES, visualModeName } from './globe-choices';

type ToggleKey = keyof Props['layers'];

interface Props {
  activeFilters: Set<string>;
  onToggleFilter: (cat: string) => void;
  pointCounts: Record<string, number>;
  /** Some place was read from a headline: its hollow mark is explained. */
  anyApprox?: boolean;
  onCameraPreset: (key: string) => void;
  visualMode: VisualMode;
  onVisualMode: (mode: VisualMode) => void;
  layers: {
    satellites: boolean; flights: boolean; quakes: boolean; weather: boolean;
    nfz: boolean; ships: boolean; gpsJam: boolean; internetBlackout: boolean; groundTruth: boolean;
  };
  onToggleLayer: (layer: 'satellites' | 'flights' | 'quakes' | 'weather' | 'nfz' | 'ships' | 'gpsJam' | 'internetBlackout' | 'groundTruth') => void;
  /** Returns the shareable URL for the current view (E1). */
  onShareView?: () => string;
  /** Bumped by the `S` shortcut to copy without clicking. */
  shareTrigger?: number;
  /** Live-layer statuses (E2). */
  sources?: SourceStatusItem[];
  /** Layer ids offered to this tracker (live-layers.ts scope). */
  scopedLayerIds?: string[];
  /** Globe toggles this tracker's map profile offers (map-profile.ts offeredGlobeLayers). */
  offeredLayers?: ReadonlySet<string>;
  /** FLIR / NVG / CRT looks; off in the neutral and space profiles. */
  sensorLooks?: boolean;
  /** E5 layers (frontline / GDACS / static GeoJSON) offered on this tracker. */
  extraLayers?: { id: string; label: string; count: number; on: boolean; snapshotDate?: string }[];
  onToggleExtraLayer?: (id: string) => void;
  satGroupCounts?: SatGroupCounts;
  showFov?: boolean;
  onToggleFov?: () => void;
  fovCount?: number;
  aisApiKey?: string;
  onAisApiKeyChange?: (key: string) => void;
  showHud?: boolean;
  onToggleHud?: () => void;
  /** HUD coordinates (MGRS, lat/lon, altitude, sun), hidden by default (audit F3). */
  showCoords?: boolean;
  onToggleCoords?: () => void;
  orbitMode?: OrbitMode;
  onOrbitMode?: (mode: OrbitMode) => void;
  cameraPresets?: Record<string, { lon: number; lat: number; alt: number; pitch: number; heading: number; label?: string }>;
  categories?: { id: string; label: string; color: string }[];
  tourActive?: boolean;
  onToggleTour?: () => void;
  vectorToggles?: VectorToggles;
  onToggleVector?: (key: keyof VectorToggles) => void;
}

type ToolbarSection = 'filters' | 'camera' | 'visual' | 'layers' | 'vectors';

export default function CesiumControls({
  activeFilters,
  onToggleFilter,
  pointCounts,
  anyApprox,
  onCameraPreset,
  visualMode,
  onVisualMode,
  layers,
  onToggleLayer,
  satGroupCounts,
  showFov,
  onToggleFov,
  fovCount,
  aisApiKey,
  onAisApiKeyChange,
  showHud,
  onToggleHud,
  showCoords = false,
  onToggleCoords,
  orbitMode,
  onOrbitMode,
  cameraPresets = {},
  categories = [],
  tourActive,
  onToggleTour,
  vectorToggles,
  onToggleVector,
  onShareView,
  shareTrigger,
  sources = [],
  scopedLayerIds,
  offeredLayers,
  sensorLooks = true,
  extraLayers = [],
  onToggleExtraLayer,
}: Props) {
  const inScope = (id: string) => !scopedLayerIds || scopedLayerIds.includes(id);
  const offers = (key: string) => !offeredLayers || offeredLayers.has(key);
  const chipFor = (id: string) => { const it = sources.find(x => x.id === id); return it ? <SourceStatusChip item={it} compact /> : null; };
  const [activeSection, setActiveSection] = useState<ToolbarSection | null>(null);
  const [aisKeyDraft, setAisKeyDraft] = useState('');
  const hasAisKey = !!aisApiKey;
  const locale = useLocale();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const info = useLayerInfo();
  const uid = useId();

  useEffect(() => {
    if (!activeSection) return;
    const handler = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setActiveSection(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [activeSection]);

  const toggle = (s: ToolbarSection) => setActiveSection(prev => prev === s ? null : s);

  // CesiumGlobe passes the tracker's categories plus "Other" when the data
  // uses one it did not declare (map-style.ts filterCategories).
  const filterCats = categories;
  const familyGroups = groupByFamily(filterCats);

  const renderFilters = () => (
    <div className="globe-toolbar-flyout wb-panel">
      <h2 className="globe-panel-title">{t('globe.filters', locale)}</h2>
      {familyGroups.map(g => (
        <div key={g.family} className="map-layers-group" role="group" aria-labelledby={familyGroups.length > 1 ? `${uid}-family-${g.family}` : undefined} data-family={g.family === 'other' ? 'place' : g.family}>
          {familyGroups.length > 1 && (
            <div className="map-layers-group-title" id={`${uid}-family-${g.family}`}>{t(`family.${g.family}`, locale)}</div>
          )}
          {g.cats.map(c => (
            <button
              key={c.id}
              type="button"
              className={`map-layer-item${activeFilters.has(c.id) ? ' active' : ''}`}
              onClick={() => onToggleFilter(c.id)}
              aria-pressed={activeFilters.has(c.id)}
              data-cat={c.id}
            >
              <CategoryMark family={g.family === 'other' ? 'place' : g.family} color={c.color} on={activeFilters.has(c.id)} />
              <span className="map-layer-text">{c.label}</span>
              {activeFilters.has(c.id) && pointCounts[c.id] > 0 && (
                <span className="map-layer-count">{pointCounts[c.id]}</span>
              )}
            </button>
          ))}
        </div>
      ))}
      {anyApprox && <p className="map-key-line">{t('map.approxKey', locale)}</p>}
    </div>
  );

  const renderCamera = () => (
    <div className="globe-toolbar-flyout wb-panel">
      <h2 className="globe-panel-title">{t('globe.cameraView', locale)}</h2>
      <div className="globe-choices">
        {Object.entries(cameraPresets).map(([key, preset]) => (
          <button key={key} type="button" className="wb-pill" onClick={() => { onCameraPreset(key); setActiveSection(null); }}>
            {preset.label || key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
          </button>
        ))}
      </div>
      {onOrbitMode && (
        <>
          <h3 className="globe-panel-sub">{t('globe.orbitMode', locale)}</h3>
          <div className="globe-choices">
            {ORBIT_MODES.map(m => (
              <button key={m.id} type="button" className="wb-pill" onClick={() => onOrbitMode(m.id)} aria-pressed={orbitMode === m.id}>
                {t(m.label, locale)}
              </button>
            ))}
          </div>
        </>
      )}
      {(onToggleHud || onToggleCoords) && (
        <>
          <h3 className="globe-panel-sub">{t('globe.onScreen', locale)}</h3>
          <div className="globe-choices">
            {onToggleHud && (
              <button type="button" className="wb-pill" onClick={onToggleHud} aria-pressed={!!showHud}>
                {t('globe.hudLabel', locale)}
              </button>
            )}
            {onToggleCoords && (
              <button type="button" className="wb-pill" onClick={onToggleCoords} aria-pressed={showCoords} data-testid="globe-coords-toggle">
                {t('globe.coordsLabel', locale)}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );

  const renderVisual = () => (
    <div className="globe-toolbar-flyout wb-panel">
      <h2 className="globe-panel-title">{t('globe.visualMode', locale)}</h2>
      <div className="globe-choices">
        {VISUAL_MODES.map(m => (
          <button key={m.id} type="button" className="wb-pill" onClick={() => onVisualMode(m.id)} aria-pressed={visualMode === m.id}>
            {visualModeName(m.id, locale)}
          </button>
        ))}
      </div>
    </div>
  );

  const layerRow = (key: string, name: string, on: boolean, onToggle: () => void, opts: { chipId?: string; count?: number; origin?: LayerOrigin; color?: string; more?: ReactNode } = {}) => (
    <LayerRow
      key={key}
      id={key}
      name={name}
      color={opts.color ?? GLOBE_LAYER_COLORS[key] ?? REFERENCE_LAYER_COLOR}
      on={on}
      onToggle={onToggle}
      count={opts.count}
      origin={opts.origin ?? layerOrigin(key)}
      infoOpen={info.open === key}
      onInfo={() => info.toggle(key)}
      chip={opts.chipId ? chipFor(opts.chipId) : undefined}
    >
      {on ? opts.more : undefined}
    </LayerRow>
  );
  const ownRow = (key: ToggleKey, label: TranslationKey, opts?: Parameters<typeof layerRow>[4]) =>
    ({ key, node: layerRow(key, t(label, locale), layers[key], () => onToggleLayer(key), opts) });
  const mapKey = (color: string, text: string) => (
    <span key={text} className="map-key" style={{ '--key': color } as CSSProperties}>{text}</span>
  );

  // Every layer the globe offers this tracker, in panel order; groupLayers
  // then splits them into "from this tracker", "live" and "reference".
  const layerRows: { key: string; node: ReactNode }[] = [];
  if (offers('groundTruth')) layerRows.push(ownRow('groundTruth', 'globe.factCards'));
  if (offers('nfz') && inScope('nfz')) layerRows.push(ownRow('nfz', 'globe.airspaceClosures'));
  if (offers('gpsJam') && inScope('gps-jamming')) layerRows.push(ownRow('gpsJam', 'globe.gpsJamming'));
  if (offers('internetBlackout') && inScope('internet-blackouts')) layerRows.push(ownRow('internetBlackout', 'globe.internetBlackout'));
  if (offers('satellites')) layerRows.push(ownRow('satellites', 'globe.satellites', { chipId: 'satellites', more: (
    <>
      {SAT_GROUPS.map(g => mapKey(g.color, `${g.label}${satGroupCounts?.[g.group] ? ` ${satGroupCounts[g.group]}` : ''}`))}
      {onToggleFov && (
        <button
          type="button"
          className="wb-pill"
          onClick={onToggleFov}
          aria-pressed={!!showFov}
          title={showFov ? t('globe.hideFov', locale) : t('globe.showFov', locale)}
        >
          {t('globe.sensorFov', locale)}
          {showFov && fovCount != null && fovCount > 0 && <span className="wb-count">{fovCount}</span>}
        </button>
      )}
    </>
  ) }));
  if (offers('flights')) layerRows.push(ownRow('flights', 'globe.flights', { chipId: 'flights', more: (
    <>
      {mapKey(LAYER_COLORS.flights, t('globe.civilian', locale))}
      {mapKey(LAYER_COLORS.militaryFlights, t('globe.military', locale))}
    </>
  ) }));
  if (offers('ships')) layerRows.push(ownRow('ships', 'globe.shipsAis', { more: (
    <>
      {mapKey(SHIP_COLORS.underway, t('globe.underway', locale))}
      {mapKey(SHIP_COLORS.anchored, t('globe.anchored', locale))}
      {!hasAisKey ? (
        <div className="globe-key-form">
          <input
            type="password"
            autoComplete="off"
            aria-label={t('globe.aisKeyLabel', locale)}
            placeholder={t('globe.aisKeyLabel', locale)}
            value={aisKeyDraft}
            onChange={e => setAisKeyDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && aisKeyDraft.trim()) {
                onAisApiKeyChange?.(aisKeyDraft.trim());
              }
            }}
          />
          <button
            type="button"
            className="wb-pill"
            onClick={() => {
              if (aisKeyDraft.trim()) onAisApiKeyChange?.(aisKeyDraft.trim());
            }}
            disabled={!aisKeyDraft.trim()}
          >
            {t('globe.connect', locale)}
          </button>
          <p>
            {t('globe.aisKeyHint', locale)} <a href="https://aisstream.io" target="_blank" rel="noopener noreferrer">aisstream.io</a>
          </p>
        </div>
      ) : (
        <div className="globe-key-form">
          {t('globe.aisConnected', locale)}
          <button
            type="button"
            className="wb-pill"
            onClick={() => onAisApiKeyChange?.('')}
            title={t('globe.disconnectAis', locale)}
            aria-label={t('globe.disconnectAis', locale)}
          >
            <span aria-hidden="true">&#x2715;</span>
          </button>
        </div>
      )}
    </>
  ) }));
  layerRows.push(ownRow('quakes', 'globe.seismic', { chipId: 'earthquakes' }));
  layerRows.push(ownRow('weather', 'globe.weather', { chipId: 'weather', more: (
    <>
      {mapKey(MARK_LIGHT, t('globe.cloud', locale))}
      {mapKey(LAYER_COLORS.weather, t('globe.wind', locale))}
    </>
  ) }));
  for (const l of extraLayers) {
    const name = l.label.startsWith('layers.') ? t(l.label as TranslationKey, locale) : l.label;
    layerRows.push({ key: l.id, node: layerRow(l.id, name, l.on, () => onToggleExtraLayer?.(l.id), {
      chipId: l.id,
      count: l.count,
      origin: layerOrigin(l.id, l.snapshotDate),
      color: (LAYER_COLORS as Record<string, string>)[l.id] ?? REFERENCE_LAYER_COLOR,
    }) });
  }

  const renderLayers = () => (
    <div className="globe-toolbar-flyout wb-panel">
      <h2 className="globe-panel-title">{t('globe.intelLayers', locale)}</h2>
      {sources.length > 0 && <SourceStatusSummary items={sources} className="globe-sources" />}
      {groupLayers(layerRows, r => r.key).map(g => (
        <div key={g.group} className="map-layers-group" role="group" aria-labelledby={`${uid}-group-${g.group}`} data-group={g.group}>
          <LayerGroupHeading group={g.group} id={`${uid}-group-${g.group}`} className="map-layers-group-title" />
          {g.rows.map(r => r.node)}
        </div>
      ))}
    </div>
  );

  const renderVectors = () => (
    <div className="globe-toolbar-flyout wb-panel">
      <h2 className="globe-panel-title">{t('globe.vectors', locale)}</h2>
      {vectorToggles && VECTORS.map(v => (
        <button
          key={v.key}
          type="button"
          className={`map-layer-item${vectorToggles[v.key] ? ' active' : ''}`}
          onClick={() => onToggleVector?.(v.key)}
          aria-pressed={vectorToggles[v.key]}
        >
          <span className="map-layer-dot" style={{ background: vectorToggles[v.key] ? VECTOR_COLORS[v.key] : 'transparent', borderColor: VECTOR_COLORS[v.key] }} />
          <span className="map-layer-text">{t(v.label, locale)}</span>
        </button>
      ))}
    </div>
  );

  // "HUD" names the military overlay; a neutral tracker has none (plan F5).
  const cameraLabel = t(onToggleHud ? 'globe.cameraAndHud' : 'globe.cameraView', locale);

  const sections = {
    filters: renderFilters,
    camera: renderCamera,
    visual: renderVisual,
    layers: renderLayers,
    vectors: renderVectors,
  } as const;

  return (
    <div className="globe-toolbar" ref={toolbarRef}>
      <div className="globe-toolbar-icons">
        <button
          type="button"
          className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon"
          onClick={() => toggle('filters')}
          title={t('globe.filters', locale)}
          aria-label={t('globe.filters', locale)}
          aria-expanded={activeSection === 'filters'}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M1 2h14l-5 6v5l-4 2V8z" fill="currentColor"/></svg>
        </button>
        <button
          type="button"
          className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon"
          onClick={() => toggle('camera')}
          title={cameraLabel}
          aria-label={cameraLabel}
          aria-expanded={activeSection === 'camera'}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 4h3l1-2h4l1 2h3v9H2zm6 2a3 3 0 100 6 3 3 0 000-6z" fill="currentColor"/></svg>
        </button>
        {sensorLooks && (
        <button
          type="button"
          className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon"
          onClick={() => toggle('visual')}
          title={t('globe.visualMode', locale)}
          aria-label={t('globe.visualMode', locale)}
          aria-expanded={activeSection === 'visual'}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3C4 3 1 8 1 8s3 5 7 5 7-5 7-5-3-5-7-5zm0 8a3 3 0 110-6 3 3 0 010 6z" fill="currentColor"/></svg>
        </button>
        )}
        <button
          type="button"
          className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon"
          onClick={() => toggle('layers')}
          title={t('globe.intelLayers', locale)}
          aria-label={t('globe.intelLayers', locale)}
          aria-expanded={activeSection === 'layers'}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1L1 5l7 4 7-4zM1 8l7 4 7-4M1 11l7 4 7-4" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
        </button>
        {onShareView && (
          <ShareViewButton buildUrl={onShareView} trigger={shareTrigger} compact className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon" />
        )}
        {onToggleTour && (
          <button
            type="button"
            className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon"
            onClick={onToggleTour}
            title={tourActive ? t('globe.endTour', locale) : t('globe.tour', locale)}
            aria-label={t('globe.tour', locale)}
            aria-pressed={!!tourActive}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <rect x="1" y="3" width="14" height="10" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3"/>
              <polygon points="6,6 6,10 11,8" fill="currentColor"/>
            </svg>
          </button>
        )}
        {vectorToggles && onToggleVector && (
          <button
            type="button"
            className="globe-toolbar-icon wb-pill wb-pill--over wb-pill--icon"
            onClick={() => toggle('vectors')}
            title={t('globe.physicsVectors', locale)}
            aria-label={t('globe.physicsVectors', locale)}
            aria-expanded={activeSection === 'vectors'}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 14L13 3M7 3h6v6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
        )}
      </div>
      {activeSection && sections[activeSection]()}
    </div>
  );
}
