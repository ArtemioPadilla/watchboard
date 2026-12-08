/**
 * Rich per-tracker update posts for the PUBLIC Telegram channel.
 *
 * Source of truth: the `source: 'breaking'` digest entry that every hourly
 * tracker update commits to `trackers/<slug>/data/digests.json` (the
 * "Write digest entry" step of hourly-scan.yml's act job, and local-hourly.ts),
 * identified by `provenance.pipeline` and `provenance.generatedAt`.
 *
 * This replaced `public/_hourly/today-updates.json` as the input. That
 * manifest was written only by scripts/hourly-post.ts, whose two callers are
 * the X steps of hourly-scan.yml that have been `if: false` since X posting
 * was retired, so from 2026-08-09 telegram-notify.yml ran green 74 times
 * without sending anything (review 2026-12, item P-12).
 *
 * Every send is classified tri-state (see classifyTelegramResponse) and
 * written to the sent log immediately, so a crash halfway never re-posts what
 * already went public. A rejected or unknown send is reported to the PRIVATE
 * ops chat by the caller-supplied `alert` (scripts/ci/ops-alert.sh).
 */
import { classifyTelegramResponse, type TelegramOutcome } from './telegram-video.js';
import { disclosureLine } from '../../src/lib/ai-disclosure.js';

export const BASE_URL = 'https://watchboard.dev';
/** Pipelines whose breaking digests are hourly tracker updates. */
export const HOURLY_PIPELINES = ['hourly-scan', 'local-hourly'] as const;
/** An update older than this is news nobody needs late; it is never posted. */
export const UPDATE_WINDOW_HOURS = 12;
/** One hourly scan can update six trackers; three posts per run is the ceiling. */
export const MAX_PER_RUN = 3;
/** Max update posts per UTC day (light-scan alerts have their own cap of 6). */
export const DAILY_CAP = 10;
/** Telegram's limit for a photo caption (visible characters); every message fits it. */
export const CAPTION_LIMIT = 1024;
/** Sent-log entries older than this are pruned on save. */
export const SENT_LOG_RETENTION_DAYS = 7;

export interface DigestLike {
  date?: string;
  title?: string;
  summary?: string;
  source?: string;
  provenance?: { pipeline?: string; generatedAt?: string };
}

export interface KpiLike { label?: string; value?: string; delta?: string }

export interface TrackerLike {
  slug: string;
  name?: string;
  domain?: string;
  status?: string;
  digests: DigestLike[];
  kpis: KpiLike[];
}

export interface HourlyUpdate {
  key: string;
  tracker: string;
  generatedAt: string;
  summary: string;
}

export interface SentEntry {
  key: string;
  /**
   * sent: confirmed public. unknown: may be public (timeout, 5xx) — never
   * retried. rejected: Telegram refused it (4xx), nothing went public, not
   * retried because the same message would be refused again. capped: over the
   * per-run or daily cap — recorded so it is not posted hours late.
   */
  status: 'sent' | 'unknown' | 'rejected' | 'capped';
  telegramMessageId?: number | null;
  sentAt: string;
  reason?: string;
}

export interface SentLog { entries: SentEntry[] }

export const updateKey = (tracker: string, generatedAt: string) => `hourly::${tracker}::${generatedAt}`;

/** Hourly updates of one tracker inside the window, newest first. */
export function hourlyUpdatesFor(tracker: TrackerLike, now: Date, windowHours = UPDATE_WINDOW_HOURS): HourlyUpdate[] {
  if (tracker.status === 'draft') return [];
  const oldest = now.getTime() - windowHours * 3_600_000;
  const out: HourlyUpdate[] = [];
  for (const d of tracker.digests) {
    if (d?.source !== 'breaking') continue;
    const pipeline = d.provenance?.pipeline;
    const generatedAt = d.provenance?.generatedAt;
    if (!pipeline || !(HOURLY_PIPELINES as readonly string[]).includes(pipeline) || !generatedAt) continue;
    const t = Date.parse(generatedAt);
    if (!Number.isFinite(t) || t < oldest || t > now.getTime() + 5 * 60_000) continue;
    const summary = (d.summary || d.title || '').replace(/^Breaking:\s*/i, '').trim();
    if (!summary) continue;
    out.push({ key: updateKey(tracker.slug, generatedAt), tracker: tracker.slug, generatedAt, summary });
  }
  return out.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
}

/**
 * Splits the updates not yet in the sent log into what to post now and what
 * is over the cap. Counted against the daily cap: anything that went (or may
 * have gone) public today.
 */
