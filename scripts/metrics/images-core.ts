/**
 * images-core.ts — homepage photo health, the pure half of
 * scripts/metrics/images.ts.
 *
 * The homepage puts one event photo per tracker on its cards
 * (`latestEventMedia`, src/lib/homepage-trackers.ts). On 2026-12-20, 25 of
 * those 136 photos were not photos a reader could see: 20 Bluesky author
 * avatars (128 px), one 144×81, 3 broken (502/403), plus 6 narrower than the
 * card. Nothing measured it, so it was found by a person looking at the page.
 * The daily metrics job now reads the deployed homepage, probes every photo
 * it shows and writes public/_metrics/images.json (single writer); the
 * self-heal watchdog alerts when the failing share passes
 * IMAGES_FAIL_SHARE_MAX.
 */
import { thumbnailProblem, LARGE_CARD_MIN_WIDTH } from '../../src/lib/media-utils';
import { probeOutcome, type ImageVerdict } from '../lib/image-probe';
import type { ImagesDay, ImagesFile, PhotoRow, PhotoStatus, HomepagePhoto } from './images-health';

export { evaluateImages, IMAGES_FAIL_SHARE_MAX } from './images-health';
export type { ImagesDay, ImagesFile, PhotoRow, PhotoStatus, HomepagePhoto } from './images-health';

export const SERIES_DAYS = 90;

// ── Reading the deployed homepage ──

function unescapeHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

/** Astro island props: `[0, value]` (objects' values serialised again) and `[1, array]`. */
export function decodeAstroProps(x: unknown): unknown {
  if (!Array.isArray(x)) {
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, decodeAstroProps(v)]));
    return x;
  }
  const [type, value] = x as [number, unknown];
  if (type === 1 && Array.isArray(value)) return value.map(decodeAstroProps);
  if (type === 0) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeAstroProps(v)]));
    }
    return value;
  }
  return value;
}

/** Every tracker photo the homepage HTML ships (the CommandCenter island's `trackers` prop). */
export function homepagePhotosFromHtml(html: string): HomepagePhoto[] {
  const out: HomepagePhoto[] = [];
  for (const m of html.matchAll(/<astro-island\b[^>]*\bprops="([^"]*)"/g)) {
    if (!m[1].includes('latestEventMedia')) continue;
    let props: { trackers?: unknown };
    try {
      props = decodeAstroProps(JSON.parse(unescapeHtml(m[1]))) as { trackers?: unknown };
    } catch {
      continue;
    }
    if (!Array.isArray(props.trackers)) continue;
    for (const t of props.trackers as Array<{ slug?: string; latestEventMedia?: { url?: string; source?: string; tier?: number } }>) {
      const media = t?.latestEventMedia;
      if (t?.slug && media?.url) out.push({ slug: t.slug, url: media.url, source: media.source, tier: media.tier });
    }
  }
  return out;
}

// ── Judging one photo ──

/**
 * Status of a homepage photo from its URL and up to two probes (an HTTP
 * error counts only when the second probe fails too, as in the write gate).
 */
export function photoStatus(url: string, first?: ImageVerdict, second?: ImageVerdict): { status: PhotoStatus; detail: string; width?: number; height?: number } {
  if (thumbnailProblem(url) === 'logo') return { status: 'logo', detail: 'logo or avatar (url)' };
  if (!first) return { status: 'unknown', detail: 'not probed' };
  let v = first;
  let outcome = probeOutcome(first);
  if (outcome === 'http-error') {
    if (!second) return { status: 'unknown', detail: `${first.reason} (not re-probed)` };
    v = second;
    outcome = probeOutcome(second);
    if (outcome === 'http-error') return { status: 'broken', detail: `http ${second.status ?? '?'} twice` };
  }
  const size = { width: v.width, height: v.height };
  if (outcome === 'unknown') return { status: 'unknown', detail: v.reason ?? 'unknown', ...size };
  if (outcome === 'bad') {
    const r = v.reason ?? '';
    if (r.startsWith('logo') || r.startsWith('too_small')) return { status: 'logo', detail: r, ...size };
    return { status: 'broken', detail: r, ...size };
  }
  if (typeof v.width === 'number' && v.width < LARGE_CARD_MIN_WIDTH) return { status: 'small', detail: `${v.width}×${v.height ?? '?'}`, ...size };
  return { status: 'ok', detail: typeof v.width === 'number' ? `${v.width}×${v.height ?? '?'}` : 'size not in the first bytes', ...size };
}

// ── The file ──

export function summariseDay(date: string, rows: readonly PhotoRow[]): ImagesDay {
  const n = (s: PhotoStatus) => rows.filter((r) => r.status === s).length;
  const total = rows.length;
  const failing = n('broken') + n('logo');
  return {
    date,
    total,
    ok: n('ok'),
    small: n('small'),
    logo: n('logo'),
    broken: n('broken'),
    unknown: n('unknown'),
    failingShare: total ? Math.round((failing / total) * 1000) / 1000 : 0,
  };
}

/** Today's rows folded into the previous file: today's day replaces a same-date entry; the series keeps SERIES_DAYS. */
export function buildImagesFile(prev: ImagesFile | null, rows: readonly PhotoRow[], nowIso: string, site: string): ImagesFile {
  const date = nowIso.slice(0, 10);
  const day = summariseDay(date, rows);
  const series = [...(prev?.series ?? []).filter((d) => d.date !== date), day]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-SERIES_DAYS);
  return {
    version: 1,
    updatedAt: nowIso,
    site,
    latest: {
      ...day,
      failing: rows.filter((r) => r.status === 'broken' || r.status === 'logo'),
      smallPhotos: rows.filter((r) => r.status === 'small'),
    },
    series,
  };
}

