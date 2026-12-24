/**
 * CLI render script for Watchboard daily video.
 *
 * Usage: cd video && npx tsx render.ts
 *        cd video && npx tsx render.ts --mode positive
 *        cd video && npx tsx render.ts --mode positive --dry-run
 *
 * Fetches breaking data, bundles the Remotion project, and renders to MP4.
 * Every step has graceful fallbacks so we always produce SOMETHING.
 *
 * Flags:
 *   --mode <conflict|positive>  Video scoring mode (default: conflict)
 *   --theme <dark|day>          Override visual theme (default: auto from mode)
 *   --dry-run                   Fetch and print scored trackers, then exit without rendering
 */
import { execSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { BreakingData } from './src/data/types.js';
import { SAMPLE_DATA } from './src/data/types.js';
import { calculateDuration } from './src/Video.js';
import { calculateHookDuration } from './src/HookVideo.js';
import { selectCut } from './src/select-cut.js';
import type { VideoMode } from './src/data/fetch-breaking.js';

const ROOT_DIR = resolve(import.meta.dirname ?? '.');
const DATA_PATH = resolve(ROOT_DIR, 'src/data/breaking.json');
const OUTPUT_DIR = resolve(ROOT_DIR, 'output');
const ENTRY_POINT = resolve(ROOT_DIR, 'src/Root.tsx');
const NARRATION_PATH = resolve(ROOT_DIR, 'src/assets/narration.mp3');

type ThemeName = 'dark' | 'day';

/**
 * Exit status for "nothing new enough to brief today" (BreakingData.skipped).
 * Not an error and not a success: daily-video.yml turns it into a `skip`
 * output and every publishing step after the render stands down. 78 is
 * the code GitHub's old neutral-exit convention used; far from tsx's 1.
 */
const SKIP_EXIT_CODE = 78;

function parseCliFlags(): { mode: VideoMode; dryRun: boolean; theme: ThemeName } {
  const args = process.argv.slice(2);
  let mode: VideoMode = 'conflict';
  let dryRun = false;
  let themeOverride: ThemeName | null = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--mode' && i + 1 < args.length) {
      const value = args[i + 1];
      if (value === 'positive' || value === 'conflict') {
        mode = value;
      } else {
        console.warn(`Unknown mode "${value}", defaulting to "conflict"`);
      }
      i++;
    } else if (args[i] === '--theme' && i + 1 < args.length) {
      const value = args[i + 1];
      if (value === 'dark' || value === 'day') {
        themeOverride = value;
      } else {
        console.warn(`Unknown theme "${value}", ignoring`);
      }
      i++;
    } else if (args[i] === '--dry-run') {
      dryRun = true;
    }
  }

  // Auto-select theme from mode unless explicitly overridden
  const theme: ThemeName = themeOverride ?? (mode === 'positive' ? 'day' : 'dark');

  return { mode, dryRun, theme };
}

// Earth texture candidates by theme
const EARTH_TEXTURE_DARK = [
  resolve(ROOT_DIR, '../public/textures/earth-night-lights-nasa.jpg'),
  resolve(ROOT_DIR, '../public/textures/earth-dark-blend-4k.webp'),
  resolve(ROOT_DIR, '../public/textures/earth-dark-threejs.jpg'),
];

const EARTH_TEXTURE_DAY = [
  resolve(ROOT_DIR, '../public/textures/earth-day-4k.jpg'),          // 4K — best quality
  resolve(ROOT_DIR, '../public/textures/earth-day-atmos-2k.jpg'),
  resolve(ROOT_DIR, '../public/textures/earth-clouds-nasa-2k.jpg'),
  resolve(ROOT_DIR, '../public/textures/earth-solar-2k.jpg'),
];

interface DownloadedThumbnail {
  buf: Buffer;
  /** MIME type from the final HTTP response's Content-Type header (params stripped). */
  contentType: string;
}

