#!/usr/bin/env tsx
/**
 * telegram-channel.ts
 *
 * Posts one rich message per hourly tracker update to the PUBLIC Telegram
 * channel (TELEGRAM_CHANNEL_ID): tracker name, the update, the event's
 * sources and tier, the KPIs it is about, the tracker card as a photo and a
 * link to the event page (the tracker page until the event's is deployed).
 * Run by telegram-notify.yml after every hourly scan.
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
import { runChannelUpdates, type EventLike, type SentLog, type TrackerLike } from './lib/telegram-updates.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SENT_LOG = join(ROOT, 'public', '_hourly', 'telegram-sent.json');

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
}

/** Partitions this old or newer are read for event matching and the activity index. */
const EVENT_LOOKBACK_DAYS = 60;

function recentEvents(dir: string, sinceDate: string): EventLike[] {
  const evDir = join(dir, 'data', 'events');
  if (!existsSync(evDir)) return [];
  const out: EventLike[] = [];
  for (const f of readdirSync(evDir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
    if (!m || m[1] < sinceDate) continue;
    const events = readJson<unknown>(join(evDir, f), []);
    if (!Array.isArray(events)) continue;
    for (const e of events) if (e && typeof e === 'object') out.push({ ...(e as object), partitionDate: m[1] } as EventLike);
  }
  return out;
}

function loadTrackers(): TrackerLike[] {
  const dir = join(ROOT, 'trackers');
  const out: TrackerLike[] = [];
  const now = Date.now();
  const since = new Date(now - EVENT_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const recentDigest = new Date(now - 2 * 86_400_000).toISOString().slice(0, 10);
  for (const slug of readdirSync(dir)) {
    const config = readJson<{
      name?: string; shortName?: string; domain?: string; status?: string; temporal?: string; updateIntervalDays?: number;
    } | null>(join(dir, slug, 'tracker.json'), null);
    if (!config) continue;
    const digestsRaw = readJson<unknown>(join(dir, slug, 'data', 'digests.json'), []);
    const digests = (Array.isArray(digestsRaw) ? digestsRaw : []) as TrackerLike['digests'];
    const kpis = readJson<unknown>(join(dir, slug, 'data', 'kpis.json'), []);
    // Events and meta only matter for a tracker with a breaking digest of the
    // last two days (the ones that can be posted); the rest skip the reads.
    const candidate = digests.some((d) => d?.source === 'breaking' && typeof d.date === 'string' && d.date >= recentDigest);
    const meta = candidate ? readJson<{ breaking?: boolean; lastUpdated?: string } | null>(join(dir, slug, 'data', 'meta.json'), null) : null;
    out.push({
      slug, name: config.name, shortName: config.shortName, domain: config.domain, status: config.status,
      temporal: config.temporal, updateIntervalDays: config.updateIntervalDays,
      digests,
      kpis: Array.isArray(kpis) ? kpis : [],
      events: candidate ? recentEvents(join(dir, slug), since) : [],
      meta: meta ? { breaking: meta.breaking, lastUpdated: meta.lastUpdated ?? null } : undefined,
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
