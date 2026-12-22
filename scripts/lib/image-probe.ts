/**
 * image-probe.ts — is this URL an image, and is it big enough to be a photo?
 *
 * The og:image of an article is not always a picture: some sites point it at
 * the page itself, a login wall answers with HTML, a CDN answers 403, and a
 * logo or tracking pixel is an image but not a news photo. Before a script
 * writes a `thumbnail`, it GETs the first bytes and decides from what came
 * back, not from what the URL looks like (review item E4-05).
 *
 * Content-Type is checked first; the magic bytes are the tie-breaker when a
 * server sends `application/octet-stream` or nothing. Dimensions are parsed
 * from the header when the format puts them in the first 64 KB (PNG, GIF,
 * WebP, BMP, most JPEGs); when they are not known the size rule is skipped
 * rather than guessed.
 */
import { safeFetch } from '../thumbnail-utils.js';

export const PROBE_BYTES = 64 * 1024;
/** Smaller than this is a logo, an icon or a pixel, not a news photo. */
export const MIN_WIDTH = 200;
export const MIN_HEIGHT = 100;

/**
 * A square picture this small is a logo, an avatar or an icon (a Bluesky
 * avatar is 128 px, an outlet's square share logo 200–256 px), never the
 * photo of an event.
 */
export const MAX_LOGO_SIDE = 256;

const UA = 'Mozilla/5.0 (compatible; Watchboard/1.0; +https://github.com/ArtemioPadilla/watchboard)';
/**
 * What a browser sends for an <img>. Several image CDNs answer `Accept:
 * image/*` alone with a 406 or an HTML page; this is the header the reader's
 * browser sends, so the probe sees what the reader gets.
 */
export const BROWSER_IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';

export type ImageFormat = 'jpeg' | 'png' | 'gif' | 'webp' | 'avif' | 'bmp';

export interface SniffedImage {
  format: ImageFormat;
  width?: number;
  height?: number;
}

function u16be(b: Uint8Array, o: number): number { return (b[o] << 8) | b[o + 1]; }
function u16le(b: Uint8Array, o: number): number { return b[o] | (b[o + 1] << 8); }
function u32be(b: Uint8Array, o: number): number { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
function u32le(b: Uint8Array, o: number): number { return b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0); }
function ascii(b: Uint8Array, o: number, n: number): string { return String.fromCharCode(...b.subarray(o, o + n)); }

function jpegSize(b: Uint8Array): { width?: number; height?: number } {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    // Standalone markers carry no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = u16be(b, i + 2);
    // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    }
    i += 2 + len;
  }
  return {};
}

/** Identify an image from its first bytes; undefined when it is not one we know. */
export function sniffImage(b: Uint8Array): SniffedImage | undefined {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { format: 'jpeg', ...jpegSize(b) };
  }
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
    return { format: 'png', width: u32be(b, 16), height: u32be(b, 20) };
  }
  if (b.length >= 10 && ascii(b, 0, 4) === 'GIF8') {
    return { format: 'gif', width: u16le(b, 6), height: u16le(b, 8) };
  }
  if (b.length >= 16 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8 ' && b.length >= 30) {
      return { format: 'webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
    }
    if (chunk === 'VP8L' && b.length >= 25) {
      const bits = u32le(b, 21);
      return { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X' && b.length >= 30) {
      const w = b[24] | (b[25] << 8) | (b[26] << 16);
      const h = b[27] | (b[28] << 8) | (b[29] << 16);
      return { format: 'webp', width: w + 1, height: h + 1 };
    }
    return { format: 'webp' };
  }
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp' && /^avi[fs]$/.test(ascii(b, 8, 4))) {
    return { format: 'avif' };
  }
  if (b.length >= 26 && ascii(b, 0, 2) === 'BM') {
    return { format: 'bmp', width: u32le(b, 18), height: Math.abs(u32le(b, 22) | 0) };
  }
  return undefined;
}

export interface ProbeInput {
  /** HTTP status; 0 when the request never completed. */
  status: number;
  contentType?: string | null;
  bytes: Uint8Array;
}

export interface ImageVerdict {
  ok: boolean;
  /** HTTP status of the probe; 0 when it never completed. */
  status?: number;
  /** Why it was rejected; undefined when ok. */
  reason?: string;
  contentType?: string;
  format?: ImageFormat;
  width?: number;
  height?: number;
  /** Weight of the whole file, when the server says it. */
  bytes?: number;
}

