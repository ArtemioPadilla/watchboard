/**
 * What a delivered video must say about its colour. Remotion's default was
 * full-range BT.601 (yuvj420p) with no transfer or primaries, which each
 * player may read its own way. The render now converts to limited-range
 * BT.709 (`--color-space=bt709`) from PNG frames — from JPEG frames the
 * conversion moved our red's (#FF4D52) green channel up by 16 — and `finish`
 * writes the transfer and primaries into the H.264 VUI without touching a
 * pixel, then checks the result. After the export review in Leonxlnx/cinetic
 * (MIT), which expects all three codes at 1 and range 0.
 */

/** ffmpeg bitstream filter: BT.709 primaries, transfer and matrix (code 1), limited range. */
export const BT709_TAGS = 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0';

/** The video stream's fields as ffprobe names them. */
export const DELIVERY_COLOR = {pix_fmt: 'yuv420p', color_range: 'tv', color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709'} as const;

type ColorFields = Partial<Record<keyof typeof DELIVERY_COLOR, string>>;

/** The colour fields of a probed video stream that differ from DELIVERY_COLOR, as `field=value (want x)`. */
export const colorProblems = (v: ColorFields): string[] =>
  (Object.keys(DELIVERY_COLOR) as (keyof typeof DELIVERY_COLOR)[])
    .filter((k) => v[k] !== DELIVERY_COLOR[k])
    .map((k) => `${k}=${v[k] ?? 'unset'} (want ${DELIVERY_COLOR[k]})`);
