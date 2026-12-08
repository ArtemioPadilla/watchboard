/**
 * media-utils.ts — which media items a surface may show, and at what size.
 *
 * A thumbnail flagged `suspect` by the nightly fingerprint check is a URL
 * whose body changed since we captioned it. Showing it would attach a
 * confident caption to a photo we have not seen, so every surface treats
 * it as absent and degrades to its next fallback tier.
 *
 * A thumbnail that is not an image at all — the article page itself, an
 * `.html` document, a Wikipedia article, a Google News redirect — is treated
 * the same way. In December 2026 about 3,900 of 13,700 thumbnails were the
 * article URL (review item E4-05): the browser downloaded a web page into an
 * <img>, failed, and the card showed a broken frame or nothing. Pure and
 * dependency-free so the build, the islands and the scripts share one rule.
 */
import type { MediaItem } from './schemas';

export function isSuspectMedia(m: Pick<MediaItem, 'suspect'>): boolean {
  return m.suspect === true;
}

// ── Is this thumbnail an image? ──

/** Extensions that name a document. A URL ending in one is never a picture. */
const PAGE_EXTENSION = /\.(?:html?|shtml|phtml|xhtml|ece|pdf|amp)$/i;
/** Extensions that name a raster image. */
const IMAGE_EXTENSION = /\.(?:jpe?g|jfif|png|gif|webp|avif|bmp)$/i;

export type ThumbnailProblem =
  /** Not a parseable http(s) URL. */
  | 'invalid-url'
  /** The same URL as the page it illustrates (and not an image file itself). */
  | 'same-as-page'
  /** Ends in a document extension: .html, .htm, .shtml, .ece, .pdf, .amp, or /amp. */
  | 'page-extension'
  /** A host/path that only serves pages: Google News, Wikipedia articles, YouTube watch pages. */
  | 'page-host';

function parseHttpUrl(raw: string): URL | undefined {
  try {
    const u = new URL(raw.trim().replace(/&amp;/g, '&'));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : undefined;
  } catch {
    return undefined;
  }
}

/** Comparable form of a URL: scheme-less, lower-case host without www, no hash, no trailing slash. */
function comparableUrl(u: URL): string {
  const pathName = u.pathname.replace(/\/+$/, '');
  return `${u.hostname.toLowerCase().replace(/^www\./, '')}${pathName}${u.search}`;
}

/** True when the URL's path ends in a raster image extension. */
export function hasImageExtension(raw: string): boolean {
  const u = parseHttpUrl(raw);
  return !!u && IMAGE_EXTENSION.test(u.pathname);
}

/**
 * Why `thumbnail` cannot be shown as an image, or undefined when nothing is
 * obviously wrong with it. `pageUrls` are the URLs the thumbnail illustrates
 * (the media item's `url`, the event's source URLs): a thumbnail equal to
 * one of them is the article, not its picture — unless that URL is itself an
 * image file, which is how direct-image media items are written.
 *
 * This is a URL-only check. Extension-less image CDNs (Brightspot, Yahoo,
 * Arc resizer) pass, because nothing in the URL says otherwise; the network
 * probe in scripts/check-thumbnails.ts --head is what catches the rest.
 */
export function thumbnailProblem(
  thumbnail: string,
  pageUrls: readonly (string | undefined | null)[] = [],
): ThumbnailProblem | undefined {
  const u = parseHttpUrl(thumbnail);
  if (!u) return 'invalid-url';
  if (IMAGE_EXTENSION.test(u.pathname)) return undefined;

  const host = u.hostname.toLowerCase();
  if (
    host === 'news.google.com' ||
    (/(^|\.)wikipedia\.org$/.test(host) && u.pathname.startsWith('/wiki/')) ||
    (/(^|\.)youtube\.com$/.test(host) && u.pathname.startsWith('/watch')) ||
    host === 'youtu.be'
  ) {
    return 'page-host';
  }

  const self = comparableUrl(u);
  for (const page of pageUrls) {
    if (!page) continue;
    const p = parseHttpUrl(page);
    if (p && comparableUrl(p) === self) return 'same-as-page';
  }

  if (PAGE_EXTENSION.test(u.pathname) || /\/amp$/i.test(u.pathname)) return 'page-extension';
  return undefined;
}

type ThumbItem = Pick<MediaItem, 'suspect'> & { thumbnail?: string; url?: string };

