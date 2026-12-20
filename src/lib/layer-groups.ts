/**
 * layer-groups.ts — which group a map layer belongs to and where its data
 * comes from, for the layer panels of the 2D map and the globe (plan F2,
 * after Global Fishing Watch's "activity / environment / reference" panel).
 *
 * Three groups:
 *  - `tracker`: made for this tracker — its own events (Fact Cards) and the
 *    curated snapshots scoped to it (no-fly zones, GPS jamming, blackouts),
 *    each shown with the date it was captured.
 *  - `live`: third-party feeds fetched while the page is open.
 *  - `reference`: static context (nuclear plants, cables, chokepoints,
 *    radio) and what the browser computes (day/night).
 *
 * The source, license and date come from the registries that already
 * describe each layer (live-layers.ts, geo-layer-schema.ts), never from a
 * second list, so a panel cannot say one thing while the /sources/ page
 * says another.
 */
import { getLiveLayer } from './live-layers';
import { staticLayerMeta } from './geo-layer-schema';

export type LayerGroup = 'tracker' | 'live' | 'reference';
export const LAYER_GROUPS: readonly LayerGroup[] = ['tracker', 'live', 'reference'];

export type LayerOrigin =
  | { kind: 'tracker' }
  | { kind: 'feed'; source: string; license: string; url?: string; ttlMs: number; requiresKey: boolean }
  | { kind: 'snapshot'; source: string; license: string; url?: string; date: string }
  | { kind: 'static'; source: string; license: string; url?: string; date?: string }
  | { kind: 'computed' };

/**
 * UI keys (the 2D map's LayerState keys and the globe's layer keys) that
 * name a registry layer under another id.
 */
const UI_TO_REGISTRY: Record<string, string> = {
  noFlyZones: 'nfz',
  nfz: 'nfz',
  gpsJamming: 'gps-jamming',
  gpsJam: 'gps-jamming',
  internetBlackout: 'internet-blackouts',
  earthquakes: 'earthquakes',
  quakes: 'earthquakes',
  weather: 'weather',
  flights: 'flights',
  satellites: 'satellites',
  ships: 'ships',
};

/** Keys drawn from the tracker's own events. */
const TRACKER_KEYS = new Set(['factCards', 'groundTruth']);
/** Keys the browser computes itself. */
const COMPUTED_KEYS = new Set(['terminator']);

/** The registry id behind a UI key, or the key itself (E5 layers use their id). */
export function registryIdFor(key: string): string {
  return UI_TO_REGISTRY[key] ?? key;
}

/**
 * Where a layer's data comes from. `retrievedAt` is the date of a loaded
 * static GeoJSON file's provenance, when the panel has it. Undefined for a
 * key no registry knows.
 */
export function layerOrigin(key: string, retrievedAt?: string): LayerOrigin | undefined {
  if (TRACKER_KEYS.has(key)) return { kind: 'tracker' };
  if (COMPUTED_KEYS.has(key)) return { kind: 'computed' };
  const id = registryIdFor(key);
  const spec = getLiveLayer(id);
  if (spec) {
    const { source, license, url } = spec.attribution;
    return spec.kind === 'snapshot'
      ? { kind: 'snapshot', source, license, url, date: spec.snapshotDate }
      : { kind: 'feed', source, license, url, ttlMs: spec.ttlMs, requiresKey: spec.requiresKey };
  }
  const meta = staticLayerMeta(id);
  if (meta) {
    return { kind: 'static', source: meta.source, license: meta.license, url: meta.url, date: retrievedAt ? retrievedAt.slice(0, 10) : undefined };
  }
  return undefined;
}

/** The panel group of a layer; an unknown key is reference context. */
export function layerGroup(key: string): LayerGroup {
  const origin = layerOrigin(key);
  switch (origin?.kind) {
    case 'tracker':
    case 'snapshot':
      return 'tracker';
    case 'feed':
      return 'live';
    default:
      return 'reference';
  }
}

/**
 * Split rows into the three groups, keeping their order inside each group
 * and leaving out groups with no row.
 */
export function groupLayers<T>(rows: readonly T[], keyOf: (row: T) => string): { group: LayerGroup; rows: T[] }[] {
  const by = new Map<LayerGroup, T[]>();
  for (const row of rows) {
    const g = layerGroup(keyOf(row));
    const list = by.get(g);
    if (list) list.push(row);
    else by.set(g, [row]);
  }
  return LAYER_GROUPS.filter(g => by.has(g)).map(g => ({ group: g, rows: by.get(g)! }));
}

/** "30 s", "5 min", "6 h": how often a feed refreshes. */
export function refreshInterval(ttlMs: number): string {
  const s = Math.round(ttlMs / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.round(m / 60)} h`;
}
