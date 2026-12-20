/**
 * Map profiles (audit F2): what a tracker's 2D map and 3D globe draw beyond
 * the tracker's own points and lines.
 *
 * Before profiles every globe looked like a war room: a vaccine tracker got
 * a military HUD (MGRS, NIIRS), satellites and flights on by default, the
 * "Fact Cards" kinetic overlay and, when its categories happened to include
 * a strike, Iran's March airspace closures. World Monitor solves the same
 * problem with per-variant layer sets; here three are enough:
 *
 * - `conflict`: projectiles on lines that carry a `weaponType`, the military
 *   HUD, live air and sea traffic, Fact Cards, base glyphs.
 * - `space`: satellites on, no air or sea traffic, no kinetic overlays.
 * - `neutral`: a map of places — solid lines, no projectiles, no pulses, no
 *   military HUD, no sensor looks, no satellites, flights, ships or Fact
 *   Cards in the menu.
 *
 * Derived from `domain` (and the mission layout), overridable with
 * `map.profile` in tracker.json for trackers whose domain says less than
 * their data: country trackers such as ukraine or syria are `governance`
 * and carry hundreds of strike lines.
 */
import { z } from 'zod';

export const MAP_PROFILES = ['conflict', 'space', 'neutral'] as const;
export type MapProfile = typeof MAP_PROFILES[number];
export const MapProfileSchema = z.enum(MAP_PROFILES);

const CONFLICT_DOMAINS = new Set(['conflict', 'security']);

export interface ProfileInput {
  domain?: string;
  map?: { profile?: MapProfile } | null;
  globe?: { layout?: string } | null;
}

export function resolveMapProfile(cfg: ProfileInput): MapProfile {
  const explicit = cfg.map?.profile;
  if (explicit && (MAP_PROFILES as readonly string[]).includes(explicit)) return explicit;
  if (cfg.globe?.layout === 'mission' || cfg.domain === 'space') return 'space';
  if (cfg.domain && CONFLICT_DOMAINS.has(cfg.domain)) return 'conflict';
  return 'neutral';
}

/** Live traffic layers: what moves on its own and is not the tracker's data. */
export type TrafficLayer = 'satellites' | 'flights' | 'ships';

export interface ProfileFeatures {
  profile: MapProfile;
  /** Animated projectiles along lines that carry a weaponType. */
  projectiles: boolean;
  /** Glow on kinetic lines, dashes by category; off = one solid stroke. */
  styledLines: boolean;
  /** Pulsing front zones and ship rings. */
  pulses: boolean;
  /** The ⬟ glyph / airbase icon for `base` points; off = a plain point with its label. */
  baseGlyph: boolean;
  /** MGRS, sensor mode label (military HUD) and the HUD toggle. */
  militaryHud: boolean;
  /** FLIR / NVG / CRT looks. */
  sensorLooks: boolean;
  /** The kinetic "Fact Cards" overlay. */
  factCards: boolean;
  /** Traffic layers offered in the layer menu. */
  traffic: ReadonlySet<TrafficLayer>;
  /** Traffic layers on when the page opens (a subset of `traffic`). */
  trafficOn: ReadonlySet<TrafficLayer>;
}

const FEATURES: Record<MapProfile, ProfileFeatures> = {
  conflict: {
    profile: 'conflict',
    projectiles: true,
    styledLines: true,
    pulses: true,
    baseGlyph: true,
    militaryHud: true,
    sensorLooks: true,
    factCards: true,
    traffic: new Set<TrafficLayer>(['satellites', 'flights', 'ships']),
    trafficOn: new Set<TrafficLayer>(['satellites', 'flights', 'ships']),
  },
  space: {
    profile: 'space',
    projectiles: false,
    styledLines: false,
    pulses: false,
    baseGlyph: false,
    militaryHud: false,
    sensorLooks: false,
    factCards: false,
    traffic: new Set<TrafficLayer>(['satellites']),
    trafficOn: new Set<TrafficLayer>(['satellites']),
  },
  neutral: {
    profile: 'neutral',
    projectiles: false,
    styledLines: false,
    pulses: false,
    baseGlyph: false,
    militaryHud: false,
    sensorLooks: false,
    factCards: false,
    traffic: new Set<TrafficLayer>(),
    trafficOn: new Set<TrafficLayer>(),
  },
};