/** True when the item has a thumbnail a surface may put in an <img>. */
export function hasUsableThumbnail(m: ThumbItem): boolean {
  return !!m.thumbnail && !isSuspectMedia(m) && thumbnailProblem(m.thumbnail, [m.url]) === undefined;
}

/**
 * Media items safe to render: suspect items are dropped (order kept), and an
 * item whose thumbnail is not an image keeps its link but loses the
 * thumbnail, so surfaces show it as an article instead of a broken <img>.
 * Items that pass are returned as-is (same object).
 */
export function usableMedia<T extends ThumbItem>(media: readonly T[] | undefined | null): T[] {
  if (!media) return [];
  const out: T[] = [];
  for (const m of media) {
    if (isSuspectMedia(m)) continue;
    if (m.thumbnail && thumbnailProblem(m.thumbnail, [m.url]) !== undefined) {
      const { thumbnail: _dropped, ...rest } = m;
      out.push(rest as T);
    } else {
      out.push(m);
    }
  }
  return out;
}

// ── Size ──

/**
 * Width for thumbnails drawn at 48–60 CSS px (mobile feed, map card, globe
 * sheet): ~2.5× for high-density screens. A 1920 px Al Jazeera original is
 * 300 KB–3.6 MB; the same picture at 160 px is 5–20 KB.
 */
export const SMALL_THUMB_WIDTH = 160;

const PHOTON_HOSTS = /^(?:www\.aljazeera\.com|aje\.news|i[0-3]\.wp\.com)$/i;
const TOI_HOSTS = /^(?:static\.toiimg\.com|timesofindia\.indiatimes\.com)$/i;

/**
 * Ask a known image CDN for a smaller rendition. Unknown hosts are returned
 * unchanged, and a URL is never asked for something larger than it already
 * names.
 *
 * - Al Jazeera (www.aljazeera.com, aje.news) and Jetpack (i0–i3.wp.com) run
 *   Photon: `?w=N` scales keeping the aspect ratio; `resize=W,H` is dropped.
 * - Times of India (static.toiimg.com): `width-W,height-H` path segments,
 *   scaled together so the crop keeps its shape.
 */
export function sizedThumbnail(thumbnail: string, width: number): string {
  const u = parseHttpUrl(thumbnail);
  if (!u || !Number.isFinite(width) || width <= 0) return thumbnail;
  const w = Math.round(width);
  const host = u.hostname;

  if (PHOTON_HOSTS.test(host)) {
    const isJetpack = /^i[0-3]\.wp\.com$/i.test(host);
    if (!isJetpack && !u.pathname.startsWith('/wp-content/uploads/')) return thumbnail;
    const named = u.searchParams.get('w') ?? (u.searchParams.get('resize') ?? '').split(',')[0];
    const current = named ? Number(named) : NaN;
    if (Number.isFinite(current) && current > 0 && current <= w) return thumbnail;
    for (const k of ['resize', 'w', 'h', 'fit', 'crop']) u.searchParams.delete(k);
    u.searchParams.set('w', String(w));
    return u.toString();
  }

  if (TOI_HOSTS.test(host) && u.pathname.includes('/thumb/')) {
    const m = u.pathname.match(/width-(\d+)(?:,height-(\d+))?/);
    if (!m) return thumbnail;
    const curW = Number(m[1]);
    if (!(curW > w)) return thumbnail;
    const replacement = m[2]
      ? `width-${w},height-${Math.max(1, Math.round((Number(m[2]) * w) / curW))}`
      : `width-${w}`;
    u.pathname = u.pathname.replace(m[0], replacement);
    return u.toString();
  }

  return thumbnail;
}

/**
 * First item with a usable thumbnail, or undefined. With `width`, the
 * returned item is a copy whose thumbnail asks the CDN for that width
 * (see sizedThumbnail); the input is never mutated.
 */
export function firstThumbnail<T extends ThumbItem>(
  media: readonly T[] | undefined | null,
  opts: { width?: number } = {},
): T | undefined {
  const hit = usableMedia(media).find((m) => !!m.thumbnail);
  if (!hit || !opts.width || !hit.thumbnail) return hit;
  const sized = sizedThumbnail(hit.thumbnail, opts.width);
  return sized === hit.thumbnail ? hit : { ...hit, thumbnail: sized };
}
