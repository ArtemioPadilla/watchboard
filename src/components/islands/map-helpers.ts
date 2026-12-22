import { buildCategoryIndex, type MapCategoryDef } from '../../lib/map-style';

// Re-export tier helpers for backward compatibility — canonical source is tier-utils
export { tierClass, tierLabelFull } from '../../lib/tier-utils';
import { t, type Locale } from '../../i18n/translations';

// Category colour from the tracker's own categories. Categories are threaded
// as a parameter (no module-level singleton) so two maps on one page can't
// clobber each other's colors and render stays pure. A category the tracker
// did not declare is the neutral "Other" grey (map-style.ts), never another
// tracker's palette: the old fallback painted every tracker in Iran's colours.
export function catColor(cat: string, categories?: readonly MapCategoryDef[]): string {
  return buildCategoryIndex(categories).resolve(cat).color;
}

/** Lines take their category's colour too (strikes, fronts, supply routes…). */
export function lineColor(cat: string, categories?: readonly MapCategoryDef[]): string {
  return catColor(cat, categories);
}

// ── OSINT weapon-type helpers ──

export const WEAPON_TYPE_WEIGHTS: Record<string, number> = {
  ballistic: 2.5,
  cruise: 2.0,
  drone: 1.5,
  rocket: 2.2,
  mixed: 2.0,
  unknown: 1.5,
};

const WEAPONS = ['ballistic', 'cruise', 'drone', 'rocket', 'mixed', 'unknown'] as const;
const OUTCOMES = ['hit', 'intercepted', 'partial', 'unknown'] as const;

/** What was fired and what became of it, in the page's language; an unknown word as the data writes it. */
export function weaponLabel(type: string, locale: Locale): string {
  const known = WEAPONS.find((w) => w === type);
  return known ? t(`weapon.${known}`, locale) : type.toUpperCase();
}
export function strikeStatusLabel(status: string, locale: Locale): string {
  const known = OUTCOMES.find((o) => o === status);
  return known ? t(`strike.${known}`, locale) : status.toUpperCase();
}

// ── Shared arc geometry ──

const DEFAULT_ARC_SEGMENTS = 40;
const ARC_AMPLITUDE_FACTOR = 0.18;

/**
 * Compute a sine-curve arc path between two [lat, lng] points.
 * Used by both LeafletMap (static polylines) and MapArcAnimator (animated projectiles).
 */
export function computeArcPositions(
  from: [number, number],
  to: [number, number],
  segments = DEFAULT_ARC_SEGMENTS,
): [number, number][] {
  const positions: [number, number][] = [];
  const dlat = to[0] - from[0];
  const dlng = to[1] - from[1];
  const dist = Math.sqrt(dlat * dlat + dlng * dlng);
  if (dist === 0) return [from, to];
  const amplitude = dist * ARC_AMPLITUDE_FACTOR;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const lat = from[0] + dlat * t;
    const lng = from[1] + dlng * t;
    const offset = Math.sin(t * Math.PI) * amplitude;
    const nx = -dlng / dist;
    const ny = dlat / dist;
    positions.push([lat + nx * offset, lng + ny * offset]);
  }
  return positions;
}

/**
 * Interpolate a position along an arc path at parameter t (0..1).
 * Used by MapArcAnimator for smooth projectile animation.
 */
export function interpolateArcPosition(
  path: [number, number][],
  t: number,
): [number, number] {
  const idx = t * (path.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.min(lower + 1, path.length - 1);
  const frac = idx - lower;
  return [
    path[lower][0] + (path[upper][0] - path[lower][0]) * frac,
    path[lower][1] + (path[upper][1] - path[lower][1]) * frac,
  ];
}
