/**
 * preset-camera.ts — where the globe's camera goes for a named view
 * (tracker.json cameraPresets). Over 500 of them ask for a look from
 * 5–300 km up, as over a satellite photo; the globe has no imagery, only
 * coastlines and names, and from there it is a black screen.
 */
export interface CameraPreset { lon: number; lat: number; alt: number; pitch: number; heading: number }

/** Lowest height of a named view, metres: about 700 km of coast across the screen. */
export const MIN_PRESET_ALT = 600_000;

const EARTH_M_PER_DEG = 111_320;
/** Cesium's field of view, across the longer side of the screen. */
const HALF_FOV = Math.PI / 6;

/**
 * The preset, raised to MIN_PRESET_ALT and still looking at the same place.
 * `view` (canvas and covered strip, px) centres the place in what the time
 * bar leaves free, when the camera looks straight down.
 */
export function presetCamera(preset: CameraPreset, view?: { width: number; height: number; coveredBelow: number }): CameraPreset {
  const alt = Math.max(preset.alt, MIN_PRESET_ALT);
  const pitch = (Math.min(-1, preset.pitch) * Math.PI) / 180;
  const heading = (preset.heading * Math.PI) / 180;
  // A slanted look backs away along its own line as it climbs.
  let back = preset.pitch > -89 ? (alt - preset.alt) / Math.tan(-pitch) : 0;
  // Straight down: the camera moves south, so the place moves up the screen.
  if (view && preset.pitch <= -89 && alt < 10_000_000) {
    back = ((view.coveredBelow / 2) * 2 * alt * Math.tan(HALF_FOV)) / Math.max(view.width, view.height, 1);
  }
  const lat = Math.max(-89, Math.min(89, preset.lat - (back * Math.cos(heading)) / EARTH_M_PER_DEG));
  const lon = preset.lon - (back * Math.sin(heading)) / (EARTH_M_PER_DEG * Math.cos((preset.lat * Math.PI) / 180));
  return { ...preset, alt, lat, lon };
}
