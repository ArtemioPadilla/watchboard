/**
 * The looks, orbits and forces the reader chooses among, in the same order and
 * with the same names in the globe's tools and in its sheet on phones.
 */
import { t, type Locale, type TranslationKey } from '../../../i18n/translations';
import type { VisualMode } from './cesium-shaders';
import type { OrbitMode } from './useCesiumCamera';
import type { VectorToggles } from './useMissionVectors';

export const VISUAL_MODES: { id: VisualMode; label: TranslationKey | null; name?: string }[] = [
  { id: 'normal', label: 'globe.standard' },
  { id: 'crt', label: null, name: 'CRT' },
  { id: 'nvg', label: 'globe.nightVision' },
  { id: 'thermal', label: null, name: 'FLIR' },
  { id: 'panoptic', label: 'globe.panoptic' },
];

export function visualModeName(id: VisualMode, locale: Locale): string {
  const mode = VISUAL_MODES.find(m => m.id === id);
  return mode?.label ? t(mode.label, locale) : mode?.name ?? id;
}

export const ORBIT_MODES: { id: OrbitMode; label: TranslationKey }[] = [
  { id: 'off', label: 'globe.orbitOff' },
  { id: 'flat', label: 'globe.orbitFlat' },
  { id: 'spiral_in', label: 'globe.orbitSpiralIn' },
  { id: 'spiral_out', label: 'globe.orbitSpiralOut' },
];

export const VECTORS: { key: keyof VectorToggles; label: TranslationKey }[] = [
  { key: 'velocity', label: 'globe.velocity' },
  { key: 'gravityEarth', label: 'globe.earthGravity' },
  { key: 'gravityMoon', label: 'globe.moonGravity' },
  { key: 'thrust', label: 'globe.thrust' },
];
