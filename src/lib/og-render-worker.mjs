/**
 * og-render-worker.mjs — child process that renders OG card SVGs with
 * @resvg/resvg-js. Started by src/lib/og-render-pool.ts with
 * child_process.fork; one process serves many images.
 *
 * Isolation rationale (docs/reviews/2026-12, B-02): resvg is a native addon.
 * This used to be a Worker thread, but a Worker shares the build process's
 * native heap, so a glibc abort ("malloc(): unaligned tcache chunk", exit 134)
 * or a segfault (exit 139) still killed the whole Astro build. A child process
 * has its own heap: if it dies, the pool retries that image once on a fresh
 * child and then emits a fallback PNG, and the build goes on.
 *
 * The render call is exactly the one the OG pages used to make in-process;
 * its PNG is then re-encoded as a palette PNG with sharp (already a direct
 * dependency), same 1200×630, same .png route and content type. resvg's
 * truecolour PNG of a tracker card (satellite photo behind the text) is
 * 0.8–1.0 MB; the 256-colour version is ~250 KB and an event card goes from
 * ~44 to ~13 KB. In December 2026 those cards were a sixth of the Pages
 * artifact that is capped at 1 GB. If sharp cannot load or fails on an
 * image, the resvg PNG is sent unchanged: a heavier card, never a missing one.
 *
 * Protocol (IPC, serialization: 'advanced'):
 *   ← { id: number; svg: string; width: number }
 *   → { id; ok: true;  png: Uint8Array }   — success
 *   → { id; ok: false; error: string }     — handled error (invalid SVG)
 */
import { Resvg } from '@resvg/resvg-js';

if (typeof process.send !== 'function') {
  console.error('og-render-worker.mjs must be started with child_process.fork (it needs an IPC channel)');
  process.exit(2);
}

/**
 * Palette PNG settings. Quality 95 lets libimagequant use the full 256
 * colours on a tracker card's photo: at 80 it settled on ~90 and the earth
 * texture and the dark fade posterized into visible bands (round-2 audit,
 * 2026-12-19). About +60 KB per tracker card (~250 KB instead of ~190 KB);
 * text-only event cards stay small either way.
 */
const PALETTE_PNG = { palette: true, quality: 95, effort: 7, compressionLevel: 9 };

let sharpPromise;
function loadSharp() {
  sharpPromise ??= import('sharp')
    .then((m) => {
      const sharp = m.default ?? m;
      // One libvips thread per child: the pool already runs several children.
      sharp.concurrency(1);
      sharp.cache(false);
      return sharp;
    })
    .catch((err) => {
      console.warn(`og-render-worker: sharp unavailable, OG PNGs stay truecolour (${String(err)})`);
      return null;
    });
  return sharpPromise;
}

async function quantise(png) {
  if (process.env.OG_PNG_TRUECOLOR === '1') return png;
  const sharp = await loadSharp();
  if (!sharp) return png;
  try {
    const out = await sharp(png).png(PALETTE_PNG).toBuffer();
    return out.length < png.length ? out : png;
  } catch (err) {
    console.warn(`og-render-worker: palette encoding failed, sending truecolour PNG (${String(err)})`);
    return png;
  }
}

process.on('message', async (msg) => {
  const { id, svg, width } = msg;
  let png;
  try {
    const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } });
    png = resvg.render().asPng();
  } catch (err) {
    process.send({ id, ok: false, error: String(err) });
    return;
  }
  const out = await quantise(png);
  // A plain copy: resvg's buffer is backed by native memory; copying keeps
  // the reply an ordinary Uint8Array whatever the buffer's origin.
  process.send({ id, ok: true, png: new Uint8Array(out) });
});

process.on('disconnect', () => process.exit(0));
