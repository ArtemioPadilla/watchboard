import { useState, useCallback } from 'react';
import type { LayerState } from './useMapOverlays';
import ShareViewButton from './shared/ShareViewButton';
import SourceStatusSummary, { SourceStatusChip, type SourceStatusItem } from './shared/SourceStatusChip';
import type { OverlayStatuses } from './useMapOverlays';
import type { LiveStatus } from '../../lib/live-source';
import { getLiveLayer } from '../../lib/live-layers';
import { t, type TranslationKey } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';

// ────────────────────────────────────────────
//  Layer metadata
// ────────────────────────────────────────────

interface LayerDef {
  key: keyof LayerState;
  label: string;
  shortLabel: string;
  color: string;
  icon: string;
}

const LAYER_DEFS: LayerDef[] = [
  { key: 'noFlyZones', label: 'No-Fly Zones', shortLabel: 'NFZ', color: '#e74c3c', icon: '\u2718' },
  { key: 'gpsJamming', label: 'GPS Jamming', shortLabel: 'GPS', color: '#ff4444', icon: '\u25C9' },
  { key: 'internetBlackout', label: 'Internet Blackout', shortLabel: 'NET', color: '#ff6644', icon: '\u25A0' },
  { key: 'earthquakes', label: 'Earthquakes', shortLabel: 'EQ', color: '#ff9900', icon: '\u25B2' },
  { key: 'weather', label: 'Weather', shortLabel: 'WX', color: '#88ccff', icon: '\u2601' },
  { key: 'flights', label: 'Live Flights', shortLabel: 'FLT', color: '#00aaff', icon: '\u2708' },
  { key: 'terminator', label: 'Day/Night', shortLabel: 'D/N', color: '#4488aa', icon: '\u25D1' },
  { key: 'factCards', label: 'Fact Cards', shortLabel: 'FC', color: '#ffaa00', icon: '\u25A3' },
];

// ────────────────────────────────────────────
//  Props
// ────────────────────────────────────────────

interface Props {
  layers: LayerState;
  onToggle: (layer: keyof LayerState) => void;
  counts: Record<keyof LayerState, number>;
  /** Returns the shareable URL for the current map view (E1). */
  onShareView?: () => string;
  /** Live-source statuses per layer (E2). */
  statuses?: OverlayStatuses & { flights?: { status: LiveStatus; updatedAt: number | null; error?: string } };
  /** Layer ids (live-layers.ts) offered to this tracker; snapshot layers outside it are hidden. */
  scopedLayerIds?: string[];
  /** Layers the tracker's map profile does not offer (map-profile.ts). */
  hiddenLayers?: ReadonlySet<string>;
  /** E5 layers (frontline / GDACS / static GeoJSON) offered on this tracker. */
  extraLayers?: { id: string; label: string; count: number; on: boolean; status: string; updatedAt: number | null; error?: string; snapshotDate?: string }[];
  onToggleExtraLayer?: (id: string) => void;
}

// ────────────────────────────────────────────
//  Component
// ────────────────────────────────────────────


/** Map toggle keys to registry ids so scope and snapshot dates come from one place. */
const REGISTRY_ID: Partial<Record<keyof LayerState, string>> = {
  noFlyZones: 'nfz', gpsJamming: 'gps-jamming', internetBlackout: 'internet-blackouts',
  earthquakes: 'earthquakes', weather: 'weather', flights: 'flights',
};