export function selectUpdates(
  updates: HourlyUpdate[], log: SentLog, now: Date,
  caps: { perRun: number; daily: number } = { perRun: MAX_PER_RUN, daily: DAILY_CAP },
): { toSend: HourlyUpdate[]; capped: HourlyUpdate[]; alreadySent: number } {
  const known = new Set(log.entries.map((e) => e.key));
  const fresh = updates.filter((u) => !known.has(u.key))
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  const today = now.toISOString().slice(0, 10);
  const publicToday = log.entries.filter((e) => e.sentAt.startsWith(today) && (e.status === 'sent' || e.status === 'unknown')).length;
  const room = Math.max(0, Math.min(caps.perRun, caps.daily - publicToday));
  return { toSend: fresh.slice(0, room), capped: fresh.slice(room), alreadySent: updates.length - fresh.length };
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const stripNote = (s: string) => s.replace(/\s*\(.*$/, '').trim() || s.trim();
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…');

export function trackerUrl(slug: string): string {
  return `${BASE_URL}/${slug}/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update`;
}

/** The tracker's OG card, the same image link previews use. */
export function trackerImageUrl(slug: string): string {
  return `${BASE_URL}/og/${slug}.png`;
}

/** What Telegram counts against its limits: the text after HTML parsing. */
export function visibleLength(html: string): number {
  const text = html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_');
  return [...text].length;
}

/**
 * HTML message (parse_mode HTML) that always fits a photo caption
 * (CAPTION_LIMIT visible characters: every variable part is clipped). Says it
 * is an update to a tracker — not "BREAKING", which is the light scan's
 * unverified alert — and that the summary is machine-written.
 */
export function formatUpdateMessage(update: HourlyUpdate, tracker: Pick<TrackerLike, 'slug' | 'name' | 'domain' | 'kpis'>): string {
  const name = tracker.name || tracker.slug;
  const kpis = (tracker.kpis || []).filter((k) => k?.label && k?.value).slice(0, 3)
    .map((k) => {
      // Values and deltas are free text ("23 (Pentagon tally, per Oct 3…)"):
      // keep the figure, drop the parenthetical, and show a delta only if short.
      const value = stripNote(k.value!);
      const delta = k.delta ? stripNote(k.delta) : '';
      return `${clip(k.label!, 40)}: ${clip(value, 30)}${delta && delta.length <= 12 ? ` (${delta})` : ''}`;
    });
  const domainTag = clip((tracker.domain || '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, ''), 30);
  const lines = [
    `🗂 <b>${escapeHtml(clip(name, 80))}</b> · tracker update`,
    '',
    escapeHtml(clip(update.summary, 280)),
    '',
    ...(kpis.length ? [escapeHtml(`📊 ${kpis.join(' · ')}`), ''] : []),
    `🔗 <a href="${trackerUrl(tracker.slug)}">Timeline, sources and context on Watchboard</a>`,
    // E6-01: the one AI label line, linking to the methodology page.
    disclosureLine({ format: 'html' }),
    '',
    `#Watchboard${domainTag ? ` #${domainTag}` : ''}`,
  ];
  return lines.join('\n');
}

/**
 * Posts with the tracker card as a photo; if Telegram rejects the photo (4xx,
 * e.g. it could not fetch the image) the same text goes out without it. An
 * unknown photo outcome is NOT retried as text: it may already be public.
 */
export async function sendUpdate(opts: {
  token: string; chatId: string; text: string; photoUrl?: string; fetchFn?: typeof fetch;
}): Promise<TelegramOutcome & { viaPhoto?: boolean }> {
  const { token, chatId, text, photoUrl, fetchFn = fetch } = opts;
  const call = async (method: string, body: Record<string, unknown>): Promise<TelegramOutcome> => {
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML', ...body }),
        signal: AbortSignal.timeout(30_000),
      });
      return classifyTelegramResponse(res.status, await res.json().catch(() => null));
    } catch (err) {
      return { status: 'unknown', reason: String(err) };
    }
  };
  if (photoUrl) {
    const photo = await call('sendPhoto', { photo: photoUrl, caption: text });
    if (photo.status !== 'rejected') return { ...photo, viaPhoto: true };
  }
  return call('sendMessage', { text });
}

export function pruneSentLog(log: SentLog, now: Date): SentLog {
  const cutoff = new Date(now.getTime() - SENT_LOG_RETENTION_DAYS * 86_400_000).toISOString();
  return { entries: log.entries.filter((e) => typeof e?.sentAt === 'string' && e.sentAt > cutoff) };
}

export interface RunDeps {
  env: Record<string, string | undefined>;
  loadTrackers: () => TrackerLike[];
  loadSentLog: () => SentLog;
  saveSentLog: (log: SentLog) => void;
  /** One line to the PRIVATE ops chat (scripts/ci/ops-alert.sh). */
  alert: (msg: string) => void;
  fetchFn?: typeof fetch;
  now?: () => Date;
  log?: (msg: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Exit codes of scripts/telegram-channel.ts:
 *  0 — nothing to post, everything posted, or secrets missing (warned).
 *  1 — at least one post was rejected or has an unknown outcome. Both are
 *      recorded in the sent log and alerted privately; a re-run never
 *      re-posts them.
 */
export async function runChannelUpdates(deps: RunDeps): Promise<number> {
  const {
    env, loadTrackers, loadSentLog, saveSentLog, alert, fetchFn = fetch,
    now = () => new Date(), log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = deps;
  const token = env.TELEGRAM_BOT_TOKEN ?? '';
  const chatId = env.TELEGRAM_CHANNEL_ID ?? '';
  if (!token || !chatId) {
    log('::warning::TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID not set — no tracker update was posted to the public channel');
    return 0;
  }
  if (env.TELEGRAM_ALERT_CHAT_ID && env.TELEGRAM_ALERT_CHAT_ID === chatId) {
    // Not an infra problem this script can publish about: the guard exists so
    // nothing meant for ops ever lands in the public channel.
    log('::error::TELEGRAM_ALERT_CHAT_ID equals TELEGRAM_CHANNEL_ID — refusing to run with ops and public chats merged');
    return 1;
  }

  const trackers = loadTrackers();
  const bySlug = new Map(trackers.map((t) => [t.slug, t]));
  const started = now();
  const updates = trackers.flatMap((t) => hourlyUpdatesFor(t, started));
  let sentLog = loadSentLog();
  const { toSend, capped, alreadySent } = selectUpdates(updates, sentLog, started);
  log(`[telegram] ${updates.length} hourly update(s) in the last ${UPDATE_WINDOW_HOURS} h across ${trackers.length} trackers: ` +
    `${alreadySent} already handled, ${toSend.length} to post, ${capped.length} over the cap`);

  const record = (entry: SentEntry) => {
    sentLog = { entries: [...sentLog.entries, entry] };
    saveSentLog(pruneSentLog(sentLog, now()));
  };

  for (const u of capped) {
    record({ key: u.key, status: 'capped', sentAt: now().toISOString(), reason: 'per-run or daily cap' });
    log(`[telegram] over the cap, not posted: ${u.tracker} (${u.generatedAt})`);
  }

  let failures = 0;
  for (const [i, u] of toSend.entries()) {
    if (i > 0) await sleep(1500);
    const tracker = bySlug.get(u.tracker)!;
    const text = formatUpdateMessage(u, tracker);
    const outcome = await sendUpdate({ token, chatId, text, photoUrl: trackerImageUrl(u.tracker), fetchFn });
    const sentAt = now().toISOString();
    if (outcome.status === 'sent') {
      record({ key: u.key, status: 'sent', telegramMessageId: outcome.messageId, sentAt });
      log(`[telegram] ✓ ${u.tracker} posted (message ${outcome.messageId}${outcome.viaPhoto ? ', with card' : ', text only'})`);
    } else if (outcome.status === 'unknown') {
      failures++;
      record({ key: u.key, status: 'unknown', telegramMessageId: null, sentAt, reason: outcome.reason });
      log(`::warning::Telegram outcome unknown for ${u.tracker} (${outcome.reason}) — recorded as posted, never retried`);
      alert(`⚠️ Tracker update post for ${u.tracker}: outcome unknown (${outcome.reason}). Recorded and NOT retried — check the public channel.`);
    } else {
      failures++;
      record({ key: u.key, status: 'rejected', telegramMessageId: null, sentAt, reason: `HTTP ${outcome.httpStatus}` });
      log(`::error::Telegram rejected the update post for ${u.tracker} (HTTP ${outcome.httpStatus})`);
      alert(`⚠️ Telegram rejected the tracker update post for ${u.tracker} (HTTP ${outcome.httpStatus}). Nothing was published; it will not be retried.`);
    }
  }
  log(`[telegram] done: ${toSend.length - failures}/${toSend.length} posted`);
  return failures > 0 ? 1 : 0;
}
