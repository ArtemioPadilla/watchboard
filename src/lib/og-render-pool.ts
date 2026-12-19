/**
 * og-render-pool.ts — renders OG card SVGs to PNG in child processes.
 *
 * Why a child process and not a Worker thread (docs/reviews/2026-12, B-02):
 * four of 131 deploy builds died with exit 134, glibc aborting on a corrupted
 * heap ("malloc(): unaligned tcache chunk", "double free or corruption") while
 * rendering /og/*.png. @resvg/resvg-js is a native addon. A Worker thread
 * shares the process's native heap, so a native fault inside it — or a
 * corruption it leaves behind for the next malloc anywhere in the process —
 * still aborts the whole Astro build. A child process has its own heap: when
 * it dies, only the image it was rendering is lost.
 *
 * Contract:
 *   - at most `size` children render at once; further requests queue;
 *   - children are long-lived (one fork serves many images) and are replaced
 *     when they die;
 *   - an image whose child dies (signal, non-zero exit, IPC failure) or does
 *     not answer within `timeoutMs` is retried once on a fresh child
 *     (`maxAttempts` = 2). A handled error — resvg throwing on an invalid SVG —
 *     is deterministic and is not retried;
 *   - `render()` never rejects: it resolves `{ ok: false, error, attempts }`
 *     and the caller emits its fallback PNG and a warning naming the image.
 *
 * The child (src/lib/og-render-worker.mjs) makes exactly the call the pages
 * made in-process, `new Resvg(svg, { fitTo: { mode: 'width', value } })
 * .render().asPng()`, then re-encodes it as a palette PNG with sharp
 * (0.86 MB → 0.19 MB for a tracker card; same size and route). Set
 * OG_PNG_TRUECOLOR=1 to get resvg's truecolour bytes unchanged.
 *
 * The child entry is plain .mjs resolved from process.cwd() at runtime, so
 * Vite/Astro never bundle or transform it (same as the Worker it replaces).
 */
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

export type RenderOutcome =
  | { ok: true; png: Buffer; attempts: number }
  | { ok: false; error: string; attempts: number };

export interface RenderPoolOptions {
  /** Child entry script (absolute path). */
  workerPath: string;
  /** Extra argv for the child (tests use it to pick a fake renderer's mode). */
  workerArgs?: string[];
  /** Maximum number of children rendering at the same time. */
  size?: number;
  /** A child that has not answered after this long is killed and counted as a crash. */
  timeoutMs?: number;
  /** Attempts per image, counting the first. 2 = one retry after a crash. */
  maxAttempts?: number;
  /** The child's stderr. 'inherit' (default) puts a native abort message in the build log. */
  stderr?: 'inherit' | 'ignore';
  /** Where crash/retry notes go. Defaults to console.warn. */
  log?: (message: string) => void;
}

export interface RenderPool {
  render(svg: string, width: number, label?: string): Promise<RenderOutcome>;
  /** Kill every child. Pending requests resolve as failures. */
  close(): Promise<void>;
  readonly stats: { spawned: number; crashes: number; retries: number; failures: number; maxActive: number };
}

interface Job {
  id: number;
  svg: string;
  width: number;
  label: string;
  attempts: number;
  resolve: (outcome: RenderOutcome) => void;
}

interface Slot {
  child: ChildProcess | null;
  job: Job | null;
  timer: ReturnType<typeof setTimeout> | null;
}

interface ChildReply {
  id: number;
  ok: boolean;
  png?: Uint8Array;
  error?: string;
}

export const DEFAULT_POOL_SIZE = 2;
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_ATTEMPTS = 2;

