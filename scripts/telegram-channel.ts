#!/usr/bin/env tsx
/**
 * telegram-channel.ts
 *
 * Posts one rich message per hourly tracker update to the PUBLIC Telegram
 * channel (TELEGRAM_CHANNEL_ID): tracker name, the update, top KPIs, the
 * tracker card as a photo and a link. Run by telegram-notify.yml after every
 * hourly scan.
 *
 * Input: the `source: 'breaking'` digest entries the hourly pipeline commits
 * to trackers/<slug>/data/digests.json (see scripts/lib/telegram-updates.ts
 * for why not public/_hourly/today-updates.json).
 * State: public/_hourly/telegram-sent.json, saved after every send.
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL_ID (missing → warning, exit 0);
 * TELEGRAM_ALERT_CHAT_ID for scripts/ci/ops-alert.sh (private ops chat).
 * Exit: 0 ok, 1 a post was rejected or has an unknown outcome (alerted).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runChannelUpdates, type SentLog, type TrackerLike } from './lib/telegram-updates.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SENT_LOG = join(ROOT, 'public', '_hourly', 'telegram-sent.json');

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
}

function loadTrackers(): TrackerLike[] {
  const dir = join(ROOT, 'trackers');
  const out: TrackerLike[] = [];
  for (const slug of readdirSync(dir)) {
    const config = readJson<{ name?: string; domain?: string; status?: string } | null>(join(dir, slug, 'tracker.json'), null);
    if (!config) continue;
    const digests = readJson<unknown>(join(dir, slug, 'data', 'digests.json'), []);
    const kpis = readJson<unknown>(join(dir, slug, 'data', 'kpis.json'), []);
    out.push({
      slug, name: config.name, domain: config.domain, status: config.status,
      digests: Array.isArray(digests) ? digests : [],
      kpis: Array.isArray(kpis) ? kpis : [],
    });
  }
  return out;
}

const loadSentLog = (): SentLog => {
  const log = readJson<SentLog>(SENT_LOG, { entries: [] });
  return { entries: Array.isArray(log?.entries) ? log.entries : [] };
};

const saveSentLog = (log: SentLog) => {
  mkdirSync(dirname(SENT_LOG), { recursive: true });
  writeFileSync(SENT_LOG, JSON.stringify(log, null, 2) + '\n', 'utf8');
};

const alert = (msg: string) => { spawnSync('bash', [join(ROOT, 'scripts/ci/ops-alert.sh'), msg], { stdio: 'inherit' }); };

let code: number;
try {
  const env = {
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHANNEL_ID: process.env.TELEGRAM_CHANNEL_ID,
    TELEGRAM_ALERT_CHAT_ID: process.env.TELEGRAM_ALERT_CHAT_ID,
  };
  code = await runChannelUpdates({ env, loadTrackers, loadSentLog, saveSentLog, alert });
} catch (err) {
  console.log(`::error::telegram-channel crashed: ${String(err)} — posts made before the crash are in ${SENT_LOG}`);
  alert(`⚠️ telegram-channel.ts crashed (${String(err)}). Posts sent before the crash are recorded; check the public channel.`);
  code = 1;
}
process.exit(code);
