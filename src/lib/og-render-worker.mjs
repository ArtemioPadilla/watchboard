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
 * The render call is exactly the one the OG pages used to make in-process, so
 * a successful render is byte-identical.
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

process.on('message', (msg) => {
  const { id, svg, width } = msg;
  let reply;
  try {
    const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } });
    const pngBuffer = resvg.render().asPng();
    // A plain copy: resvg's buffer is backed by native memory; copying keeps
    // the reply an ordinary Uint8Array whatever the buffer's origin.
    reply = { id, ok: true, png: new Uint8Array(pngBuffer) };
  } catch (err) {
    reply = { id, ok: false, error: String(err) };
  }
  process.send(reply);
});

// The parent went away (build finished or was killed): do not linger.
process.on('disconnect', () => process.exit(0));
