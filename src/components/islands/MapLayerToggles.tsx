import { useState, useCallback, useId } from 'react';
import type { LayerState } from './useMapOverlays';
import ShareViewButton from './shared/ShareViewButton';
import SourceStatusSummary, { SourceStatusChip, type SourceStatusItem } from './shared/SourceStatusChip';
import type { OverlayStatuses } from './useMapOverlays';
import type { LiveStatus } from '../../lib/live-source';
import { getLiveLayer } from '../../lib/live-layers';
import { groupLayers, layerOrigin, registryIdFor, type LayerOrigin } from '../../lib/layer-groups';
import { LayerDate, LayerGroupHeading, LayerInfoButton, LayerInfoNote, useLayerInfo } from './shared/LayerInfo';
import { t, type TranslationKey } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import { LAYER_COLORS, REFERENCE_LAYER_COLOR } from '../../lib/layer-colors';

// ────────────────────────────────────────────
//  Layer metadata
// ────────────────────────────────────────────

interface LayerDef {
  key: keyof LayerState;
  label: TranslationKey;
  color: string;
}

const LAYER_DEFS: LayerDef[] = [
  { key: 'factCards', label: 'globe.factCards', color: LAYER_COLORS.factCards },
  { key: 'noFlyZones', label: 'layers.nfz', color: LAYER_COLORS.noFlyZones },
  { key: 'gpsJamming', label: 'layers.gpsJam', color: LAYER_COLORS.gpsJamming },
  { key: 'internetBlackout', label: 'layers.internetBlackout', color: LAYER_COLORS.internetBlackout },
  { key: 'flights', label: 'layers.flights', color: LAYER_COLORS.flights },
  { key: 'earthquakes', label: 'layers.earthquakes', color: LAYER_COLORS.earthquakes },
  { key: 'weather', label: 'layers.weather', color: LAYER_COLORS.weather },
  { key: 'terminator', label: 'layers.dayNight', color: LAYER_COLORS.terminator },
];

/** One row of the panel, whatever kind of layer it is. */
interface Row {
  key: string;
  label: string;
  color: string;
  active: boolean;
  count: number;
  chip?: SourceStatusItem;
  origin?: LayerOrigin;
  onToggle: () => void;
}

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


export default function MapLayerToggles({ layers, onToggle, counts, onShareView, statuses = {}, scopedLayerIds, hiddenLayers, extraLayers = [], onToggleExtraLayer }: Props) {
  const locale = useLocale();
  const visibleDefs = LAYER_DEFS.filter(def => {
    if (hiddenLayers?.has(def.key)) return false;
    const rid = registryIdFor(def.key);
    // Scoped registry layers (the dated snapshots) only inside their scope.
    return !getLiveLayer(rid) || !scopedLayerIds || scopedLayerIds.includes(rid);
  });
  const extraItems: SourceStatusItem[] = extraLayers.filter(l => l.on).map(l => l.snapshotDate ? { id: l.id, label: l.label, status: 'ok' as LiveStatus, snapshotDate: l.snapshotDate } : { id: l.id, label: l.label, status: l.status as LiveStatus, updatedAt: l.updatedAt, error: l.error });
  const items: SourceStatusItem[] = visibleDefs.flatMap((def): SourceStatusItem[] => {
    if (!layers[def.key]) return [];
    const rid = registryIdFor(def.key);
    const spec = getLiveLayer(rid);
    const label = t(def.label, locale);
    if (spec?.kind === 'snapshot') return [{ id: rid, label, status: 'ok', snapshotDate: spec.snapshotDate }];
    const st = statuses[def.key];
    return st ? [{ id: rid, label, status: st.status, updatedAt: st.updatedAt, error: st.error }] : [];
  });
  const [expanded, setExpanded] = useState(false);
  const info = useLayerInfo();
  const uid = useId();

  const toggleExpanded = useCallback(() => {
    setExpanded(prev => !prev);
  }, []);

  const activeCount = visibleDefs.filter(d => layers[d.key]).length + extraLayers.filter(l => l.on).length;

  if (!expanded) {
    return (
      <button
        className="map-layers-toggle wb-pill wb-pill--over"
        onClick={toggleExpanded}
        aria-expanded={false}
        title={t('map.overlayLayers', locale)}
      >
        <span className="map-layers-toggle-icon" aria-hidden="true">{'\u25A3'}</span>
        {t('map.layersToggle', locale)}
        {activeCount > 0 && (
          <span className="wb-count">{activeCount}</span>
        )}
      </button>
    );
  }

  const rows: Row[] = [
    ...visibleDefs.map((def): Row => {
      const rid = registryIdFor(def.key);
      return {
        key: def.key,
        label: t(def.label, locale),
        color: def.color,
        active: layers[def.key],
        count: counts[def.key],
        chip: items.find(i => i.id === rid),
        origin: layerOrigin(def.key),
        onToggle: () => onToggle(def.key),
      };
    }),
    ...extraLayers.map((l): Row => ({
      key: l.id,
      label: l.label.startsWith('layers.') ? t(l.label as TranslationKey, locale) : l.label,
      color: (LAYER_COLORS as Record<string, string>)[l.id] ?? REFERENCE_LAYER_COLOR,
      active: l.on,
      count: l.count,
      chip: extraItems.find(i => i.id === l.id),
      origin: layerOrigin(l.id, l.snapshotDate),
      onToggle: () => onToggleExtraLayer?.(l.id),
    })),
  ];
  const groups = groupLayers(rows, r => r.key);

  return (
    <div className="map-layers-panel wb-panel" role="region" aria-label={t('map.overlayLayers', locale)}>
      <div className="map-layers-header">
        <span className="map-layers-title">{t('map.overlayLayers', locale)}</span>
        {(items.length + extraItems.length) > 0 && <SourceStatusSummary items={[...items, ...extraItems]} className="map-layers-sources" />}
        {onShareView && <ShareViewButton buildUrl={onShareView} compact className="map-layers-share" />}
        <button
          className="map-layers-close"
          onClick={toggleExpanded}
          aria-label={t('layers.closePanel', locale)}
          title={t('layers.closePanel', locale)}
        >
          {'\u00D7'}
        </button>
      </div>
      <div className="map-layers-list">
        {groups.map(g => (
          <div key={g.group} className="map-layers-group" role="group" aria-labelledby={`${uid}-group-${g.group}`} data-group={g.group}>
            <LayerGroupHeading group={g.group} id={`${uid}-group-${g.group}`} className="map-layers-group-title" />
            {g.rows.map(r => {
              const noteId = `${uid}-info-${r.key}`;
              const open = info.open === r.key;
              return (
                <div key={r.key} className="map-layer-row">
                  <button
                    className={`map-layer-item${r.active ? ' active' : ''}`}
                    onClick={r.onToggle}
                    aria-pressed={r.active}
                    data-layer={r.key}
                  >
                    <span
                      className="map-layer-dot"
                      style={{ background: r.active ? r.color : 'transparent', borderColor: r.color }}
                    />
                    <span className="map-layer-text">
                      <span className="map-layer-label">{r.label}</span>
                      <LayerDate origin={r.origin} className="map-layer-date" />
                    </span>
                    {r.chip && !r.chip.snapshotDate && <SourceStatusChip item={r.chip} compact />}
                    {r.active && r.count > 0 && (
                      <span className="map-layer-count">
                        {r.count}
                      </span>
                    )}
                  </button>
                  {r.origin && (
                    <LayerInfoButton name={r.label} open={open} onToggle={() => info.toggle(r.key)} controls={noteId} />
                  )}
                  {open && r.origin && <LayerInfoNote id={noteId} origin={r.origin} />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
