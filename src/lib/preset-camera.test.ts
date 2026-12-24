import { describe, expect, it } from 'vitest';
import { MIN_PRESET_ALT, presetCamera } from './preset-camera';

const strait = { lon: 56.25, lat: 26.57, alt: 150_000, pitch: -90, heading: 0 };

describe('presetCamera', () => {
  it('never looks from so low that only black is on the screen', () => {
    expect(presetCamera(strait)).toEqual({ ...strait, alt: MIN_PRESET_ALT });
    const wide = { ...strait, alt: 2_500_000 };
    expect(presetCamera(wide)).toEqual(wide);
  });

  it('centres the place above the time bar', () => {
    const view = { width: 1366, height: 768, coveredBelow: 230 };
    const cam = presetCamera(strait, view);
    expect(cam.lon).toBe(strait.lon);
    // The place is 115 px above the screen's centre: half the covered strip.
    const px = ((strait.lat - cam.lat) * 111_320) / ((2 * cam.alt * Math.tan(Math.PI / 6)) / 1366);
    expect(px).toBeCloseTo(115, 0);
    expect(presetCamera({ ...strait, alt: 800_000_000 }, view).lat).toBe(strait.lat);
  });

  it('keeps a slanted view on the same place', () => {
    const slant = { ...strait, alt: 100_000, pitch: -45, heading: 0 };
    const cam = presetCamera(slant);
    const target = (c: typeof slant) => c.lat + c.alt / Math.tan(Math.PI / 4) / 111_320;
    expect(target(cam)).toBeCloseTo(target(slant), 4);
  });
});
