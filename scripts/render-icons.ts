/**
 * render-icons.ts — rasterise the site mark (public/favicon.svg) and its
 * small-size variant (public/favicon-small.svg) into the files browsers,
 * phones and the web app manifest ask for. Run after editing either SVG:
 *
 *   npx tsx scripts/render-icons.ts
 *
 * Large sizes (app icons, Apple touch icon) come from the full mark; 16-48 px
 * (favicon.ico, favicon-32.png) from the simplified one, whose sweep, glow
 * and blips would blur into noise there. favicon.ico holds 16, 32 and 48 px
 * PNGs, an ICO layout every current browser reads.
 */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PUBLIC = join(process.cwd(), 'public');
const full = readFileSync(join(PUBLIC, 'favicon.svg'), 'utf8');
const small = readFileSync(join(PUBLIC, 'favicon-small.svg'), 'utf8');
const png = (svg: string, width: number): Buffer => Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng());

export function ico(images: [number, Buffer][]): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const dir: Buffer[] = [];
  for (const [size, data] of images) {
    const d = Buffer.alloc(16);
    d.writeUInt8(size >= 256 ? 0 : size, 0);
    d.writeUInt8(size >= 256 ? 0 : size, 1);
    d.writeUInt16LE(1, 4);
    d.writeUInt16LE(32, 6);
    d.writeUInt32LE(data.length, 8);
    d.writeUInt32LE(offset, 12);
    offset += data.length;
    dir.push(d);
  }
  return Buffer.concat([head, ...dir, ...images.map(([, data]) => data)]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outputs: [string, string, number][] = [
    ['icons/icon-192.png', full, 192],
    ['icons/icon-512.png', full, 512],
    ['icons/icon-512-maskable.png', full, 512],
    ['apple-touch-icon.png', full, 180],
    ['favicon-32.png', small, 32],
  ];
  for (const [file, svg, width] of outputs) writeFileSync(join(PUBLIC, file), png(svg, width));
  writeFileSync(join(PUBLIC, 'favicon.ico'), ico([16, 32, 48].map((s) => [s, png(small, s)])));
  console.log(`wrote ${outputs.length + 1} files to public/`);
}
