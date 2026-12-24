/**
 * globe-labels.ts — every label on the 3D globe goes through one placement
 * (audit F3): the point labels and the overlay layers' (no-fly zones, GPS
 * jamming, blackouts, GDACS, reference layers, weather) share the screen, so
 * they must share the collision check too. Each layer registers its label
 * entities here; useLabelDeclutter places them all, highest priority first.
 *
 * A registered label must be created with `show: false`: the placement
 * decides when it shows.
 */
import type { Entity, Viewer as CesiumViewer } from 'cesium';
import type { LabelScaling } from '../../../lib/globe-label-size';

export interface GlobeLabelSpec {
  /** Unique within its layer. */
  id: string;
  priority: number;
  /** The text as drawn; "\n" starts a line. */
  text: string;
  /** Font size when it does not change with distance. */
  px: number;
  /** Distance-dependent size and cutoff (globe-label-size.ts), if any. */
  scaling?: LabelScaling;
  /** Gap between the anchor and the label's bottom edge, px (label above it). */
  offset?: number;
  /** Centred on the anchor (overlay names) instead of above it. */
  centred?: boolean;
  /**
   * The marker drawn at the anchor, which no other label may cover (audit
   * F5): its radius in px at scale 1 and its billboard's `scaleByDistance`
   * as [near, nearScale, far, farScale].
   */
  marker?: { r: number; scale?: readonly [number, number, number, number] };
}

/**
 * Placement order between layers. A point label (labelPriority) is worth at
 * least 1,000, so the overlays only take the room the points leave.
 */
export const OVERLAY_LABEL_PRIORITY = 500;
export const WEATHER_LABEL_PRIORITY = 100;
/** Country names: the ground everything else is written on. */
export const COUNTRY_LABEL_PRIORITY = 10;

type Layer = Map<Entity, GlobeLabelSpec>;

interface Registry {
  layers: Map<string, Layer>;
  listeners: Set<() => void>;
}

const registries = new WeakMap<CesiumViewer, Registry>();

function registry(viewer: CesiumViewer): Registry {
  let r = registries.get(viewer);
  if (!r) {
    r = { layers: new Map(), listeners: new Set() };
    registries.set(viewer, r);
  }
  return r;
}

/** Replace a layer's labels (null or an empty map removes the layer). */
export function setGlobeLabels(viewer: CesiumViewer, layer: string, labels: Layer | null): void {
  const r = registry(viewer);
  if (labels && labels.size) r.layers.set(layer, labels);
  else if (!r.layers.delete(layer)) return;
  r.listeners.forEach(fn => fn());
}

/** Every registered label, across layers. */
export function* globeLabels(viewer: CesiumViewer): Generator<[Entity, GlobeLabelSpec, string]> {
  const r = registries.get(viewer);
  if (!r) return;
  for (const [layer, labels] of r.layers) {
    for (const [entity, spec] of labels) yield [entity, spec, layer];
  }
}

/** Called whenever a layer's labels change. Returns the unsubscribe. */
export function onGlobeLabelsChange(viewer: CesiumViewer, fn: () => void): () => void {
  const r = registry(viewer);
  r.listeners.add(fn);
  return () => { r.listeners.delete(fn); };
}
