/**
 * images-health.ts — the shape of public/_metrics/images.json and the
 * self-heal watchdog's rule over it. No imports: the watchdog runs with
 * `npx tsx` and no `npm ci` (self-heal.yml). Measuring is in images-core.ts.
 */

/** Failing share (broken + logo) above which the watchdog's `images` output fails. */
export const IMAGES_FAIL_SHARE_MAX = 0.1;

export interface HomepagePhoto {
  slug: string;
  url: string;
  source?: string;
  tier?: number;
}

export interface PhotoRow extends HomepagePhoto {
  status: PhotoStatus;
  detail: string;
  width?: number;
  height?: number;
}

export type PhotoStatus =
  /** An image at least LARGE_CARD_MIN_WIDTH wide, or of unknown width. */
  | 'ok'
  /** An image narrower than the card: shown blown up. */
  | 'small'
  /** A logo, an avatar or a picture under 200×100: not a photo of the event. */
  | 'logo'
  /** HTTP error on two probes, or not an image at all. */
  | 'broken'
  /** Nothing learnt (timeout, 429, 401/403: see probeOutcome). */
  | 'unknown';

export interface ImagesDay {
  date: string;
  total: number;
  ok: number;
  small: number;
  logo: number;
  broken: number;
  unknown: number;
  /** (broken + logo) / total, 0 when total is 0. */
  failingShare: number;
}

export interface ImagesFile {
  version: 1;
  updatedAt: string;
  site: string;
  latest: ImagesDay & { failing: PhotoRow[]; smallPhotos: PhotoRow[] };
  series: ImagesDay[];
}

/** The watchdog's view of the file: fail above the share, unknown when absent or older than 48 h. */
export function evaluateImages(file: ImagesFile | null, nowIso: string, maxShare = IMAGES_FAIL_SHARE_MAX): { status: 'ok' | 'fail' | 'unknown'; detail: string } {
  if (!file?.latest || typeof file.latest.failingShare !== 'number') return { status: 'unknown', detail: 'public/_metrics/images.json not readable' };
  const ageH = (Date.parse(nowIso) - Date.parse(file.updatedAt)) / 3_600_000;
  if (!(ageH <= 48)) return { status: 'unknown', detail: `homepage photos last measured ${file.updatedAt}` };
  const l = file.latest;
  const pct = (x: number) => `${Math.round(x * 1000) / 10} %`;
  const what = `${l.broken} broken and ${l.logo} logo/avatar of ${l.total} homepage photos (${pct(l.failingShare)})`;
  if (l.total > 0 && l.failingShare > maxShare) return { status: 'fail', detail: `${what}, over ${pct(maxShare)}` };
  return { status: 'ok', detail: what };
}
