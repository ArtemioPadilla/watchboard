/**
 * globe-label-size.ts — a label on the 3D globe is drawn at 11 px or more,
 * or not at all (audit F3).
 *
 * The globe's label layers each shrank their text with distance
 * (Cesium's scaleByDistance): a 9 px weather label at 0.3 scale is 2.7 px,
 * and the no-fly-zone names covered the theatre view at 4 px. This keeps
 * each layer's own curve but floors it at MIN_LABEL_PX, and hides the label
 * where the old curve had taken it under HIDE_BELOW_PX: there it was
 * unreadable anyway, and enlarging it would cover the map.
 *
 * Pure numbers; `cesium-helpers.ts` turns them into Cesium objects.
 */

/** Smallest text the globe draws. */
export const MIN_LABEL_PX = 11;
/** Under this size the old scaling made a label unreadable: it is hidden there. */
export const HIDE_BELOW_PX = 6;

export interface LabelScaling {
  /** Font size to draw with, at least MIN_LABEL_PX. */
  fontPx: number;
  near: number;
  nearScale: number;
  far: number;
  farScale: number;
  /** Camera distance (m) past which the label is hidden; Infinity for never. */
  maxDistance: number;
}

/**
 * Readable scaling for a label that was `fontPx` with
 * scaleByDistance(near, nearScale, far, farScale), optionally hidden past
 * `maxDistance` already.
 */
export function readableLabelScaling(
  fontPx: number,
  near: number,
  nearScale: number,
  far: number,
  farScale: number,
  maxDistance = Infinity,
): LabelScaling {
  const font = Math.max(fontPx, MIN_LABEL_PX);
  const nearPx = fontPx * nearScale;
  const farPx = fontPx * farScale;
  let cutoff = maxDistance;
  if (farPx < HIDE_BELOW_PX) {
    const d = nearPx <= HIDE_BELOW_PX
      ? near
      : near + ((far - near) * (nearPx - HIDE_BELOW_PX)) / (nearPx - farPx);
    cutoff = Math.min(cutoff, d);
  }
  return {
    fontPx: font,
    near,
    nearScale: Math.max(nearPx, MIN_LABEL_PX) / font,
    far,
    farScale: Math.max(farPx, MIN_LABEL_PX) / font,
    maxDistance: cutoff,
  };
}

/** Rendered size in px at camera distance `d`, or 0 where the label is hidden. */
export function renderedLabelPx(s: LabelScaling, d: number): number {
  if (d > s.maxDistance) return 0;
  const t = Math.min(1, Math.max(0, (d - s.near) / (s.far - s.near)));
  return s.fontPx * (s.nearScale + (s.farScale - s.nearScale) * t);
}

/**
 * The factor a Cesium `NearFarScalar` gives at camera distance `d`, as the
 * billboard shader computes it (`czm_nearFarScalar`: squared distances, the
 * ratio clamped and raised to 0.2). Used to size a marker on screen for the
 * label placement (audit F5).
 */
export function nearFarScale(near: number, nearScale: number, far: number, farScale: number, d: number): number {
  const t = Math.min(1, Math.max(0, (d * d - near * near) / (far * far - near * near)));
  return nearScale + (farScale - nearScale) * t ** 0.2;
}