export function createRenderPool(options: RenderPoolOptions): RenderPool {
  const size = Math.max(1, Math.floor(options.size ?? DEFAULT_POOL_SIZE));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const log = options.log ?? ((m: string) => console.warn(m));

  const slots: Slot[] = Array.from({ length: size }, () => ({ child: null, job: null, timer: null }));
  const queue: Job[] = [];
  const stats = { spawned: 0, crashes: 0, retries: 0, failures: 0, maxActive: 0 };
  let nextId = 1;
  let closed = false;

  // An idle child must not keep the build's event loop alive, and a busy one
  // must: nothing else holds the loop open while a render is in flight.
  function setRef(child: ChildProcess, on: boolean) {
    const channel = child.channel as { ref?: () => void; unref?: () => void } | null | undefined;
    if (on) {
      child.ref();
      channel?.ref?.();
    } else {
      child.unref();
      channel?.unref?.();
    }
  }

  function spawn(slot: Slot): ChildProcess {
    const child = fork(options.workerPath, options.workerArgs ?? [], {
      // Do not inherit the parent's loaders (vite-node, tsx): the child is
      // plain ESM and only needs Node.
      execArgv: [],
      // Structured clone over IPC: the PNG comes back as bytes, not as a JSON
      // array of numbers.
      serialization: 'advanced',
      // The child's stderr is the build log's: a glibc abort message lands
      // next to our warning.
      stdio: ['ignore', 'inherit', options.stderr ?? 'inherit', 'ipc'],
    });
    stats.spawned++;

    child.on('message', (msg: ChildReply) => {
      const job = slot.job;
      if (slot.child !== child || !job || msg?.id !== job.id) return;
      if (msg.ok && msg.png) {
        const png = Buffer.from(msg.png.buffer, msg.png.byteOffset, msg.png.byteLength);
        finish(slot, { ok: true, png, attempts: job.attempts });
      } else {
        stats.failures++;
        finish(slot, { ok: false, error: msg.error ?? 'renderer returned an error', attempts: job.attempts });
      }
    });

    const onDeath = (reason: string) => {
      if (slot.child !== child) return;
      slot.child = null;
      if (!child.killed && child.exitCode === null) child.kill('SIGKILL');
      if (slot.job) crashed(slot, reason);
    };
    child.on('exit', (code, signal) => onDeath(`renderer process exited with ${signal ?? `code ${code}`}`));
    child.on('error', (err) => onDeath(`renderer process error: ${err.message}`));
    return child;
  }

  function clearTimer(slot: Slot) {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
  }

  function finish(slot: Slot, outcome: RenderOutcome) {
    const job = slot.job!;
    clearTimer(slot);
    slot.job = null;
    if (slot.child) setRef(slot.child, false);
    job.resolve(outcome);
    pump();
  }

  function crashed(slot: Slot, reason: string) {
    const job = slot.job!;
    clearTimer(slot);
    slot.job = null;
    stats.crashes++;
    if (!closed && job.attempts < maxAttempts) {
      stats.retries++;
      log(`[og] ${job.label}: ${reason} (attempt ${job.attempts} of ${maxAttempts}); retrying on a fresh renderer process`);
      queue.unshift(job);
    } else {
      stats.failures++;
      job.resolve({ ok: false, error: reason, attempts: job.attempts });
    }
    pump();
  }

  function start(slot: Slot, job: Job) {
    if (!slot.child) slot.child = spawn(slot);
    const child = slot.child;
    slot.job = job;
    job.attempts++;
    setRef(child, true);
    const active = slots.filter((s) => s.job).length;
    if (active > stats.maxActive) stats.maxActive = active;

    slot.timer = setTimeout(() => {
      if (slot.job !== job) return;
      // Kill first, then account: the exit handler sees slot.child already
      // cleared and does not count the crash twice.
      slot.child = null;
      child.kill('SIGKILL');
      crashed(slot, `renderer process did not answer within ${timeoutMs} ms`);
    }, timeoutMs);

    try {
      child.send({ id: job.id, svg: job.svg, width: job.width }, (err) => {
        if (err && slot.job === job && slot.child === child) {
          slot.child = null;
          child.kill('SIGKILL');
          crashed(slot, `could not send the SVG to the renderer process: ${err.message}`);
        }
      });
    } catch (err) {
      if (slot.job === job && slot.child === child) {
        slot.child = null;
        child.kill('SIGKILL');
        crashed(slot, `could not send the SVG to the renderer process: ${(err as Error).message}`);
      }
    }
  }

  function pump() {
    while (queue.length > 0) {
      const slot = slots.find((s) => !s.job);
      if (!slot) return;
      start(slot, queue.shift()!);
    }
  }

  return {
    stats,
    render(svg, width, label = 'og image') {
      return new Promise<RenderOutcome>((resolve) => {
        if (closed) {
          resolve({ ok: false, error: 'render pool is closed', attempts: 0 });
          return;
        }
        queue.push({ id: nextId++, svg, width, label, attempts: 0, resolve });
        pump();
      });
    },
    async close() {
      closed = true;
      for (const job of queue.splice(0)) job.resolve({ ok: false, error: 'render pool is closed', attempts: job.attempts });
      await Promise.all(
        slots.map(async (slot) => {
          const child = slot.child;
          if (!child) return;
          const exited = new Promise<void>((r) => (child.exitCode !== null || child.signalCode !== null ? r() : child.once('exit', () => r())));
          child.kill('SIGKILL');
          await exited;
        }),
      );
    },
  };
}

// ── Shared pool for the OG routes ──
// Both OG endpoints use one pool, so the concurrency bound holds for the
// whole build. It lives on globalThis because Astro may bundle the two routes
// into separate chunks, each with its own copy of this module.
const POOL_KEY = Symbol.for('watchboard.ogRenderPool');
type PoolHolder = { [POOL_KEY]?: RenderPool };

export function ogRenderPool(): RenderPool {
  const holder = globalThis as PoolHolder;
  if (!holder[POOL_KEY]) {
    holder[POOL_KEY] = createRenderPool({
      workerPath: join(process.cwd(), 'src/lib/og-render-worker.mjs'),
    });
  }
  return holder[POOL_KEY]!;
}

/** Tests: replace the shared pool (pass undefined to go back to the default). */
export function setOgRenderPool(pool: RenderPool | undefined): void {
  (globalThis as PoolHolder)[POOL_KEY] = pool;
}

/**
 * Render one OG card, or say why not. Callers turn `null` into their fallback
 * PNG; the warning (a GitHub annotation in the deploy log) names the route so
 * a degraded card is visible instead of a quiet green build.
 */
export async function renderOgPng(svg: string, width: number, route: string): Promise<Buffer | null> {
  const outcome = await ogRenderPool().render(svg, width, route);
  if (outcome.ok) return outcome.png;
  console.warn(
    `::warning title=OG image fell back::${route} was emitted as the fallback PNG after ${outcome.attempts} attempt(s): ${outcome.error}`,
  );
  return null;
}