async function downloadThumbnail(
  url: string,
  allowHtmlExtraction = true,
): Promise<DownloadedThumbnail | null> {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,text/html;q=0.8,*/*;q=0.5',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://www.google.com/',
  };

  try {
    const resp = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (ct.startsWith('image/')) {
      return { buf: Buffer.from(await resp.arrayBuffer()), contentType: ct };
    }
    // HTML article fallback: parse og:image and refetch the actual image.
    // Many AI-populated thumbnail fields point at article URLs by mistake.
    if (allowHtmlExtraction && ct.startsWith('text/html')) {
      const html = (await resp.text()).slice(0, 50_000); // first 50KB is enough for <head>
      const m =
        html.match(/<meta\s[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
        html.match(/<meta\s[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i) ||
        html.match(/<meta\s[^>]*name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i);
      if (m && m[1]) {
        let imgUrl = m[1].trim();
        if (imgUrl.startsWith('//')) imgUrl = 'https:' + imgUrl;
        if (imgUrl.startsWith('/')) {
          try { imgUrl = new URL(imgUrl, url).toString(); } catch { /* skip relative without base */ }
        }
        if (/^https?:\/\//.test(imgUrl)) {
          // Recurse once with allowHtmlExtraction=false to avoid loops
          return downloadThumbnail(imgUrl, false);
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const { mode, dryRun, theme } = parseCliFlags();

  // Set VIDEO_MODE env var so fetch-breaking.ts picks it up
  process.env.VIDEO_MODE = mode;

  console.log('=== Watchboard Video Renderer ===\n');
  console.log(`  Mode: ${mode} | Theme: ${theme}${dryRun ? ' (dry-run)' : ''}\n`);

  // Step 1: Fetch breaking data (with fallback to sample data)
  console.log('[1/4] Fetching breaking data...');
  let data: BreakingData;
  const dryRunFlag = dryRun ? ' --dry-run' : '';
  const skipFetch = process.env.SKIP_FETCH === '1';
  try {
    if (skipFetch && existsSync(DATA_PATH)) {
      console.log('  SKIP_FETCH=1 — using existing breaking.json');
      data = JSON.parse(readFileSync(DATA_PATH, 'utf-8'));
    } else {
      execSync(`npx tsx src/data/fetch-breaking.ts${dryRunFlag}`, {
        cwd: ROOT_DIR,
        stdio: 'inherit',
        env: { ...process.env, VIDEO_MODE: mode },
      });

      if (dryRun) {
        if (existsSync(DATA_PATH)) {
          data = JSON.parse(readFileSync(DATA_PATH, 'utf-8'));
        } else {
          data = SAMPLE_DATA;
        }
        console.log('\nDry-run complete. No video rendered.');
        return;
      }

      data = JSON.parse(readFileSync(DATA_PATH, 'utf-8'));
    }
  } catch (err) {
    console.warn('  Failed to fetch breaking data — using sample data:', (err as Error).message);
    data = SAMPLE_DATA;
  }

  // Too little new to brief (fetch-breaking.ts MIN_ITEMS). Stop here rather
  // than fall through to the sample-data fallback below, which would render
  // and publish placeholder trackers as today's news.
  if (data.skipped) {
    console.log(`\n[skip] ${data.skipped} — no ${mode} video today.`);
    process.exit(SKIP_EXIT_CODE);
  }

  // Validate data has usable trackers
  if (!data.trackers || data.trackers.length === 0) {
    console.warn('  No trackers in data — using sample data');
    data = SAMPLE_DATA;
  }

  // Mode-specific snapshot — render.ts is called twice in `make video-render-all`
  // and the second call overwrites breaking.json with the OTHER mode's
  // trackers. Caption builders (repost-daily-telegram.ts, daily-video.yml)
  // need to read the data that was used for THIS specific render, so we
  // freeze a copy here. Filename mirrors the user-facing name:
  //   conflict mode → breaking-data-breaking.json
  //   positive mode → breaking-data-progress.json
  const snapshotName = mode === 'positive' ? 'breaking-data-progress.json' : 'breaking-data-breaking.json';
  const snapshotPath = resolve(ROOT_DIR, 'src/data', snapshotName);
  try {
    const fs = await import('node:fs');
    fs.writeFileSync(snapshotPath, JSON.stringify(data, null, 2) + '\n');
  } catch (err) {
    console.warn(`  Failed to write snapshot ${snapshotName}:`, (err as Error).message);
  }

  // Download tracker thumbnails for Remotion (can't fetch external URLs during render)
  console.log('  Downloading tracker thumbnails...');
  const thumbnailDeadline = Date.now() + 30_000; // 30s total budget
  for (const tracker of data.trackers) {
    if (Date.now() > thumbnailDeadline) {
      console.warn('  Thumbnail download budget exhausted — skipping remaining');
      break;
    }
    try {
      for (const url of tracker.thumbnailUrls) {
        const result = await downloadThumbnail(url);
        if (result && result.buf.length > 5000) {
          // Prefer the actual Content-Type from the final HTTP response;
          // fall back to extension sniffing only when the header is missing.
          const ct =
            result.contentType ||
            (url.endsWith('.png') ? 'image/png' : url.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
          tracker.thumbnailBase64 = `data:${ct};base64,${result.buf.toString('base64')}`;
          console.log(`    ${tracker.name}: thumbnail downloaded (${(result.buf.length / 1024).toFixed(0)} KB)`);
          break;
        }
      }
    } catch (err) {
      console.warn(`    ${tracker.name}: thumbnail download error — skipping:`, (err as Error).message);
    }
    if (!tracker.thumbnailBase64) {
      console.log(`    ${tracker.name}: no thumbnail found, will use globe`);
    }
  }

  // Load GeoJSON for globe rendering
  let geoFeatures: unknown[] = [];
  try {
    const GEO_PATH = resolve(ROOT_DIR, '../public/geo/countries-110m.json');
    const geoData = JSON.parse(readFileSync(GEO_PATH, 'utf-8'));
    geoFeatures = geoData.features;
  } catch (err) {
    console.warn('  GeoJSON load failed — globe will render without countries:', (err as Error).message);
  }

  // Load earth texture as base64 data URL — day texture for positive mode, night for conflict
  const textureCandidates = (theme === 'day') ? EARTH_TEXTURE_DAY : EARTH_TEXTURE_DARK;
  let earthTexture = '';
  try {
    for (const texPath of textureCandidates) {
      if (existsSync(texPath)) {
        const texBuf = readFileSync(texPath);
        const ext = texPath.endsWith('.webp') ? 'webp' : texPath.endsWith('.png') ? 'png' : 'jpeg';
        earthTexture = `data:image/${ext};base64,${texBuf.toString('base64')}`;
        console.log(`  Earth texture: ${texPath.split('/').pop()} (${(texBuf.length / 1024).toFixed(0)} KB)`);
        break;
      }
    }
    if (!earthTexture) {
      console.warn('  No earth texture found — globe will use polygon fallback');
    }
  } catch (err) {
    console.warn('  Earth texture load failed — globe will use polygon fallback:', (err as Error).message);
  }

  // Music rotation: pick a track based on day-of-year
  const musicDir = resolve(ROOT_DIR, 'music');
  try {
    if (existsSync(musicDir)) {
      const musicFiles = readdirSync(musicDir).filter(f => f.endsWith('.mp3'));
      if (musicFiles.length > 0) {
        // Day-of-year computed in UTC so local timezone never shifts the pick
        const now = new Date();
        const dayOfYear =
          Math.floor((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86400000) + 1;
        const selectedMusic = musicFiles[dayOfYear % musicFiles.length];
        copyFileSync(resolve(musicDir, selectedMusic), resolve(ROOT_DIR, 'public/bg-music.mp3'));
        console.log(`  Music: ${selectedMusic}`);
      }
    }
  } catch (err) {
    console.warn('  Music rotation failed — using existing track:', (err as Error).message);
  }

  const trackerCount = Math.min(data.trackers.length, 3);
  /**
   * Which cut publishes — #243.
   *
   * `WatchboardDaily-Hook` has rendered alongside the daily brief since #228
   * so both could be compared before anything changed what goes out
   * unattended every night. Measured on the same data: both carry 15.0s of
   * news; the daily spends 8.0s on a logo intro and an outro, the hook 3.0s
   * on an on-screen CTA, and the hook has a real headline on screen at ~1s
   * against ~4s.
   *
   * The choice between them is a judgement about audience, so it lives in a
   * repository variable rather than in this file: `VIDEO_CUT=hook` switches
   * it, anything else (including unset) keeps today's behaviour. Same shape
   * as X_POSTING_ENABLED — the owner decides, the code does not.
   *
   * Breaking mode only. The progress brief is a different composition with a
   * day theme and no hook variant.
   */
  // Read the variable by name rather than handing over all of process.env:
  // scripts/list-env-vars.ts finds variables by matching `process.env.NAME`,
  // so passing the whole object would keep VIDEO_CUT out of the generated
  // table — invisible to the one document that is supposed to list it.
  const { cut, compositionId } = selectCut(mode, { VIDEO_CUT: process.env.VIDEO_CUT });
  const useHookCut = cut === 'hook';
  const durationInFrames = useHookCut ? calculateHookDuration(trackerCount) : calculateDuration(trackerCount);
  if (useHookCut) console.log('  Cut: hook-first (VIDEO_CUT=hook)');

  console.log(`\n  Date: ${data.date}`);
  console.log(`  Trackers: ${trackerCount}`);
  console.log(`  Duration: ${durationInFrames} frames (${(durationInFrames / 30).toFixed(1)}s)\n`);

  // Step 2: Bundle
  console.log('[2/4] Bundling Remotion project...');
  const bundled = await bundle({
    entryPoint: ENTRY_POINT,
  });

  // Step 3: Select composition with data
  console.log('[3/4] Selecting composition...');
  const composition = await selectComposition({
    serveUrl: bundled,
    id: compositionId,
    inputProps: { data, geoFeatures, earthTexture, theme },
  });

  // Override duration based on actual tracker count
  composition.durationInFrames = durationInFrames;

  // Step 4: Render (with retry)
  if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true });
  // Distinct filename per mode so 'breaking' and 'positive' renders don't
  // overwrite each other when run sequentially in the same working dir.
  // (The CI runs them in separate jobs / FS, but locally — and in the new
  // make video-render-all target — they share output/.)
  const modeSuffix = mode === 'positive' ? '-progress' : '';
  const outputPath = resolve(OUTPUT_DIR, `watchboard-${data.date}${modeSuffix}.mp4`);

  console.log(`[4/4] Rendering to ${outputPath}...`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await renderMedia({
        composition,
        serveUrl: bundled,
        codec: 'h264',
        outputLocation: outputPath,
        inputProps: { data, geoFeatures, earthTexture, theme },
      });
      break;
    } catch (err) {
      if (attempt === 0) {
        console.warn('  Render failed, retrying...', (err as Error).message);
      } else {
        throw err;
      }
    }
  }

  // Output validation
  const outputStat = statSync(outputPath);
  if (outputStat.size < 100_000) {
    throw new Error(`Output too small (${outputStat.size} bytes) — render likely failed`);
  }
  console.log(`  Output: ${(outputStat.size / 1024 / 1024).toFixed(1)} MB`);

  // Persist tracker history after successful render
  const { saveUsedTrackers } = await import('./src/data/fetch-breaking.js');
  const usedSlugs = data.trackers.map((t) => t.slug);
  saveUsedTrackers(usedSlugs);
  console.log(`  History updated: ${usedSlugs.join(', ')}`);

  // Step 5 (optional): Merge narration audio via ffmpeg
  if (existsSync(NARRATION_PATH)) {
    console.log('[5/5] Merging narration audio...');
    const finalPath = resolve(OUTPUT_DIR, `watchboard-${data.date}${modeSuffix}-final.mp4`);
    try {
      execSync(
        `ffmpeg -y -i "${outputPath}" -i "${NARRATION_PATH}" ` +
          `-filter_complex "[1:a]volume=0.9[narr];[0:a][narr]amix=inputs=2:duration=first" ` +
          `-c:v copy "${finalPath}"`,
        { cwd: ROOT_DIR, stdio: 'inherit' },
      );
      console.log(`Narration merged: ${finalPath}`);
    } catch {
      console.warn('ffmpeg narration merge failed — video without narration is still available');
    }
  }

  console.log(`\nDone! Video saved to: ${outputPath}`);
  console.log(`Duration: ${(durationInFrames / 30).toFixed(1)}s`);
  console.log(`Resolution: 1080x1920 (9:16 vertical)`);
}

main().catch((err) => {
  console.error('Render failed:', err);
  process.exit(1);
});