export default function MapLayerToggles({ layers, onToggle, counts, onShareView, statuses = {}, scopedLayerIds, hiddenLayers, extraLayers = [], onToggleExtraLayer }: Props) {
  const locale = useLocale();
  const visibleDefs = LAYER_DEFS.filter(def => {
    if (hiddenLayers?.has(def.key)) return false;
    const rid = REGISTRY_ID[def.key];
    return !rid || !scopedLayerIds || scopedLayerIds.includes(rid);
  });
  const extraItems: SourceStatusItem[] = extraLayers.filter(l => l.on).map(l => l.snapshotDate ? { id: l.id, label: l.label, status: 'ok' as LiveStatus, snapshotDate: l.snapshotDate } : { id: l.id, label: l.label, status: l.status as LiveStatus, updatedAt: l.updatedAt, error: l.error });
  const items: SourceStatusItem[] = visibleDefs.flatMap((def): SourceStatusItem[] => {
    if (!layers[def.key]) return [];
    const rid = REGISTRY_ID[def.key];
    const spec = rid ? getLiveLayer(rid) : undefined;
    if (spec?.kind === 'snapshot') return [{ id: rid!, label: def.label, status: 'ok', snapshotDate: spec.snapshotDate }];
    const st = statuses[def.key];
    return st ? [{ id: rid ?? def.key, label: def.label, status: st.status, updatedAt: st.updatedAt, error: st.error }] : [];
  });
  const [expanded, setExpanded] = useState(false);

  const toggleExpanded = useCallback(() => {
    setExpanded(prev => !prev);
  }, []);

  const activeCount = Object.values(layers).filter(Boolean).length;

  if (!expanded) {
    return (
      <button
        className="map-layers-toggle"
        onClick={toggleExpanded}
        aria-label="Toggle overlay layers panel"
        title="Overlay layers"
      >
        <span className="map-layers-toggle-icon">{'\u25A3'}</span>
        <span className="map-layers-toggle-text">{t('map.layersToggle', locale)}</span>
        {activeCount > 0 && (
          <span className="map-layers-toggle-badge">{activeCount}</span>
        )}
      </button>
    );
  }

  return (
    <div className="map-layers-panel">
      <div className="map-layers-header">
        <span className="map-layers-title">{t('map.overlayLayers', locale)}</span>
        {(items.length + extraItems.length) > 0 && <SourceStatusSummary items={[...items, ...extraItems]} className="map-layers-sources" />}
        {onShareView && <ShareViewButton buildUrl={onShareView} compact className="map-layers-share" />}
        <button
          className="map-layers-close"
          onClick={toggleExpanded}
          aria-label="Close layers panel"
        >
          {'\u00D7'}
        </button>
      </div>
      <div className="map-layers-list">
        {extraLayers.map(l => {
          const color = l.id === 'gdacs-alerts' ? '#ff9100' : l.id === 'deepstate-frontline' ? '#c62828' : '#4fc3f7';
          const chip = extraItems.find(i => i.id === l.id);
          return (
            <button key={l.id} className={`map-layer-item${l.on ? ' active' : ''}`} onClick={() => onToggleExtraLayer?.(l.id)} aria-pressed={l.on} data-layer={l.id}>
              <span className="map-layer-dot" style={{ background: l.on ? color : 'transparent', borderColor: color }} />
              <span className="map-layer-icon" style={{ color: l.on ? color : 'var(--text-muted)' }}>{'\u25C8'}</span>
              <span className="map-layer-label">{l.label.startsWith('layers.') ? t(l.label as TranslationKey, locale) : l.label}</span>
              {chip && <SourceStatusChip item={chip} compact />}
              {l.on && l.count > 0 && <span className="map-layer-count">{l.count}</span>}
            </button>
          );
        })}
        {visibleDefs.map(def => {
          const active = layers[def.key];
          const count = counts[def.key];
          const chip = items.find(i => i.id === (REGISTRY_ID[def.key] ?? def.key));
          return (
            <button
              key={def.key}
              className={`map-layer-item${active ? ' active' : ''}`}
              onClick={() => onToggle(def.key)}
              aria-pressed={active}
            >
              <span
                className="map-layer-dot"
                style={{
                  background: active ? def.color : 'transparent',
                  borderColor: def.color,
                }}
              />
              <span className="map-layer-icon" style={{ color: active ? def.color : 'var(--text-muted)' }}>
                {def.icon}
              </span>
              <span className="map-layer-label">{def.label}</span>
              {chip && <SourceStatusChip item={chip} compact />}
              <span className="map-layer-short">{def.shortLabel}</span>
              {active && count > 0 && (
                <span className="map-layer-count" style={{ background: def.color }}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