export function profileFeatures(profile: MapProfile | undefined): ProfileFeatures {
  return FEATURES[profile ?? 'neutral'] ?? FEATURES.neutral;
}

/**
 * Whether a line flies a projectile: only in the conflict profile and only
 * when the data says what was fired. A "strike" category without a weapon
 * is drawn as a line, not as a missile nobody reported.
 */
export function animatesLine(features: ProfileFeatures, line: { weaponType?: string | null }): boolean {
  return features.projectiles && typeof line.weaponType === 'string' && line.weaponType.length > 0;
}

// ── Globe layers ──

/** Layer keys of the tracker globe's own toggles (URL `layers=`, ADR-0001). */
export const GLOBE_LAYER_KEYS = [
  'satellites', 'flights', 'quakes', 'weather', 'nfz', 'ships', 'gpsJam', 'internetBlackout', 'groundTruth',
] as const;
export type GlobeLayerKey = typeof GLOBE_LAYER_KEYS[number];

/** Globe keys of the curated snapshots, by their live-layers.ts registry id. */
const SNAPSHOT_REGISTRY_ID: Partial<Record<GlobeLayerKey, string>> = {
  nfz: 'nfz',
  gpsJam: 'gps-jamming',
  internetBlackout: 'internet-blackouts',
};

/**
 * The globe toggles a tracker offers: traffic by profile, the dated
 * snapshots (airspace closures, GPS jamming, blackouts) only inside their
 * registry scope, Fact Cards only in the conflict profile.
 */
export function offeredGlobeLayers(
  features: ProfileFeatures,
  scopedLayerIds: readonly string[],
): ReadonlySet<GlobeLayerKey> {
  const offered = new Set<GlobeLayerKey>(['quakes', 'weather']);
  for (const k of ['satellites', 'flights', 'ships'] as const) if (features.traffic.has(k)) offered.add(k);
  for (const [key, rid] of Object.entries(SNAPSHOT_REGISTRY_ID) as [GlobeLayerKey, string][]) {
    if (scopedLayerIds.includes(rid)) offered.add(key);
  }
  if (features.factCards) offered.add('groundTruth');
  return offered;
}

/**
 * Which offered toggles are on when the page opens. Before profiles the
 * airspace closures were on for any tracker with a "strike" category, so
 * gaza-war opened with Iran's March closures drawn over the Levant.
 */
export function defaultGlobeLayers(
  features: ProfileFeatures,
  offered: ReadonlySet<GlobeLayerKey>,
): Record<GlobeLayerKey, boolean> {
  const conflict = features.profile === 'conflict';
  return {
    satellites: offered.has('satellites') && features.trafficOn.has('satellites'),
    flights: offered.has('flights') && features.trafficOn.has('flights'),
    ships: offered.has('ships') && features.trafficOn.has('ships'),
    quakes: false,
    weather: false,
    nfz: conflict && offered.has('nfz'),
    gpsJam: conflict && offered.has('gpsJam'),
    internetBlackout: conflict && offered.has('internetBlackout'),
    groundTruth: offered.has('groundTruth'),
  };
}

/**
 * The globe's opening layers: the defaults, or exactly the layers a shared
 * link names — but never one this tracker does not offer.
 */
export function initialGlobeLayers(
  features: ProfileFeatures,
  offered: ReadonlySet<GlobeLayerKey>,
  fromUrl: readonly string[] | undefined,
): Record<GlobeLayerKey, boolean> {
  const defaults = defaultGlobeLayers(features, offered);
  if (!fromUrl) return defaults;
  const chosen = { ...defaults };
  for (const k of GLOBE_LAYER_KEYS) chosen[k] = fromUrl.includes(k) && offered.has(k);
  return chosen;
}
