import { useState, useRef, useEffect, useId, type ReactNode } from 'react';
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
import { LayerDate, LayerGroupHeading, LayerInfoButton, LayerInfoNote, useLayerInfo } from '../shared/LayerInfo';

type ToggleKey = keyof Props['layers'];

interface Props {
  activeFilters: Set<string>;
  onToggleFilter: (cat: string) => void;
  pointCounts: Record<string, number>;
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
  cinematicMode?: boolean;
  onToggleCinematic?: () => void;
  vectorToggles?: VectorToggles;
  onToggleVector?: (key: keyof VectorToggles) => void;
}

type ToolbarSection = 'filters' | 'camera' | 'visual' | 'layers' | 'vectors';

const VISUAL_MODES: { id: VisualMode; label: string }[] = [
  { id: 'normal', label: 'globe.standard' },
  { id: 'crt', label: 'CRT' },
  { id: 'nvg', label: 'globe.nightVision' },
  { id: 'thermal', label: 'FLIR' },
  { id: 'panoptic', label: 'globe.panoptic' },
];

const ORBIT_MODES: { id: OrbitMode; label: string }[] = [
  { id: 'off', label: 'globe.orbitOff' },
  { id: 'flat', label: 'globe.orbitFlat' },
  { id: 'spiral_in', label: 'globe.orbitSpiralIn' },
  { id: 'spiral_out', label: 'globe.orbitSpiralOut' },
];

