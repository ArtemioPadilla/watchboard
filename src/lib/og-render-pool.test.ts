/**
 * The OG render pool (B-02): a native crash while rendering one OG image must
 * not take the build down. The renderer runs in child processes; these tests
 * replace it with tests/fixtures/og-fake-renderer.mjs, which really calls
 * process.abort() — the same SIGABRT glibc raises on heap corruption — so a
 * pool that rendered in-process or in a Worker thread would kill vitest here.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { createRenderPool, renderOgPng, setOgRenderPool, type RenderPool } from './og-render-pool';
import { fallbackOgPng, parseHexColor } from './og-fallback-png';

const FAKE = join(process.cwd(), 'tests/fixtures/og-fake-renderer.mjs');
const REAL = join(process.cwd(), 'src/lib/og-render-worker.mjs');

const pools: RenderPool[] = [];
function pool(mode: string, opts: Partial<Parameters<typeof createRenderPool>[0]> = {}) {
  const p = createRenderPool({ workerPath: FAKE, workerArgs: [mode], log: () => {}, stderr: 'ignore', ...opts });
  pools.push(p);
  return p;
}
const text = (o: { ok: boolean; png?: Buffer }) => (o.ok && o.png ? o.png.toString() : null);

afterEach(async () => {
  setOgRenderPool(undefined);
  await Promise.all(pools.splice(0).map((p) => p.close()));
  vi.restoreAllMocks();
});

describe('createRenderPool', () => {
  it('renders in one long-lived child', async () => {
    const p = pool('echo');
    const outs = [];
    for (const svg of ['<a/>', '<b/>', '<c/>']) outs.push(await p.render(svg, 1200));
    expect(outs.map(text)).toEqual(['PNG:<a/>', 'PNG:<b/>', 'PNG:<c/>']);
    expect(outs.every((o) => o.attempts === 1)).toBe(true);
    expect(p.stats.spawned).toBe(1);
    expect(p.stats.crashes).toBe(0);
  }, 20_000);

  it('survives a renderer that aborts: retries once on a fresh child, then reports failure', async () => {
    const log = vi.fn();
    const p = pool('abort-always', { log });
    const out = await p.render('<svg/>', 1200, '/og/some-tracker.png');

    expect(out.ok).toBe(false);
    expect(out.attempts).toBe(2);
    if (!out.ok) expect(out.error).toMatch(/SIGABRT/);
    expect(p.stats).toMatchObject({ spawned: 2, crashes: 2, retries: 1, failures: 1 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatch(/\/og\/some-tracker\.png: .*SIGABRT.*attempt 1 of 2.*retrying/);
  }, 20_000);

  it('a crash followed by a good retry yields the real render from a new process', async () => {
    const marker = join(mkdtempSync(join(tmpdir(), 'og-pool-')), 'crashed');
    const p = pool(`abort-once:${marker}`);
    const out = await p.render('<svg/>', 1200);

    expect(out.ok).toBe(true);
    expect(out.attempts).toBe(2);
    const crashedPid = readFileSync(marker, 'utf8');
    expect(text(out)).toMatch(/^PNG:<svg\/>\|pid=\d+$/);
    expect(text(out)).not.toContain(`pid=${crashedPid}`);
    expect(p.stats).toMatchObject({ spawned: 2, crashes: 1, retries: 1, failures: 0 });
  }, 20_000);

  it('one crashing image does not take its neighbours with it', async () => {
    const p = pool('abort-on:BOOM', { size: 2 });
    const outs = await Promise.all(['<1/>', '<BOOM/>', '<2/>', '<3/>', '<4/>'].map((s) => p.render(s, 1200)));
    expect(outs.map((o) => o.ok)).toEqual([true, false, true, true, true]);
    expect(outs.map(text)).toEqual(['PNG:<1/>', null, 'PNG:<2/>', 'PNG:<3/>', 'PNG:<4/>']);
    expect(p.stats.crashes).toBe(2);
  }, 20_000);

  it('does not retry an SVG the renderer rejected with an error (deterministic)', async () => {
    const p = pool('error');
    const out = await p.render('<not-svg', 1200);
    expect(out).toMatchObject({ ok: false, attempts: 1, error: 'Error: SVG data parsing failed' });
    expect(p.stats).toMatchObject({ spawned: 1, crashes: 0, retries: 0 });
  }, 20_000);

  it('kills and retries a renderer that never answers', async () => {
    const p = pool('hang', { timeoutMs: 300 });
    const out = await p.render('<svg/>', 1200);
    expect(out).toMatchObject({ ok: false, attempts: 2 });
    if (!out.ok) expect(out.error).toMatch(/did not answer within 300 ms/);
    expect(p.stats).toMatchObject({ spawned: 2, crashes: 2 });
  }, 20_000);

  it('never runs more children at once than its size', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'og-pool-track-'));
    const p = pool(`track:${dir}:150`, { size: 2 });
    const outs = await Promise.all(Array.from({ length: 6 }, (_, i) => p.render(`<${i}/>`, 1200)));

    const inFlight = outs.map((o) => Number(/inFlight=(\d+)/.exec(text(o) ?? '')![1]));
    const pids = new Set(outs.map((o) => /pid=(\d+)/.exec(text(o) ?? '')![1]));
    expect(Math.max(...inFlight)).toBe(2);
    expect(pids.size).toBe(2);
    expect(p.stats).toMatchObject({ spawned: 2, maxActive: 2 });
  }, 20_000);

  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">' +
    '<defs><linearGradient id="g"><stop offset="0" stop-color="#0d1117"/><stop offset="1" stop-color="#1f3a5f"/></linearGradient></defs>' +
    '<rect width="1200" height="630" fill="url(#g)"/><rect width="1200" height="4" fill="#f85149"/>' +
    '<circle cx="600" cy="315" r="120" fill="rgba(88,166,255,0.6)"/></svg>';

  it('the real renderer returns a smaller palette PNG of the same picture', async () => {
    const expected = new Resvg(SVG, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();

    const p = createRenderPool({ workerPath: REAL });
    pools.push(p);
    const out = await p.render(SVG, 1200);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.png.length).toBeLessThan(expected.length);
    const meta = await sharp(out.png).metadata();
    expect(meta).toMatchObject({ format: 'png', width: 1200, height: 630, isPalette: true });
    // Same picture: mean channel error of a few levels (dithering moves single pixels more).
    const a = await sharp(expected).removeAlpha().raw().toBuffer();
    const b = await sharp(out.png).removeAlpha().raw().toBuffer();
    expect(b.length).toBe(a.length);
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    expect(sum / a.length).toBeLessThan(3);
  }, 20_000);

  it('OG_PNG_TRUECOLOR=1 returns the in-process resvg bytes unchanged', async () => {
    const expected = new Resvg(SVG, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
    const prev = process.env.OG_PNG_TRUECOLOR;
    process.env.OG_PNG_TRUECOLOR = '1';
    try {
      const p = createRenderPool({ workerPath: REAL });
      pools.push(p);
      const out = await p.render(SVG, 1200);
      expect(out.ok && Buffer.compare(out.png, expected)).toBe(0);
    } finally {
      if (prev === undefined) delete process.env.OG_PNG_TRUECOLOR;
      else process.env.OG_PNG_TRUECOLOR = prev;
    }
  }, 20_000);
});

describe('renderOgPng', () => {
  it('returns null and warns with the route when the renderer keeps crashing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setOgRenderPool(pool('abort-always'));
    const png = await renderOgPng('<svg/>', 1200, '/og/iran-conflict/2026-12-01-x.png');
    expect(png).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^::warning title=OG image fell back::\/og\/iran-conflict\/2026-12-01-x\.png .*2 attempt\(s\).*SIGABRT/),
    );
  }, 20_000);
});

describe('fallbackOgPng', () => {
  it('is a valid 1200x630 PNG: dark card with the accent bar on top', async () => {
    const png = fallbackOgPng('#f85149');
    const meta = await sharp(png).metadata();
    expect(meta).toMatchObject({ format: 'png', width: 1200, height: 630 });
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    expect(px(10, 0)).toEqual([0xf8, 0x51, 0x49]);
    expect(px(1199, 3)).toEqual([0xf8, 0x51, 0x49]);
    expect(px(10, 4)).toEqual([0x0d, 0x11, 0x17]);
    expect(px(600, 629)).toEqual([0x0d, 0x11, 0x17]);
  });

  it('falls back to the default accent for a missing or malformed color', () => {
    expect(parseHexColor(undefined)).toEqual([0x58, 0xa6, 0xff]);
    expect(parseHexColor('red')).toEqual([0x58, 0xa6, 0xff]);
    expect(parseHexColor('#abc')).toEqual([0xaa, 0xbb, 0xcc]);
    expect(fallbackOgPng('nope').equals(fallbackOgPng())).toBe(true);
  });
});
