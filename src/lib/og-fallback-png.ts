/**
 * og-fallback-png.ts — the PNG an OG route emits when its card could not be
 * rendered (the renderer process crashed twice, timed out, or rejected the
 * SVG; see og-render-pool.ts).
 *
 * Deliberately built without any native image library: it runs exactly when
 * a native renderer has just failed, inside the build process whose heap the
 * child-process isolation exists to protect. It used to be composed with
 * sharp, which rasterises its SVG overlay with librsvg in this process. This
 * is a hand-encoded PNG (zlib for the IDAT stream, which Node ships): a dark
 * 1200x630 card with the tracker's accent bar on top, the shape every card
 * shares. No text — a crawler gets a valid image of the right size, and the
 * build log gets a warning naming the route.
 */
import { deflateSync } from 'node:zlib';

export const FALLBACK_WIDTH = 1200;
export const FALLBACK_HEIGHT = 630;
const ACCENT_HEIGHT = 4;
const BG: [number, number, number] = [0x0d, 0x11, 0x17]; // #0d1117, the cards' background
const DEFAULT_ACCENT = '#58a6ff';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** '#rgb' or '#rrggbb' → [r, g, b]; anything else → the default accent. */
export function parseHexColor(color: string | undefined): [number, number, number] {
  let hex = (color ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(hex)) hex = DEFAULT_ACCENT.slice(1);
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

const cache = new Map<string, Buffer>();

/** A 1200x630 RGB PNG: background #0d1117 with a 4 px accent bar on top. */
export function fallbackOgPng(accentColor?: string): Buffer {
  const [ar, ag, ab] = parseHexColor(accentColor);
  const key = `${ar},${ag},${ab}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const stride = 1 + FALLBACK_WIDTH * 3; // filter byte + RGB
  const raw = Buffer.alloc(stride * FALLBACK_HEIGHT);
  for (let y = 0; y < FALLBACK_HEIGHT; y++) {
    const [r, g, b] = y < ACCENT_HEIGHT ? [ar, ag, ab] : BG;
    const row = y * stride;
    raw[row] = 0; // filter: none
    for (let x = 0; x < FALLBACK_WIDTH; x++) {
      const p = row + 1 + x * 3;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(FALLBACK_WIDTH, 0);
  ihdr.writeUInt32BE(FALLBACK_HEIGHT, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  cache.set(key, png);
  return png;
}