export default function CesiumControls({
  activeFilters,
  onToggleFilter,
  pointCounts,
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
  cinematicMode,
  onToggleCinematic,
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
    <div className="globe-toolbar-flyout">
      <div className="globe-control-label">{t('globe.filters', locale)}</div>
      {familyGroups.map(g => (
        <div key={g.family} className="globe-family-group" role="group" aria-labelledby={familyGroups.length > 1 ? `${uid}-family-${g.family}` : undefined} data-family={g.family}>
          {familyGroups.length > 1 && (
            <div className="globe-family-title" id={`${uid}-family-${g.family}`}>{t(`family.${g.family}` as TranslationKey, locale)}</div>
          )}
          {g.cats.map(c => (
            <button
              key={c.id}
              className={`globe-filter${activeFilters.has(c.id) ? ' active' : ''}`}
              onClick={() => onToggleFilter(c.id)}
              aria-pressed={activeFilters.has(c.id)}
              data-cat={c.id}
            >
              <span className="globe-fdot" style={{ background: c.color }} />
              {c.label}
              {activeFilters.has(c.id) && pointCounts[c.id] > 0 && (
                <span className="globe-filter-count">{pointCounts[c.id]}</span>
              )}
            </button>
          ))}
        </div>
      ))}
    </div>
  );

  const renderCamera = () => (
    <div className="globe-toolbar-flyout">
      <div className="globe-control-label">{t('globe.cameraPresets', locale)}</div>
      <div className="globe-preset-grid">
        {Object.entries(cameraPresets).map(([key, preset]) => (
          <button key={key} className="globe-preset-btn" onClick={() => { onCameraPreset(key); setActiveSection(null); }}>
            {preset.label || key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
          </button>
        ))}
      </div>
      {onOrbitMode && (
        <>
          <div className="globe-control-label" style={{ marginTop: '8px' }}>{t('globe.orbitMode', locale)}</div>
          <div className="globe-mode-row">
            {ORBIT_MODES.map(m => (
              <button
                key={m.id}
                className={`globe-mode-btn${orbitMode === m.id ? ' active' : ''}`}
                onClick={() => onOrbitMode(m.id)}
              >
                {t(m.label as any, locale)}
              </button>
            ))}
          </div>
        </>
      )}
      {onToggleHud && (
        <>
          <div className="globe-control-label" style={{ marginTop: '8px' }}>{t('globe.hudLabel', locale)}</div>
          <button
            className={`globe-filter${showHud ? ' active' : ''}`}
            onClick={onToggleHud}
            aria-pressed={showHud}
          >
            <span className="globe-fdot" style={{ background: showHud ? '#00ff88' : '#555' }} />
            {showHud ? t('globe.hudVisible', locale) : t('globe.hudHidden', locale)}
          </button>
        </>
      )}
      {onToggleCoords && (
        <>
          <div className="globe-control-label" style={{ marginTop: '8px' }}>{t('globe.coordsLabel', locale)}</div>
          <button
            className={`globe-filter${showCoords ? ' active' : ''}`}
            onClick={onToggleCoords}
            aria-pressed={showCoords}
            data-testid="globe-coords-toggle"
          >
            <span className="globe-fdot" style={{ background: showCoords ? '#00ff88' : '#555' }} />
            {showCoords ? t('globe.coordsShown', locale) : t('globe.coordsHidden', locale)}
          </button>
        </>
      )}
    </div>
  );

  const renderVisual = () => (
    <div className="globe-toolbar-flyout">
      <div className="globe-control-label">{t('globe.visualMode', locale)}</div>
      <div className="globe-mode-row">
        {VISUAL_MODES.map(m => (
          <button
            key={m.id}
            className={`globe-mode-btn${visualMode === m.id ? ' active' : ''}`}
            onClick={() => onVisualMode(m.id)}
          >
            {t(m.label as any, locale)}
          </button>
        ))}
      </div>
    </div>
  );

  const layerRow = (key: string, name: string, origin: LayerOrigin | undefined, button: ReactNode, more?: ReactNode) => {
    const noteId = `${uid}-info-${key}`;
    const open = info.open === key;
    return (
      <div key={key} className="globe-layer-row" data-row={key}>
        <div className="globe-layer-line">
          {button}
          {origin && <LayerInfoButton name={name} open={open} onToggle={() => info.toggle(key)} controls={noteId} />}
        </div>
        {open && origin && <LayerInfoNote id={noteId} origin={origin} />}
        {more}
      </div>
    );
  };

  const layerButton = (key: ToggleKey, label: string, color: string, chipId?: string) => (
    <button
      className={`globe-filter${layers[key] ? ' active' : ''}`}
      onClick={() => onToggleLayer(key)}
      aria-pressed={layers[key]}
      data-layer={key}
    >
      {chipId && chipFor(chipId)}
      <span className="globe-fdot" style={{ background: color }} />
      {label}
      <LayerDate origin={layerOrigin(key)} className="globe-layer-date" />
    </button>
  );

  // Every layer the globe offers this tracker, in panel order; groupLayers
  // then splits them into "from this tracker", "live" and "reference".
  const layerRows: { key: string; node: ReactNode }[] = [];
  if (offers('groundTruth')) layerRows.push({ key: 'groundTruth', node: layerRow('groundTruth', t('globe.factCards', locale), layerOrigin('groundTruth'), layerButton('groundTruth', t('globe.factCards', locale), '#ffaa00')) });
  if (offers('nfz') && inScope('nfz')) layerRows.push({ key: 'nfz', node: layerRow('nfz', t('globe.airspaceClosures', locale), layerOrigin('nfz'), layerButton('nfz', t('globe.airspaceClosures', locale), '#e74c3c')) });
  if (offers('gpsJam') && inScope('gps-jamming')) layerRows.push({ key: 'gpsJam', node: layerRow('gpsJam', t('globe.gpsJamming', locale), layerOrigin('gpsJam'), layerButton('gpsJam', t('globe.gpsJamming', locale), '#ff2244')) });
  if (offers('internetBlackout') && inScope('internet-blackouts')) layerRows.push({ key: 'internetBlackout', node: layerRow('internetBlackout', t('globe.internetBlackout', locale), layerOrigin('internetBlackout'), layerButton('internetBlackout', t('globe.internetBlackout', locale), '#ff6644')) });
  if (offers('satellites')) layerRows.push({ key: 'satellites', node: layerRow('satellites', t('globe.satellites', locale), layerOrigin('satellites'), layerButton('satellites', t('globe.satellites', locale), '#00ffcc', 'satellites'), (<>
      {layers.satellites && (
        <>
          <div className="globe-sublabel globe-sublabel-wrap">
            {SAT_GROUPS.map(g => {
              const cnt = satGroupCounts?.[g.group] ?? 0;
              return (
                <span key={g.group} style={{ color: g.color }}>
                  &#9679; {g.label}{cnt > 0 ? ` (${cnt})` : ''}
                </span>
              );
            })}
          </div>
          {onToggleFov && (
            <button
              className={`globe-filter globe-fov-toggle${showFov ? ' active' : ''}`}
              onClick={onToggleFov}
              aria-pressed={showFov}
              title={showFov ? t('globe.hideFov', locale) : t('globe.showFov', locale)}
            >
              <span className="globe-fdot" style={{ background: showFov ? '#ff8844' : '#555' }} />
              {t('globe.sensorFov', locale)}
              {showFov && fovCount != null && fovCount > 0 && (
                <span className="globe-filter-count">{fovCount}</span>
              )}
            </button>
          )}
        </>
      )}
    </>)) });
  if (offers('flights')) layerRows.push({ key: 'flights', node: layerRow('flights', t('globe.flights', locale), layerOrigin('flights'), layerButton('flights', t('globe.flights', locale), '#00aaff', 'flights'), (<>
      {layers.flights && (
        <div className="globe-sublabel">
          <span style={{ color: '#00aaff' }}>&#9679; {t('globe.civilian', locale)}</span>{' '}
          <span style={{ color: '#ffdd00' }}>&#9679; {t('globe.military', locale)}</span>
        </div>
      )}
    </>)) });
  if (offers('ships')) layerRows.push({ key: 'ships', node: layerRow('ships', t('globe.shipsAis', locale), layerOrigin('ships'), layerButton('ships', t('globe.shipsAis', locale), '#00ddaa'), (<>
      {layers.ships && (
        <>
          <div className="globe-sublabel">
            <span style={{ color: '#00ddaa' }}>&#9679; {t('globe.underway', locale)}</span>{' '}
            <span style={{ color: '#888888' }}>&#9679; {t('globe.anchored', locale)}</span>
          </div>
          {!hasAisKey ? (
            <div className="globe-ais-key-input">
              <input
                type="password"
                autoComplete="off"
                aria-label="AISStream.io API key"
                placeholder="AISStream.io API key"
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
                className="globe-ais-key-save"
                onClick={() => {
                  if (aisKeyDraft.trim()) onAisApiKeyChange?.(aisKeyDraft.trim());
                }}
                disabled={!aisKeyDraft.trim()}
              >
                {t('globe.connect', locale)}
              </button>
              <div className="globe-ais-key-hint">
                {t('globe.aisKeyHint', locale)} <a href="https://aisstream.io" target="_blank" rel="noopener noreferrer">aisstream.io</a>
              </div>
            </div>
          ) : (
            <div className="globe-sublabel" style={{ gap: '6px' }}>
              <span style={{ color: '#00ddaa' }}>{t('globe.aisConnected', locale)}</span>
              <button
                type="button"
                className="globe-ais-key-clear"
                onClick={() => onAisApiKeyChange?.('')}
                title={t('globe.disconnectAis', locale)}
                aria-label={t('globe.disconnectAis', locale)}
              >
                <span aria-hidden="true">&#x2715;</span>
              </button>
            </div>
          )}
        </>
      )}
    </>)) });
  layerRows.push({ key: 'quakes', node: layerRow('quakes', t('globe.seismic', locale), layerOrigin('quakes'), layerButton('quakes', t('globe.seismic', locale), '#ff6644', 'earthquakes')) });
  layerRows.push({ key: 'weather', node: layerRow('weather', t('globe.weather', locale), layerOrigin('weather'), layerButton('weather', t('globe.weather', locale), '#88ccff', 'weather'), (<>
      {layers.weather && (
        <div className="globe-sublabel">
          <span style={{ color: '#ffffff' }}>&#9679; {t('globe.cloud', locale)}</span>{' '}
          <span style={{ color: '#88ccff' }}>&#9679; {t('globe.wind', locale)}</span>
        </div>
      )}
    </>)) });
  for (const l of extraLayers) {
    const name = l.label.startsWith('layers.') ? t(l.label as TranslationKey, locale) : l.label;
    const origin = layerOrigin(l.id, l.snapshotDate);
    layerRows.push({ key: l.id, node: layerRow(l.id, name, origin, (
      <button
        className={`globe-filter${l.on ? ' active' : ''}`}
        onClick={() => onToggleExtraLayer?.(l.id)}
        aria-pressed={l.on}
        data-layer={l.id}
      >
        {chipFor(l.id)}
        <span className="globe-fdot" style={{ background: l.id === 'gdacs-alerts' ? '#ff9100' : l.id === 'deepstate-frontline' ? '#c62828' : '#4fc3f7' }} />
        {name}
        <LayerDate origin={origin} className="globe-layer-date" />
        {l.on && l.count > 0 && <span className="globe-filter-count">{l.count}</span>}
      </button>
    )) });
  }

  const renderLayers = () => (
    <div className="globe-toolbar-flyout globe-layers-flyout">
      <div className="globe-control-label">{t('globe.intelLayers', locale)}</div>
      {sources.length > 0 && <SourceStatusSummary items={sources} className="globe-sources" />}
      {groupLayers(layerRows, r => r.key).map(g => (
        <div key={g.group} className="globe-layer-group" role="group" aria-labelledby={`${uid}-group-${g.group}`} data-group={g.group}>
          <LayerGroupHeading group={g.group} id={`${uid}-group-${g.group}`} className="globe-layer-group-title" />
          {g.rows.map(r => r.node)}
        </div>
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
  } as const;

  return (
    <div className="globe-toolbar" ref={toolbarRef}>
      <div className="globe-toolbar-icons">
        <button
          type="button"
          className={`globe-toolbar-icon${activeSection === 'filters' ? ' active' : ''}`}
          onClick={() => toggle('filters')}
          title={t('globe.filters', locale)}
          aria-label={t('globe.filters', locale)}
          aria-expanded={activeSection === 'filters'}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M1 2h14l-5 6v5l-4 2V8z" fill="currentColor"/></svg>
        </button>
        <button
          type="button"
          className={`globe-toolbar-icon${activeSection === 'camera' ? ' active' : ''}`}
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
          className={`globe-toolbar-icon${activeSection === 'visual' ? ' active' : ''}`}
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
          className={`globe-toolbar-icon${activeSection === 'layers' ? ' active' : ''}`}
          onClick={() => toggle('layers')}
          title={t('globe.intelLayers', locale)}
          aria-label={t('globe.intelLayers', locale)}
          aria-expanded={activeSection === 'layers'}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1L1 5l7 4 7-4zM1 8l7 4 7-4M1 11l7 4 7-4" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
        </button>
        {onShareView && (
          <ShareViewButton buildUrl={onShareView} trigger={shareTrigger} compact className="globe-toolbar-icon" />
        )}
        {onToggleCinematic && (
          <button
            type="button"
            className={`globe-toolbar-icon${cinematicMode ? ' active cinematic-active' : ''}`}
            onClick={onToggleCinematic}
            title={cinematicMode ? t('globe.exitCinematic', locale) : t('globe.cinematicMode', locale)}
            aria-label={t('globe.cinematicMode', locale)}
            aria-pressed={!!cinematicMode}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <rect x="1" y="3" width="14" height="10" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3"/>
              <polygon points="6,6 6,10 11,8" fill="currentColor"/>
            </svg>
          </button>
        )}
      </div>
      {activeSection && activeSection in sections && sections[activeSection as keyof typeof sections]()}
      {vectorToggles && onToggleVector && (
        <div style={{ position: 'relative' }}>
          <button
            className={`globe-toolbar-btn ${activeSection === 'vectors' ? 'active' : ''}`}
            onClick={() => toggle('vectors')}
            title={t('globe.physicsVectors', locale)}
            style={{ position: 'relative' }}
          >
            V&#x20d7;
            {(vectorToggles.velocity || vectorToggles.gravityEarth || vectorToggles.gravityMoon || vectorToggles.thrust) && (
              <span style={{
                position: 'absolute', top: 2, right: 2, width: 6, height: 6,
                borderRadius: '50%', background: '#4ade80',
              }} />
            )}
          </button>
          {activeSection === 'vectors' && (
            <div className="globe-dropdown" style={{ minWidth: 180 }}>
              <div style={{ padding: '8px 12px', fontSize: '11px', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600 }}>
                {t('globe.vectors', locale)}
              </div>
              {([
                { key: 'velocity' as const, label: 'globe.velocity' as const, color: '#00ffaa' },
                { key: 'gravityEarth' as const, label: 'globe.earthGravity' as const, color: '#ff9500' },
                { key: 'gravityMoon' as const, label: 'globe.moonGravity' as const, color: '#bf7fff' },
                { key: 'thrust' as const, label: 'globe.thrust' as const, color: '#ff3333' },
              ]).map(v => (
                <label
                  key={v.key}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '4px 12px', cursor: 'pointer', fontSize: '12px',
                    color: vectorToggles[v.key] ? v.color : '#94a3b8',
                  }}
                  onClick={() => onToggleVector(v.key)}
                >
                  <span style={{
                    width: 14, height: 14, borderRadius: 3,
                    border: `2px solid ${v.color}`,
                    background: vectorToggles[v.key] ? v.color : 'transparent',
                    display: 'inline-block',
                  }} />
                  {t(v.label as any, locale)}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
