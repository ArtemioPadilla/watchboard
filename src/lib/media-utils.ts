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
import { outletName } from './outlet-name';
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
  /** A host/path that only serves pages: Google News, Wikipedia articles, YouTube watch pages, Al Jazeera articles. */
  | 'page-host'
  /**
   * A picture of who published, not of what happened: a Bluesky account's
   * avatar (128 px; the og:image of a Bluesky post page is its author's
   * avatar, so every event sourced from a Reuters or AP post got the Reuters
   * or AP logo — 20 of the 136 homepage cards on 2026-12-20) or a site's
   * logo or default share image.
   */
  | 'logo';

/**
 * File names that are a site's logo or stock share image, never an event
 * photo: aa-logo-rgba-no-text-square.png (AllAfrica), cropped-nasa-meatball-1.jpg,
 * metatag-image--press-release.png (justice.gov).
 */
const LOGO_FILE = /(?<!watermarks)(?:^|[/_.-])(?:logo|favicon|meatball|placeholder|metatag-image|default-(?:og|share|social)|og-default|share-default)(?:$|[/_.-])/i;

/**
 * Cards an agency hangs on a post whose article has no picture yet: Reuters'
 * emblem and its "Breaking news". Bluesky names a picture by its content, so
 * the same card has the same name in every post (four seen, 22 posts).
 */
const EMPTY_CARDS = /\/(?:bafkreidixkznmyfhng7yuxqyis64gjuqnhc5y3a3bb2axmof56sraayejm|bafkreig3h3ljdunk2gufzuiba7fwtweogljnahnby5u45okldpjx75xnpi|bafkreidu6j4iw5jdqk2xc4ywpmknyrkverd2wmrwnupqaodi2blvluz2s4|bafkreier5zjgmmzq4aj7axepsq4m5gyvigwysw2c23yb3px2i45rtlwj5e)(?:@|$)/;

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
 * probe in scripts/check-new-media.ts is what catches the rest.
 */
