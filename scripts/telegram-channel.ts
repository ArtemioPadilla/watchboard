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
 * Then the same for the SEPARATE Spanish channel (TELEGRAM_CHANNEL_ID_ES):
 * only updates whose digest carries the act agent's Spanish summary, in
 * Spanish, with its own log public/_hourly/telegram-sent-es.json. Without the
 * secret it is a warning and nothing else (scripts/lib/spanish-channels.ts).
 *
 * Which updates get a post of their own is a relevance bar, not a daily number
 * (scripts/lib/telegram-relevance.ts); the rest go in the evening roundup.
 *
 * One message per story: later news is written into it, and the alert of a
 * story becomes its confirmed update (scripts/lib/telegram-stories.ts). The alert ids come from
 * public/_hourly/state.json `alerted`, which this script only READS — the
 * light scan is that file's one writer (tests/ci/scan-pipeline.test.ts).
 *
 * Event link: a post that had to link the tracker (event page not deployed
 * yet) is edited to the event page by a later run once it answers;
 * telegram-notify.yml also runs when "Build and Deploy to GitHub Pages" ends.
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL_ID (missing → warning, exit 0);
 * TELEGRAM_CHANNEL_ID_ES (missing → warning, the Spanish pass is skipped);
 * TELEGRAM_ALERT_CHAT_ID for scripts/ci/ops-alert.sh (private ops chat).
 * Exit: 0 ok, 1 a post was rejected or has an unknown outcome (alerted).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  runChannelUpdates, type AlertLike, type ChannelLang, type EventLike, type KpiLike, type SentLog, type TrackerLike,
} from './lib/telegram-updates.js';
import { servedSpanishFile } from './lib/spanish-channels.js';
import { outletCounter } from './lib/telegram-coverage-node.js';
import { buildPushNotices } from './lib/push-notices.js';
import { headlineNames } from './lib/headline-names.js';
import { alertPicture } from '../src/lib/media-utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SENT_LOGS: Record<ChannelLang, string> = {
  en: join(ROOT, 'public', '_hourly', 'telegram-sent.json'),
  es: join(ROOT, 'public', '_hourly', 'telegram-sent-es.json'),
};

/** What the browser alerts announce (scripts/lib/push-notices.ts). */
const PUSH_NOTICES = join(ROOT, 'public', '_hourly', 'push-notices.json');

/** The light scan's state; read here, never written (one writer per file). */
const LIGHT_SCAN_STATE = join(ROOT, 'public', '_hourly', 'state.json');

function loadAlerts(): AlertLike[] {
  const state = readJson<{ alerted?: unknown } | null>(LIGHT_SCAN_STATE, null);
  return Array.isArray(state?.alerted) ? (state.alerted as AlertLike[]) : [];
}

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
    // Spanish KPI lines only from a translation the site serves today.
    const kpisEs = candidate ? servedSpanishFile(join(dir, slug), 'kpis.json') : null;
    out.push({
      slug, name: config.name, shortName: config.shortName, domain: config.domain, status: config.status,
      temporal: config.temporal, updateIntervalDays: config.updateIntervalDays,
      digests,
      kpis: Array.isArray(kpis) ? kpis : [],
      ...(Array.isArray(kpisEs) ? { kpisEs: kpisEs as KpiLike[] } : {}),
      events: candidate ? recentEvents(join(dir, slug), since) : [],
      meta: meta ? { breaking: meta.breaking, lastUpdated: meta.lastUpdated ?? null } : undefined,
    });
  }
  return out;
}

const loadSentLog = (lang: ChannelLang) => (): SentLog => {
  const log = readJson<SentLog>(SENT_LOGS[lang], { entries: [] });
  return { entries: Array.isArray(log?.entries) ? log.entries : [] };
};

const saveSentLog = (lang: ChannelLang) => (log: SentLog) => {
  mkdirSync(dirname(SENT_LOGS[lang]), { recursive: true });
  writeFileSync(SENT_LOGS[lang], JSON.stringify(log, null, 2) + '\n', 'utf8');
};

const alert = (msg: string) => { spawnSync('bash', [join(ROOT, 'scripts/ci/ops-alert.sh'), msg], { stdio: 'inherit' }); };

const env = {
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHANNEL_ID: process.env.TELEGRAM_CHANNEL_ID,
  TELEGRAM_CHANNEL_ID_ES: process.env.TELEGRAM_CHANNEL_ID_ES,
  TELEGRAM_ALERT_CHAT_ID: process.env.TELEGRAM_ALERT_CHAT_ID,
};

// The English channel first, then the Spanish one; a crash in one does not
// stop the other, and each records its own sends.
let code = 0;
let trackers: TrackerLike[] | null = null;
const load = () => (trackers ??= loadTrackers());
const countOutlets = outletCounter(ROOT);
for (const lang of ['en', 'es'] as const) {
  try {
    const rc = await runChannelUpdates({
      env, lang, loadTrackers: load, loadSentLog: loadSentLog(lang), saveSentLog: saveSentLog(lang), alert, loadAlerts, countOutlets,
    });
    code = Math.max(code, rc);
  } catch (err) {
    console.log(`::error::telegram-channel (${lang}) crashed: ${String(err)} — posts made before the crash are in ${SENT_LOGS[lang]}`);
    alert(`⚠️ telegram-channel.ts (${lang}) crashed (${String(err)}). Posts sent before the crash are recorded; check the channel.`);
    code = 1;
  }
}
const pictureOf = (tracker: string, eventId: string) =>
  alertPicture(load().find((t) => t.slug === tracker)?.events?.find((e) => e.id === eventId)?.media);
// The browser alerts of "Urgent news" say what the English channel said: the
// Worker's cron reads this file from state/telegram.
try {
  writeFileSync(PUSH_NOTICES, JSON.stringify(buildPushNotices(loadSentLog('en')(), new Date(), pictureOf, headlineNames(ROOT)), null, 1) + '\n', 'utf8');
} catch (err) {
  console.log(`::warning::push-notices.json was not written: ${String(err)}`);
}
process.exit(code);
