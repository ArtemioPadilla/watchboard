import { describe, expect, it } from 'vitest';
import { HIDE_BELOW_PX, MIN_LABEL_PX, readableLabelScaling, renderedLabelPx, nearFarScale } from './globe-label-size';

// The globe's label layers as they were before the audit: font px and
// scaleByDistance (near, nearScale, far, farScale), plus their cutoff.
const LAYERS: Record<string, [number, number, number, number, number, number?]> = {
  noFlyZone: [13, 1e5, 1.2, 6e6, 0.25],
  gpsJamming: [10, 1e5, 1.0, 4e6, 0.25],
  blackoutSource: [8, 1e5, 0.8, 3e6, 0.0],
  gdacs: [10, 1e5, 1.0, 1e7, 0.5, 2.5e7],
  weather: [9, 5e4, 0.8, 3e6, 0.3, 3e6],
  satellite: [9, 1e5, 0.8, 5e7, 0.2, 2e7],
  flight: [10, 1e4, 1.0, 3e6, 0.3, 1e7],
  ship: [9, 1e4, 1.0, 2e6, 0.3, 2e6],
};

describe('readableLabelScaling', () => {
  it('never draws a label under MIN_LABEL_PX, at any distance', () => {
    for (const [name, [px, n, ns, f, fs, max]] of Object.entries(LAYERS)) {
      const s = readableLabelScaling(px, n, ns, f, fs, max);
      for (let d = 1e3; d < 1e8; d *= 1.3) {
        const r = renderedLabelPx(s, d);
        expect(r === 0 || r >= MIN_LABEL_PX - 1e-9, `${name} at ${Math.round(d)} m: ${r}`).toBe(true);
      }
    }
  });

  it('hides a label where the old curve took it under HIDE_BELOW_PX', () => {
    const s = readableLabelScaling(13, 1e5, 1.2, 6e6, 0.25);
    // 15.6 px at 100 km down to 3.25 px at 6,000 km crosses 6 px at ~4,690 km.
    expect(s.maxDistance).toBeGreaterThan(4.6e6);
    expect(s.maxDistance).toBeLessThan(4.8e6);
    expect(renderedLabelPx(s, 3e6)).toBeGreaterThanOrEqual(MIN_LABEL_PX);
    expect(renderedLabelPx(s, 5e6)).toBe(0);
  });

  it('keeps a label that never got that small, and an earlier cutoff', () => {
    const gdacs = readableLabelScaling(10, 1e5, 1.0, 1e7, 0.5, 2.5e7);
    expect(10 * 0.5).toBeLessThan(MIN_LABEL_PX);
    expect(10 * 0.5).toBeLessThan(HIDE_BELOW_PX); // 5 px: hidden past the crossing
    expect(gdacs.maxDistance).toBeLessThan(2.5e7);
    const big = readableLabelScaling(14, 1e5, 1.2, 6e6, 0.5);
    expect(big.maxDistance).toBe(Infinity);
    expect(big.fontPx).toBe(14);
  });

  it('scales a marker the way the billboard shader does', () => {
    expect(nearFarScale(1e4, 1.5, 5e6, 0.5, 1e3)).toBe(1.5);
    expect(nearFarScale(1e4, 1.5, 5e6, 0.5, 1e7)).toBe(0.5);
    // Halfway in distance is three quarters of the way in scale: t = 0.25
    // on the squares, 0.25^0.2 = 0.76, so 1.5 − 0.76 = 0.74 (linear: 1.0).
    const mid = nearFarScale(1e4, 1.5, 5e6, 0.5, 2.5e6);
    expect(mid).toBeGreaterThan(0.73);
    expect(mid).toBeLessThan(0.75);
  });
});