export function thumbnailProblem(
  thumbnail: string,
  pageUrls: readonly (string | undefined | null)[] = [],
): ThumbnailProblem | undefined {
  const u = parseHttpUrl(thumbnail);
  if (!u) return 'invalid-url';
  if (u.hostname.toLowerCase() === 'cdn.bsky.app' && (/^\/img\/avatar/.test(u.pathname) || EMPTY_CARDS.test(u.pathname))) return 'logo';
  if (LOGO_FILE.test(u.pathname.split('/').pop() ?? '')) return 'logo';
  if (IMAGE_EXTENSION.test(u.pathname)) return undefined;

  const host = u.hostname.toLowerCase();
  if (
    host === 'news.google.com' ||
    (/(^|\.)wikipedia\.org$/.test(host) && u.pathname.startsWith('/wiki/')) ||
    (/(^|\.)youtube\.com$/.test(host) && u.pathname.startsWith('/watch')) ||
    host === 'youtu.be' ||
    // Al Jazeera serves pictures only from /wp-content/; /news/, /video/,
    // /features/… are articles (a /video/ page in an <img> is blocked by ORB).
    (/^(?:www\.)?aljazeera\.com$/.test(host) && !u.pathname.startsWith('/wp-content/'))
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

type ThumbItem = Pick<MediaItem, 'suspect' | 'bytes'> & { thumbnail?: string; url?: string };

/**
 * The heaviest picture a page loads: a second of a slow phone's connection
 * (1.6 Mbps). On 2026-12-22 the lead of the home page was a 1 MB PNG, the
 * largest thing on the screen and 8.8 s away while the text took 1.3 s; of
 * the 211 pictures of two weeks one in ten was heavier than this, one of 9 MB.
 */
export const MAX_PICTURE_BYTES = 200 * 1024;

/** Known to be too heavy, on a host that gives no smaller copy to draw `width` px wide (sizedThumbnail). */
export function tooHeavy(m: ThumbItem, width = SMALL_THUMB_WIDTH): boolean {
  const picture = m.thumbnail ?? m.url;
  return !!picture && typeof m.bytes === 'number' && m.bytes > MAX_PICTURE_BYTES && sizedThumbnail(picture, width) === picture;
}

/** True when the item has a thumbnail a surface may put in an <img>. */
export function hasUsableThumbnail(m: ThumbItem): boolean {
  return !!m.thumbnail && !isSuspectMedia(m) && !tooHeavy(m) && thumbnailProblem(m.thumbnail, [m.url]) === undefined;
}

/**
 * Media items safe to render: suspect items are dropped (order kept), and an
 * item whose thumbnail is not an image, or weighs too much, keeps its link
 * but loses the thumbnail, so surfaces show it as an article instead of a
 * broken <img> or one that takes ten seconds.
 * Items that pass are returned as-is (same object).
 */
export function usableMedia<T extends ThumbItem>(media: readonly T[] | undefined | null): T[] {
  if (!media) return [];
  const out: T[] = [];
  for (const m of media) {
    if (isSuspectMedia(m)) continue;
    if (m.thumbnail && !hasUsableThumbnail(m)) {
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
/** Hosts whose image server reads a plain `?w=N` (keeping the aspect ratio). */
const W_PARAM_HOSTS = /^(?:www\.billboard\.com|i\.abcnewsfe\.com|newsimg\.koreatimes\.co\.kr|images\.cowraguardian\.com\.au)$/i;
/** Middle East Eye's Drupal style that serves without a token: 448×280 WebP. */
const MEE_TILE_STYLE = 'landing_tile';
const MEE_TILE_WIDTH = 448;
/**
 * Wikimedia widths we ask for. 330 px is what 1,500 corpus thumbnails already
 * use (cached at the edge); smaller steps exist but a cold one is rendered on
 * demand and Wikimedia rate-limits hot-linked thumbnail rendering.
 */
const WIKIMEDIA_STEPS = [330, 500, 960, 1280, 1920];
/** Sites whose Cloudflare `/cdn-cgi/image/` URLs were checked to accept another `w=`. */
const CDN_CGI_HOSTS = /^(?:image\.starnewskorea\.com|www\.freemalaysiatoday\.com|maritime-executive\.com|www\.gsmaintelligence\.com)$/i;
/** Largest BBC ichef width we ask for; every multiple of 80 up to it is served. */
const BBC_STEPS = [160, 240, 320, 480, 640, 800, 976];

function smallestStepAtLeast(steps: readonly number[], w: number): number | undefined {
  return steps.find((s) => s >= w);
}

function photon(u: URL, w: number, thumbnail: string): string {
  const isJetpack = /^i[0-3]\.wp\.com$/i.test(u.hostname);
  if (!isJetpack && !u.pathname.startsWith('/wp-content/uploads/')) return thumbnail;
  const named = u.searchParams.get('w') ?? (u.searchParams.get('resize') ?? '').split(',')[0];
  const current = named ? Number(named) : NaN;
  if (Number.isFinite(current) && current > 0 && current <= w) return thumbnail;
  for (const k of ['resize', 'w', 'h', 'fit', 'crop']) u.searchParams.delete(k);
  u.searchParams.set('w', String(w));
  return u.toString();
}

function toi(u: URL, w: number, thumbnail: string): string {
  if (!u.pathname.includes('/thumb/')) return thumbnail;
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

function wParam(u: URL, w: number, thumbnail: string): string {
  if (!IMAGE_EXTENSION.test(u.pathname)) return thumbnail;
  const current = Number(u.searchParams.get('w') ?? NaN);
  if (Number.isFinite(current) && current > 0 && current <= w) return thumbnail;
  u.searchParams.delete('h');
  u.searchParams.set('w', String(w));
  return u.toString();
}

/**
 * Middle East Eye originals are 0.1–10 MB. Its Drupal `landing_tile` style
 * (448×280, WebP) is served for any public file without an `itok` token:
 * /sites/default/files/<path>.jpg → /sites/default/files/styles/landing_tile/public/<path>.jpg.webp
 * An already-styled URL is mapped back to its original path first.
 */
function middleEastEye(u: URL, w: number, thumbnail: string): string {
  if (w > MEE_TILE_WIDTH) return thumbnail;
  const m = u.pathname.match(/^\/sites\/default\/files\/(?:styles\/([^/]+)\/public\/)?(.+)$/);
  if (!m) return thumbnail;
  const [, style, rest] = m;
  if (style === MEE_TILE_STYLE) return thumbnail;
  // Files directly under files/ (no YYYY-MM/ or images-story/ folder) have no derivative.
  if (!rest.includes('/')) return thumbnail;
  // A derivative's name is the original's plus the derivative extension ("a.jpg.jpg", "a.jpg.webp").
  let original = rest;
  if (style) original = original.replace(/(\.(?:jpe?g|png|gif|webp))\.(?:jpe?g|png|webp)$/i, '$1');
  if (!/\.(?:jpe?g|png)$/i.test(original)) return thumbnail;
  if (original.startsWith('video_thumbnails/')) return thumbnail;
  return `https://www.middleeasteye.net/sites/default/files/styles/${MEE_TILE_STYLE}/public/${original}.webp`;
}

/** S3 buckets NPR's Brightspot `dims3` resizer reads originals from (checked December 2026). */
const NPR_S3_ORIGIN = /^https?:\/\/(?:npr-brightspot\.s3\.amazonaws\.com|npr-production-npr\.s3\.us-east-1\.amazonaws\.com)\//;

/** A raw NPR original as an unsigned dims3 rendition `w` wide. */
function nprDims3(original: string, w: number): string {
  return `https://npr.brightspotcdn.com/dims3/default/strip/false/resize/${w}/quality/85/format/jpeg/?url=${encodeURIComponent(original)}`;
}

/**
 * NPR Brightspot: an unsigned `dims3` URL takes any `/resize/N/`; a signed
 * `dims4` one is rebuilt as dims3 from the S3 original it wraps; a raw
 * original (`npr.brightspotcdn.com/ac/18/<hash>/<file>`, the same key as in
 * the npr-brightspot bucket) is wrapped in dims3. Audit round 2 (#5): a raw
 * 3000×2000 original, 5.75 MB, was drawn 96×64 on /videos/.
 */
function nprBrightspot(u: URL, w: number, thumbnail: string): string {
  const resize = `/resize/${w}/quality/85/format/jpeg/`;
  if (/^\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]+\/[^/]+\.(?:jpe?g|png)$/i.test(u.pathname)) {
    return nprDims3(`http://npr-brightspot.s3.amazonaws.com${u.pathname}`, w);
  }
  if (u.pathname.startsWith('/dims3/')) {
    const m = u.pathname.match(/\/resize\/(\d+)(?:x\d+)?!?\//);
    if (!m) return thumbnail;
    if (Number(m[1]) <= w) return thumbnail;
    const crop = u.pathname.match(/\/crop\/\d+x\d+(?:\+|%2B|\s)\d+(?:\+|%2B|\s)\d+/)?.[0] ?? '';
    const src = u.searchParams.get('url');
    if (!src) return thumbnail;
    return `https://npr.brightspotcdn.com/dims3/default/strip/false${crop.replace(/\s|%2B/g, '+')}${resize}?url=${encodeURIComponent(src)}`;
  }
  if (u.pathname.startsWith('/dims4/')) {
    // ?url=https://npr.brightspotcdn.com/dims3/.../?url=http://npr-brightspot.s3.amazonaws.com/...
    let src = u.searchParams.get('url') ?? '';
    for (let i = 0; i < 3; i++) {
      const inner = parseHttpUrl(src);
      if (!inner) return thumbnail;
      if (NPR_S3_ORIGIN.test(src)) break;
      src = inner.searchParams.get('url') ?? '';
    }
    if (!NPR_S3_ORIGIN.test(src)) return thumbnail;
    return nprDims3(src, w);
  }
  return thumbnail;
}

/** BBC ichef: `/ace/<variant>/<N>/…` and `/news/<N>/<variant>/…` take a width step; branded variants (logo burned in) become the plain one. */
function bbcIchef(u: URL, w: number, thumbnail: string): string {
  const step = smallestStepAtLeast(BBC_STEPS, w);
  if (!step) return thumbnail;
  let m = u.pathname.match(/^\/ace\/([a-z_]+)\/(\d+)\/(.+)$/);
  if (m) {
    if (Number(m[2]) <= step) return thumbnail;
    u.pathname = `/ace/standard/${step}/${m[3]}`;
    return u.toString();
  }
  m = u.pathname.match(/^\/news\/(\d+)\/([a-z_]+)\/([0-9a-f]{4}\/.+)$/);
  if (m) {
    if (Number(m[1]) <= step) return thumbnail;
    u.pathname = `/news/${step}/cpsprodpb/${m[3]}`;
    return u.toString();
  }
  return thumbnail;
}

/** Cloudflare image transformations already in the URL (`/cdn-cgi/image/<opts>/…`): change their width. */
function cdnCgiImage(u: URL, w: number, thumbnail: string): string {
  const m = u.pathname.match(/^\/cdn-cgi\/image\/([^/]+)\/(.+)$/);
  if (!m) return thumbnail;
  const opts = m[1].split(',').filter((o) => !/^(?:w|width|h|height|sharpen)=/.test(o));
  const cur = m[1].match(/(?:^|,)(?:w|width)=(\d+)/);
  if (cur && Number(cur[1]) <= w) return thumbnail;
  u.pathname = `/cdn-cgi/image/${[...opts, `w=${w}`].join(',')}/${m[2]}`;
  return u.toString();
}

/** Wikimedia Commons `/thumb/…/NNNpx-name`: the smallest standard step at least `w` wide, when smaller than the one named. */
function wikimedia(u: URL, w: number, thumbnail: string): string {
  const m = u.pathname.match(/^(\/wikipedia\/[^/]+\/thumb\/.+\/)(\d+)px-([^/]+)$/);
  if (!m) return thumbnail;
  const step = smallestStepAtLeast(WIKIMEDIA_STEPS, w);
  if (!step || Number(m[2]) <= step) return thumbnail;
  u.pathname = `${m[1]}${step}px-${m[3]}`;
  return u.toString();
}

/**
 * Ask a known image CDN for a smaller rendition. Unknown hosts are returned
 * unchanged, and a URL is never asked for something larger than it already
 * names. Every rule below was checked against the live host (December 2026,
 * scratch probe): the resized URL answers 200 with an image.
 *
 * - Al Jazeera (www.aljazeera.com, aje.news) and Jetpack (i0–i3.wp.com) run
 *   Photon: `?w=N` scales keeping the aspect ratio; `resize=W,H` is dropped.
 * - Times of India (static.toiimg.com): `width-W,height-H` path segments,
 *   scaled together so the crop keeps its shape.
 * - Billboard (WordPress VIP), ABC News, Korea Times, Cowra Guardian (ACM): `?w=N`.
 * - Middle East Eye: the 448 px `landing_tile` Drupal style (10 MB → 30 KB).
 * - NPR Brightspot: `dims3` `/resize/N/`, also around raw originals and the S3 bucket.
 * - BBC ichef: width path step.
 * - Cloudflare `/cdn-cgi/image/` URLs on four checked sites (StarNews Korea…): `w=N`.
 *   Not every zone accepts it (403/301 elsewhere), hence the allowlist.
 * - Wikimedia `/thumb/` URLs: down to 330 px, never below (see WIKIMEDIA_STEPS).
 * Guardian (i.guim.co.uk) and Arc resizer URLs are signed: changing them
 * breaks them, so they are left alone.
 */
export function sizedThumbnail(thumbnail: string, width: number): string {
  const u = parseHttpUrl(thumbnail);
  if (!u || !Number.isFinite(width) || width <= 0) return thumbnail;
  const w = Math.round(width);
  const host = u.hostname.toLowerCase();

  if (PHOTON_HOSTS.test(host)) return photon(u, w, thumbnail);
  if (TOI_HOSTS.test(host)) return toi(u, w, thumbnail);
  if (W_PARAM_HOSTS.test(host)) return wParam(u, w, thumbnail);
  if (host === 'www.middleeasteye.net' || host === 'middleeasteye.net') return middleEastEye(u, w, thumbnail);
  if (host === 'npr.brightspotcdn.com') return nprBrightspot(u, w, thumbnail);
  if (host === 'npr-brightspot.s3.amazonaws.com' && IMAGE_EXTENSION.test(u.pathname)) return nprDims3(`http://${host}${u.pathname}`, w);
  if (host === 'ichef.bbci.co.uk') return bbcIchef(u, w, thumbnail);
  if (host === 'upload.wikimedia.org') return wikimedia(u, w, thumbnail);
  if (CDN_CGI_HOSTS.test(host)) return cdnCgiImage(u, w, thumbnail);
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

/** An alert's picture, on a phone: about 1.5 screens wide in CSS pixels. */
export const ALERT_IMAGE_WIDTH = 640;

/** The photo a browser alert shows for an event; undefined when it has none a browser may draw (the alert then keeps the topic's card). */
export function alertPicture(media: readonly ThumbItem[] | undefined | null): string | undefined {
  const url = firstThumbnail(media, { width: ALERT_IMAGE_WIDTH })?.thumbnail;
  return url?.startsWith('https://') ? url : undefined;
}

/** The event page's media grid draws a picture up to ~300 CSS px wide (two columns of a 680 px article). */
export const EVENT_PAGE_IMAGE_WIDTH = 640;

/**
 * An event's media as its permalink page may show them: usableMedia() (no
 * suspect item, no article URL as thumbnail) plus `image`, the URL to put in
 * an <img> or undefined when there is none. The thumbnail first, sized for
 * the grid; for an `image` item without one, its own `url` when that is a
 * picture and not one of the event's source pages. Anything else renders as
 * a link. Audit round 2 (#2): the page mapped `event.media` unfiltered and
 * used `thumbnail || url`, so a suspect Wikimedia collage and article pages
 * reached the <img> and the NewsArticle JSON-LD.
 */
export function eventPageMedia<T extends ThumbItem & { type?: string }>(
  media: readonly T[] | undefined | null,
  sourceUrls: readonly (string | undefined | null)[] = [],
): (T & { image?: string })[] {
  return usableMedia(media).map((m) => {
    let image: string | undefined;
    // Middle East Eye's only copy is a little narrower than the grid: better that than its 290 KB original.
    if (m.thumbnail) image = sizedThumbnail(m.thumbnail, tooHeavy(m, EVENT_PAGE_IMAGE_WIDTH) ? MEE_TILE_WIDTH : EVENT_PAGE_IMAGE_WIDTH);
    else if (m.type === 'image' && m.url && thumbnailProblem(m.url, sourceUrls) === undefined && !tooHeavy(m, EVENT_PAGE_IMAGE_WIDTH)) image = m.url;
    return image ? { ...m, image } : { ...m };
  });
}

// ── Big enough for a large card? ──

/**
 * The narrowest picture the homepage puts on a large card (story card, hero,
 * directory card, broadcast). Measured 2026-12-20: of the 136 homepage
 * pictures, 6 were 350–480 px wide (Infobae, The National, Primicias) and
 * were drawn blown up to 640 px; 20 more were 128 px Bluesky avatars.
 */
export const LARGE_CARD_MIN_WIDTH = 600;

/** The width a resizing CDN URL names (`?w=`, `/resize/N/`, `NNNpx-`, `width-N`…), or undefined. */
export function namedWidth(thumbnail: string): number | undefined {
  const u = parseHttpUrl(thumbnail);
  if (!u) return undefined;
  const host = u.hostname.toLowerCase();
  const num = (s: string | null | undefined) => {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  if (PHOTON_HOSTS.test(host)) return num(u.searchParams.get('w')) ?? num((u.searchParams.get('resize') ?? '').split(',')[0]);
  if (W_PARAM_HOSTS.test(host)) return num(u.searchParams.get('w'));
  if (TOI_HOSTS.test(host)) return num(u.pathname.match(/width-(\d+)/)?.[1]);
  if (host === 'npr.brightspotcdn.com') return num(u.pathname.match(/\/resize\/(\d+)/)?.[1]);
  if (host === 'ichef.bbci.co.uk') return num(u.pathname.match(/^\/ace\/[a-z_]+\/(\d+)\//)?.[1] ?? u.pathname.match(/^\/news\/(\d+)\//)?.[1]);
  if (host === 'upload.wikimedia.org') return num(u.pathname.match(/\/(\d+)px-[^/]+$/)?.[1]);
  if (host === 'www.middleeasteye.net' || host === 'middleeasteye.net') {
    return u.pathname.includes(`/styles/${MEE_TILE_STYLE}/`) ? MEE_TILE_WIDTH : undefined;
  }
  if (CDN_CGI_HOSTS.test(host)) return num(u.pathname.match(/^\/cdn-cgi\/image\/(?:[^/]*,)?(?:w|width)=(\d+)/)?.[1]);
  return undefined;
}

/**
 * An original on a host whose resizer sizedThumbnail() uses, served without
 * a width in the URL: Al Jazeera / Jetpack `wp-content` uploads (1,200–1,920
 * px originals) and NPR's raw Brightspot originals (3,000 px). Asking them
 * for 640 px always gets 640 px.
 */
function isLargeOriginal(thumbnail: string): boolean {
  const u = parseHttpUrl(thumbnail);
  if (!u) return false;
  const host = u.hostname.toLowerCase();
  if (PHOTON_HOSTS.test(host)) return (/^i[0-3]\.wp\.com$/i.test(host) || u.pathname.startsWith('/wp-content/uploads/')) && namedWidth(thumbnail) === undefined;
  if (host === 'npr.brightspotcdn.com') return /^\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]+\/[^/]+\.(?:jpe?g|png)$/i.test(u.pathname);
  return host === 'npr-brightspot.s3.amazonaws.com' && IMAGE_EXTENSION.test(u.pathname);
}

/**
 * True when the item's picture may be drawn `minWidth` px wide without being
 * blown up: its measured `width` (check-new-media.ts) is at least that, or,
 * not measured, its URL is a resizing CDN rendition at least that wide or a
 * large original on such a CDN. A smaller or unmeasured picture from any
 * other host stays for the small surfaces (map cards, timeline strip, event
 * page grid).
 */
export function largeEnough(m: { thumbnail?: string; width?: number }, minWidth = LARGE_CARD_MIN_WIDTH): boolean {
  if (!m.thumbnail) return false;
  if (typeof m.width === 'number') return m.width >= minWidth;
  const named = namedWidth(m.thumbnail);
  if (named !== undefined) return named >= minWidth;
  return isLargeOriginal(m.thumbnail);
}

/**
 * First usable thumbnail that is large enough for a large card (largeEnough)
 * and light enough to arrive with the text (tooHeavy),
 * sized for `width` like firstThumbnail(); undefined when the event has none.
 */
export function firstLargeThumbnail<T extends ThumbItem & { width?: number }>(
  media: readonly T[] | undefined | null,
  opts: { width: number; minWidth?: number },
): T | undefined {
  const hit = usableMedia(media).find((m) => !!m.thumbnail && largeEnough(m, opts.minWidth ?? LARGE_CARD_MIN_WIDTH) && !tooHeavy(m, opts.width));
  if (!hit?.thumbnail) return undefined;
  const sized = sizedThumbnail(hit.thumbnail, opts.width);
  return sized === hit.thumbnail ? hit : { ...hit, thumbnail: sized };
}

// ── Whose picture it is ──

/** The outlet a picture belongs to: the one recorded, or the site of the story it comes from. Every picture shown says it. */
export function photoCredit(m: { source?: string; url?: string } | undefined): string | undefined {
  if (!m) return undefined;
  if (m.source?.trim()) return outletName(m.source);
  try { return new URL(m.url ?? '').hostname.replace(/^www\./, ''); } catch { return undefined; }
}
