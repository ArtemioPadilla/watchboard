/**
 * Re-post today's progress brief to Telegram with the caption logic of
 * daily-video.yml. By hand, after `make video-render-progress`, to fix a
 * botched daily post — overwrites nothing, just sends a new message. The brief
 * and the deep dive are published by video-formats.yml, not from here.
 *
 * Usage:
 *   TELEGRAM_BOT_TOKEN=xxx TELEGRAM_CHANNEL_ID=@watchboard_dev \
 *     npx tsx scripts/repost-daily-telegram.ts [YYYY-MM-DD]
 *
 *   With --dry-run prints the caption and exits without sending.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { labelVideoCaption } from './lib/telegram-video.js';
import { buildTelegramVideoCaption, loadCaseLexicon } from './lib/video-caption.js';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Auto-load credentials from .env at the repo root (gitignored). No dotenv
// dep — minimal parser supports KEY=value lines, # comments, blank lines,
// and surrounding quotes. Existing process.env values win over .env.
function loadDotenv(path: string): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] == null) process.env[key] = val;
  }
}
loadDotenv(resolve(ROOT_DIR, '.env'));
const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const dateArg = argv.find(a => /^\d{4}-\d{2}-\d{2}$/.test(a));
const date = dateArg ?? new Date().toISOString().slice(0, 10);

// Written by `render.ts --mode positive`: the caption then matches that render.
const SNAPSHOT = resolve(ROOT_DIR, 'video/src/data/breaking-data-progress.json');

/** The same caption the workflow sends (scripts/lib/video-caption.ts), with its AI label line (E6-01). */
function buildCaption(): string | null {
  if (!existsSync(SNAPSHOT)) return null;
  const data = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  if (!Array.isArray(data?.trackers) || data.trackers.length === 0) return null;
  return labelVideoCaption(buildTelegramVideoCaption(
    { date: typeof data.date === 'string' ? data.date : date, trackers: data.trackers },
    'progress',
    loadCaseLexicon(resolve(ROOT_DIR, 'trackers')),
  ));
}

/** The narrated MP4 when there is one, else the silent render. */
function videoPath(): string | null {
  return [`watchboard-${date}-progress-narrated-en.mp4`, `watchboard-${date}-progress.mp4`]
    .map((f) => resolve(ROOT_DIR, 'video/output', f))
    .find((p) => existsSync(p)) ?? null;
}

async function post(): Promise<boolean> {
  const file = videoPath();
  if (!file) {
    console.error(`Video not found in video/output/ for ${date}. Run 'make video-render-progress' first.`);
    return false;
  }
  const caption = buildCaption();
  if (!caption) {
    console.error('No data available — render the video first so its snapshot exists.');
    return false;
  }

  console.log('───────────── caption ─────────────');
  console.log(caption.replace(/<[^>]+>/g, ''));
  console.log('───────────────────────────────────');
  console.log(`Video: ${file}`);

  if (dryRun) {
    console.log('(dry run — not sending)\n');
    return true;
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHANNEL_ID;
  if (!token || !chatId) {
    console.error('Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHANNEL_ID env vars.');
    return false;
  }

  const formData = new FormData();
  formData.append('chat_id', chatId);
  formData.append('caption', caption);
  formData.append('parse_mode', 'HTML');
  formData.append('supports_streaming', 'true');
  const buf = readFileSync(file);
  formData.append('video', new Blob([buf], { type: 'video/mp4' }), file.split('/').pop()!);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendVideo`, {
    method: 'POST',
    body: formData,
  });
  const body = await res.text();
  if (!res.ok) {
    console.error(`Telegram API error: ${res.status}\n${body}`);
    return false;
  }
  console.log('✅ Posted to Telegram.');
  return true;
}

post().then((ok) => process.exit(ok ? 0 : 2));