/** The whole file's size from a ranged answer (`Content-Range: bytes 0-65535/1089843`) or a full one. */
export function weightOf(status: number, headers: { get(name: string): string | null }): number | undefined {
  const whole = status === 206 ? /\/(\d+)\s*$/.exec(headers.get('content-range') ?? '')?.[1] : status === 200 ? headers.get('content-length') : undefined;
  const n = Number(whole);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * Decide from a response whether the URL is a usable photo. Pure, so the
 * rules are tested without a network.
 */
export function judgeImage(input: ProbeInput, min = { width: MIN_WIDTH, height: MIN_HEIGHT }): ImageVerdict {
  if (input.status === 0) return { ok: false, reason: 'unreachable' };
  if (input.status >= 400) return { ok: false, reason: `http_${input.status}` };
  const contentType = (input.contentType ?? '').split(';')[0].trim().toLowerCase() || undefined;
  const sniffed = sniffImage(input.bytes);
  const typeSaysImage = !!contentType && contentType.startsWith('image/');
  const typeSaysOther = !!contentType && !typeSaysImage && contentType !== 'application/octet-stream' && contentType !== 'binary/octet-stream';
  if (contentType === 'image/svg+xml') return { ok: false, reason: 'svg', contentType };
  if (typeSaysOther) return { ok: false, reason: `content_type:${contentType}`, contentType };
  if (!typeSaysImage && !sniffed) return { ok: false, reason: `not_an_image:${contentType ?? 'no-content-type'}`, contentType };
  if (input.bytes.length > 0 && !sniffed && /^\s*</.test(new TextDecoder().decode(input.bytes.subarray(0, 64)))) {
    // Labelled image/* but the body is markup: an error page behind a lying header.
    return { ok: false, reason: 'markup_body', contentType };
  }
  const width = sniffed?.width;
  const height = sniffed?.height;
  if (typeof width === 'number' && typeof height === 'number' && (width < min.width || height < min.height)) {
    return { ok: false, reason: `too_small:${width}x${height}`, contentType, format: sniffed?.format, width, height };
  }
  if (typeof width === 'number' && width === height && width <= MAX_LOGO_SIDE) {
    return { ok: false, reason: `logo:${width}x${height}`, contentType, format: sniffed?.format, width, height };
  }
  return { ok: true, contentType, format: sniffed?.format, width, height };
}

/** GET the first PROBE_BYTES of `url` (SSRF-safe) and judge it. Never throws. */
export async function probeImage(
  url: string,
  opts: { fetchImpl?: typeof safeFetch; timeoutMs?: number } = {},
): Promise<ImageVerdict> {
  const doFetch = opts.fetchImpl ?? safeFetch;
  try {
    const { response } = await doFetch(url, {
      method: 'GET',
      timeoutMs: opts.timeoutMs ?? 8_000,
      headers: { 'User-Agent': UA, Accept: BROWSER_IMAGE_ACCEPT, Range: `bytes=0-${PROBE_BYTES - 1}` },
    });
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body?.getReader();
    if (reader && response.status < 400) {
      while (total < PROBE_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
      }
    }
    try { await reader?.cancel(); } catch { /* ignore */ }
    const bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
    return {
      ...judgeImage({ status: response.status, contentType: response.headers.get('content-type'), bytes }),
      status: response.status,
      bytes: response.status < 400 ? weightOf(response.status, response.headers) : undefined,
    };
  } catch (err) {
    return { ok: false, status: 0, reason: `unreachable:${(err as Error).message?.slice(0, 60) ?? 'error'}` };
  }
}

/**
 * What a probe means for a media item:
 * - `ok`: an image of photo size (or of unknown size);
 * - `bad`: certainly not a photo (a page, markup, SVG, a logo, too small);
 * - `http-error`: a 4xx/5xx — only a second failure in the same run makes it
 *   bad (scripts/check-new-media.ts retries it), since a CDN hiccup is not
 *   a broken picture;
 * - `unknown`: nothing learnt — no answer, a timeout, a 429, or a 401/403/406.
 *
 * A 401/403 is never taken as a broken picture. Measured 2026-12-20 on the
 * 136 homepage photos: BBC ichef (10 photos) answers 403 to any client that
 * is not a browser, and static.dw.com and img.hoodline.com answered 403 to
 * Node's fetch but 206 with the image to curl, whatever the User-Agent (bot
 * detection on the client, not a missing file). The reader's browser gets
 * the picture, so hiding it on a 403 would hide good photos. A 406 is the
 * same refusal: ReliefWeb's maps answered it on 2026-12-22 to a client that
 * asks with the browser's own `Accept`.
 */
export type ProbeOutcome = 'ok' | 'bad' | 'http-error' | 'unknown';

export function probeOutcome(v: ImageVerdict): ProbeOutcome {
  if (v.ok) return 'ok';
  const status = v.status ?? Number(v.reason?.match(/^http_(\d+)$/)?.[1] ?? NaN);
  if (!v.reason || v.reason.startsWith('unreachable') || status === 0) return 'unknown';
  if (Number.isFinite(status) && status >= 400) {
    if (status === 429 || status === 408 || status === 401 || status === 403 || status === 406) return 'unknown';
    return 'http-error';
  }
  return 'bad';
}
