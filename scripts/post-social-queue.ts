#!/usr/bin/env tsx
/**
 * post-social-queue.ts — the X (Twitter) poster.
 *
 * Reads yesterday's and today's queues (a slot GitHub never ran is caught up,
 * up to CATCH_UP_MS late) and posts at most one entry per run to X, then
 * records it in the queue, budget.json and history.json.
 *
 * Off unless the repository variable X_POSTING_ENABLED is 'true' (the
 * workflow gates the step on it, and this script checks it again).
 *
 * What X posts (scripts/lib/x-rules.ts):
 *   - always: entries a human approved in /social/ (`approval: 'manual'`);
 *   - with X_AUTO_MODE=rules, also the judge's approvals under X's own,
 *     stricter rules: digest, data_viz, contested, cross_tracker only (never
 *     breaking), English, no mentions or replies, no repeats, text only,
 *     ≤ 280 without cutting a sentence;
 *   - every X post: at most 3 a UTC day, 3 h apart, best-ranked first, never
 *     past what budget.json has left, spend recorded on the day it is posted.
 * X_ALLOW_AUTO_APPROVED is retired (ignored, with a warning).
 *
 * Per-platform state lives in scripts/lib/social-due.ts, so an entry Bluesky
 * already posted is still due here and neither poster re-sends the other's.
 *
 * Usage:
 *   npx tsx scripts/post-social-queue.ts
 *   npx tsx scripts/post-social-queue.ts --dry-run [--mode rules|off]
 *     Read-only: what X would post now and at each remaining hourly run
 *     today, and why every other candidate is skipped. `--mode rules`
 *     previews the switch before it is set. Writes nothing.
 *   npx tsx scripts/post-social-queue.ts --resume
 *     Clears a recorded X spend-cap pause (budget.json `xPausedUntil`) before
 *     the run; post-social-queue.yml passes it for the input `x_resume`.
 *   --spend-cap-out <file>
 *     Where the one-time "X hit its monthly spend cap" message is written
 *     (the workflow sends it to the private ops chat).
 */
import {
  loadConfig, loadBudget, saveBudget, loadHistory, saveHistory,
  loadQueue, saveQueue, type HistoryEntry, type BudgetData,
} from './social-types.js';
import { TwitterApi } from 'twitter-api-v2';
import { pathToFileURL } from 'url';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  markPostedOn, markDroppedOn, queueDatesToRead, selectDueAcross, selectMissedAcross, utcDay, CATCH_UP_MS,
  type TrackedEntry, type QueueFile, type DueOptions,
} from './lib/social-due.js';
import { chargeX, clearXPause, isXSpendCapError, pauseX, xBudgetExhausted, xPauseAt } from './lib/social-budget.js';
import { platformLink } from './lib/social-links.js';
import { settlePending, blueskyPostGate, SOCIAL_LANGUAGE } from './lib/social-judge.js';
import { loadUnverifiedEventPaths } from './lib/unverified-events-node.js';
import {
  planX, xModeFrom, xRulesFrom, xHistory, xPostsOn,
  type XDecision, type XMode, type XRules, type XSignals,
} from './lib/x-rules.js';
import { trackerActivity, bestTier, type EventLike, type TrackerLike } from './lib/telegram-updates.js';

function getTwitterClient(): TwitterApi | null {
  const appKey = process.env.X_API_KEY;
  const appSecret = process.env.X_API_SECRET;
  const accessToken = process.env.X_ACCESS_TOKEN;
  const accessSecret = process.env.X_ACCESS_TOKEN_SECRET;
  if (!appKey || !appSecret || !accessToken || !accessSecret) {
    console.log('::warning::[x] Missing X API credentials (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET) — nothing posted');
    return null;
  }
  return new TwitterApi({ appKey, appSecret, accessToken, accessSecret });
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Permanent X API errors that will fail identically on every retry —
 * duplicate content (HTTP 403 / legacy code 187) and suspended/locked
 * accounts. Retrying these just burns budget slots. Never the account's
 * monthly spend cap (403, title "Forbidden"): that says nothing about the
 * entry, and is handled as a pause (isXSpendCapError, social-budget.ts).
 */
export function isPermanentXError(err: unknown): boolean {
  if (isXSpendCapError(err)) return false;
  const e = err as {
    code?: number;
    data?: { detail?: string; title?: string; errors?: Array<{ code?: number; message?: string }> };
    errors?: Array<{ code?: number; message?: string }>;
  };
  const legacyCodes = [
    ...(e?.errors ?? []),
    ...(e?.data?.errors ?? []),
  ].map(x => x?.code);
  if (legacyCodes.includes(187)) return true; // duplicate status

  const detail = `${e?.data?.detail ?? ''} ${e?.data?.title ?? ''} ${
    [...(e?.errors ?? []), ...(e?.data?.errors ?? [])].map(x => x?.message ?? '').join(' ')
  }`.toLowerCase();
  if (detail.includes('duplicate')) return true;
  if (detail.includes('suspended')) return true;
  if (e?.code === 403 && (detail.includes('not allowed') || detail.includes('forbidden'))) return true;
  return false;
}

/** The slice of TwitterApi this poster uses (injectable for tests). */
export interface XClientLike {
  v2: { tweet: (payload: Record<string, unknown>) => Promise<{ data: { id: string } }> };
}

// ── Tracker signals for the ranking ──

function readJson<T>(path: string, fallback: T): T {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as T : fallback;
  } catch {
    return fallback;
  }
}

/** Activity and recent source tiers of one tracker, from its files; nulls when unreadable. */
export function loadSignals(slug: string, now: Date, root = process.cwd()): XSignals {
  const dir = join(root, 'trackers', slug);
  const config = readJson<{ temporal?: string; updateIntervalDays?: number } | null>(join(dir, 'tracker.json'), null);
  if (!config) return { activity: null, meanTier: null };
  const since60 = utcDay(now, 60);
  const since7 = utcDay(now, 7);
  const events: EventLike[] = [];
  const evDir = join(dir, 'data', 'events');
  if (existsSync(evDir)) {
    for (const f of readdirSync(evDir)) {
      const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
      if (!m || m[1] < since60) continue;
      const list = readJson<unknown>(join(evDir, f), []);
      if (Array.isArray(list)) for (const e of list) if (e && typeof e === 'object') events.push({ ...(e as object), partitionDate: m[1] } as EventLike);
    }
  }
  const digests = readJson<unknown>(join(dir, 'data', 'digests.json'), []);
  const kpis = readJson<unknown>(join(dir, 'data', 'kpis.json'), []);
  const meta = readJson<{ breaking?: boolean; lastUpdated?: string } | null>(join(dir, 'data', 'meta.json'), null);
  const t: TrackerLike = {
    slug, temporal: config.temporal, updateIntervalDays: config.updateIntervalDays,
    digests: Array.isArray(digests) ? digests : [], kpis: Array.isArray(kpis) ? kpis : [], events,
    meta: meta ? { breaking: meta.breaking, lastUpdated: meta.lastUpdated ?? null } : undefined,
  };
  const tiers = events.filter((e) => e.partitionDate >= since7).map(bestTier).filter((x): x is number => x !== null);
  return {
    activity: trackerActivity(t, now),
    meanTier: tiers.length ? Math.round((tiers.reduce((s, x) => s + x, 0) / tiers.length) * 100) / 100 : null,
  };
}

// ── The run ──

export interface PostToXDeps {
  getClient?: () => XClientLike | null;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** X_AUTO_MODE; default from the environment. */
  mode?: XMode;
  /** X_POSTING_ENABLED === 'true'; default from the environment. */
  postingEnabled?: boolean;
  signals?: (tracker: string, now: Date) => XSignals;
  /** Where the dry run prints (tests capture it). */
  log?: (line: string) => void;
  /** Event-page paths of events marked unverified (default: read from trackers/). */
  unverifiedEvents?: ReadonlySet<string>;
  /**
   * Called once when X answers with its monthly spend cap. The CLI writes
   * the message to the file given with `--spend-cap-out`, which the workflow
   * sends to the private ops chat.
   */
  onSpendCap?: (message: string) => void;
  /** `--resume`: forget a recorded spend-cap pause first (post-social-queue.yml input x_resume). */
  resume?: boolean;
}

const dueOptsFor = (mode: XMode, languages: readonly string[]): DueOptions => ({
  allowAutoApproved: mode === 'rules',
  allowRulesApproved: mode === 'rules',
  languages,
  maxLatenessMs: CATCH_UP_MS,
});

interface RunState {
  files: QueueFile[];
  history: HistoryEntry[];
  budget: BudgetData;
  rules: XRules;
  autoApproveThreshold: number;
  languages: string[];
  signals: (tracker: string) => XSignals;
  /** Event-page paths of events marked unverified. */
  unverifiedEvents: ReadonlySet<string>;
}

function plan(state: RunState, mode: XMode, now: Date): XDecision[] {
  const due = selectDueAcross(state.files, 'x', now, dueOptsFor(mode, state.languages));
  return planX(due, {
    now,
    files: state.files,
    history: state.history,
    budget: state.budget,
    rules: state.rules,
    autoApproveThreshold: state.autoApproveThreshold,
    signals: state.signals,
    linkFor: (e) => platformLink(e.link, 'x', e),
    unverifiedEvents: state.unverifiedEvents,
  });
}

function loadState(now: Date, deps: PostToXDeps, dryRun: boolean): RunState {
  const config = loadConfig();
  const cache = new Map<string, XSignals>();
  const signalsOf = deps.signals ?? ((slug: string, at: Date) => loadSignals(slug, at));
  return {
    // A dry run never writes, not even the monthly budget reset.
    budget: loadBudget({ autoSave: !dryRun }),
    history: loadHistory(),
    files: queueDatesToRead(now).map(date => ({ date, entries: loadQueue(date) as TrackedEntry[] })),
    rules: xRulesFrom(config),
    autoApproveThreshold: config.judge?.autoApproveThreshold ?? 0.85,
    languages: config.languages ?? ['en'],
    unverifiedEvents: deps.unverifiedEvents ?? loadUnverifiedEventPaths(now),
    signals: (slug) => {
      if (!cache.has(slug)) cache.set(slug, signalsOf(slug, now));
      return cache.get(slug)!;
    },
  };
}

function normalizeLegacy(files: QueueFile[]): void {
  for (const entry of files.flatMap(f => f.entries)) {
    const raw = entry as unknown as Record<string, unknown>;
    if (!raw.tracker && raw.trackerSlug) {
      raw.tracker = raw.trackerSlug;
      delete raw.trackerSlug;
    }
    // Remove non-Twitter entries that slipped past post-processing
    if (raw.platform && raw.platform !== 'twitter' && raw.platform !== 'x') {
      raw.status = 'expired';
    }
    delete raw.platform;
    delete raw.trackerName;
  }
}

export async function postToX(dryRun: boolean, deps: PostToXDeps = {}): Promise<void> {
  const wait = deps.sleep ?? sleep;
  const now = (deps.now ?? (() => new Date()))();
  const env = xModeFrom(process.env);
  const mode = deps.mode ?? env.mode;
  for (const w of env.warnings) console.log(`::warning::[x] ${w}`);

  if (dryRun) {
    dryRunReport(now, mode, deps);
    return;
  }

  const enabled = deps.postingEnabled ?? process.env.X_POSTING_ENABLED === 'true';
  if (!enabled) {
    console.log(`[x] X_POSTING_ENABLED is not 'true' — X is off, nothing read or posted`);
    return;
  }

  const state = loadState(now, deps, false);
  const { files, budget, history } = state;
  if (files.every(f => f.entries.length === 0)) {
    console.log(`[x] No queue for ${files.map(f => f.date).join(' or ')}`);
    return;
  }
  // X's own monthly spend cap (the developer portal's, not budget.json's):
  // once it answered "spend cap reached", no call is made until it resets.
  if (deps.resume && clearXPause(budget)) {
    console.log('[x] --resume: the recorded spend-cap pause is cleared — X is tried again');
    saveBudget(budget);
  }
  const paused = xPauseAt(budget, now);
  if (paused) {
    console.log(`[x] X is paused until ${paused.until} (${paused.reason}) — no X API call, nothing posted, no entry marked. After raising the cap in the X developer portal, dispatch post-social-queue.yml with x_resume.`);
    return;
  }
  if (xBudgetExhausted(budget)) {
    console.log(`[x] Monthly X budget exhausted ($${budget.spent.toFixed(2)}/$${budget.monthlyTarget.toFixed(2)}) — nothing posted`);
    return;
  }
  normalizeLegacy(files);

  // A human approval that aged out of the window is worth a warning; a rule
  // approval that did is just a post X chose not to make.
  for (const { file, entry } of selectMissedAcross(files, 'x', now, dueOptsFor('off', state.languages))) {
    console.log(`::warning::[x] ${entry.tracker}/${entry.type}/${entry.lang} (${file.date}, slot ${entry.publishAt}) was approved for X in /social/ but is past the ${CATCH_UP_MS / 3_600_000} h catch-up window — not posted`);
  }

  const decisions = plan(state, mode, now);
  console.log(`[x] mode: ${mode === 'rules' ? 'rules (X_AUTO_MODE=rules) + human approvals' : 'human approvals only'}; ${decisions.length} due; budget $${budget.remaining.toFixed(2)} left`);
  for (const d of decisions) {
    if (d.verdict !== 'post') console.log(`[x] ${d.verdict} ${d.item.entry.tracker}/${d.item.entry.type}/${d.item.entry.lang}: ${d.reason}`);
  }
  const chosen = decisions.find(d => d.verdict === 'post');
  if (!chosen || !chosen.texts) return;

  const client = (deps.getClient ?? (getTwitterClient as () => XClientLike | null))();
  if (!client) return;

  const { file, entry } = chosen.item;
  const stamp = () => (deps.now ? now : new Date()).toISOString();
  try {
    // Text only, never a media upload: the link is the post's last line and
    // X draws its card from the page's og:image, billed as a text post
    // ($0.01, an image post is $0.02). A human-approved thread replies to itself.
    let firstId: string | undefined;
    let lastId: string | undefined;
    for (let i = 0; i < chosen.texts.length; i++) {
      const payload: Record<string, unknown> = { text: chosen.texts[i] };
      if (lastId) payload.reply = { in_reply_to_tweet_id: lastId };
      const res = await client.v2.tweet(payload);
      lastId = res?.data?.id;
      if (!lastId) throw new Error('X returned no post id');
      firstId ??= lastId;
      if (i < chosen.texts.length - 1) await wait(2000);
    }
    const id = firstId!;
    const at = stamp();
    const config = loadConfig();
    markPostedOn(entry, 'x', { id, url: `https://x.com/${config.handle.replace(/^@/, '')}/status/${id}`, at });
    const cost = chosen.cost ?? state.rules.costPerPost;
    chargeX(budget, cost);
    history.push({
      tweetId: id,
      // Spend belongs to the day it happens, not to the queue file's date.
      date: utcDay(new Date(at)),
      tracker: entry.tracker,
      type: entry.type,
      voice: entry.voice,
      lang: entry.lang,
      text: entry.text,
      cost,
      utmClicks: 0,
      publishedAt: at,
      platform: 'x',
    });
    console.log(`[x] Posted ${entry.tracker}/${entry.type}/${entry.lang} → ${id} (${chosen.reason}${chosen.score !== null ? `, score ${chosen.score}` : ''})`);
  } catch (err) {
    console.error(`[x] Failed: ${entry.tracker}/${entry.type}:`, err);
    if (isXSpendCapError(err)) {
      // The account's month, not this entry: nothing is closed for X. The
      // pause stops every later run before it builds a client, so this
      // branch (and its alert) happens once per cap.
      pauseX(budget, deps.now ? now : new Date(), 'X API 403: monthly spend cap reached (developer portal)');
      const message = `🚫 X posting paused until ${budget.xPausedUntil}: X answered 403 "monthly spend cap reached" on ${entry.tracker}/${entry.type}, while budget.json says $${budget.remaining.toFixed(2)} is left. No entry was dropped. Raise the cap in the X developer portal, then dispatch post-social-queue.yml with x_resume=true; otherwise X resumes on its own when the month turns.`;
      console.log(`::warning::[x] ${message}`);
      deps.onSpendCap?.(message);
    } else if (isPermanentXError(err)) {
      // Recorded for X only: Bluesky may still post the entry.
      entry.droppedOn = { ...(entry.droppedOn ?? {}), x: 'permanent X API error (duplicate content or account restricted)' };
      console.log(`::warning::[x] Permanent X API error — ${entry.tracker}/${entry.type} will not be retried on X`);
    }
    // Transient errors (rate limits, network) leave the entry due → retried next run.
  }

  // One post per run, so one save covers it; saved even after a failure.
  saveQueue(file.date, file.entries);
  saveBudget(budget);
  saveHistory(history);
  console.log(`[x] Done. X budget: $${budget.spent.toFixed(2)}/$${budget.monthlyTarget.toFixed(2)}, ${xPostsOn(utcDay(now), files, xHistory(history)).length} X post(s) today`);
}

// ── Dry run ──

const FIRST_RUN_HOUR = 7;
const LAST_RUN_HOUR = 23;

/** The hourly runs left today (post-social-queue.yml: minute 13, 07–23 UTC). */
export function remainingRunsToday(now: Date): Date[] {
  const out: Date[] = [];
  const day = utcDay(now);
  for (let h = FIRST_RUN_HOUR; h <= LAST_RUN_HOUR; h++) {
    const t = new Date(`${day}T${String(h).padStart(2, '0')}:13:00Z`);
    if (t.getTime() > now.getTime()) out.push(t);
  }
  return out;
}

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * What X would post now and at each remaining hourly run today (state
 * carried forward in memory), and why every other candidate is skipped.
 * Reads the real files; writes nothing; never builds an X client.
 */
export function dryRunReport(now: Date, mode: XMode, deps: PostToXDeps = {}): void {
  const log = deps.log ?? ((l: string) => console.log(l));
  const state = loadState(now, deps, true);
  // Work on copies: nothing the simulation marks reaches a file.
  state.files = structuredClone(state.files);
  state.history = structuredClone(state.history);
  state.budget = structuredClone(state.budget);
  normalizeLegacy(state.files);
  // In the workflow the Bluesky step runs first and settles entries still
  // pending (social-judge settlePending); the preview does the same in memory.
  for (const e of state.files.flatMap(f => f.entries)) settlePending(e);
  const { rules, budget } = state;

  log(`X dry run at ${now.toISOString()} — reads the real queue, posts nothing, writes nothing.`);
  log(`Switch: X_POSTING_ENABLED=${process.env.X_POSTING_ENABLED ?? '(unset)'}, X_AUTO_MODE=${process.env.X_AUTO_MODE ?? '(unset)'}; previewing mode "${mode}"${mode === 'rules' ? ' (judge approvals under the X rules + human approvals)' : ' (human approvals only)'}.`);
  log(`Rules: ≤ ${rules.maxPerDay} X posts per UTC day, ${rules.minGapHours} h apart; types ${rules.autoTypes.join(', ')}; hashtag ${rules.hashtag ?? 'none'}; text only at $${rules.costPerPost.toFixed(2)}.`);
  log(`Budget: $${budget.spent.toFixed(2)} spent of $${budget.monthlyTarget.toFixed(2)} this month, $${budget.remaining.toFixed(2)} left.`);
  const paused = xPauseAt(budget, now);
  if (paused) {
    log(`X is paused until ${paused.until} (${paused.reason}): the poster makes no X API call and posts nothing until then, or until post-social-queue.yml is dispatched with x_resume.`);
    return;
  }
  const xHist0 = xHistory(state.history);
  log(`X posts today so far: ${xPostsOn(utcDay(now), state.files, xHist0).length}. Queue files: ${state.files.map(f => `${f.date} (${f.entries.length})`).join(', ')}.`);
  if (mode === 'rules' && process.env.X_POSTING_ENABLED !== 'true') log('Note: X_POSTING_ENABLED is not \'true\', so nothing would actually post.');

  // This moment counts as a run only inside the schedule (a dispatch can run
  // the poster at any hour, but the hourly runs are 07:13-23:13 UTC).
  const inSchedule = now.getUTCHours() >= FIRST_RUN_HOUR && now.getUTCHours() <= LAST_RUN_HOUR;
  const runs = [...(inSchedule ? [now] : []), ...remainingRunsToday(now)];
  const posted: { at: Date; d: XDecision }[] = [];
  const lastReason = new Map<TrackedEntry, XDecision>();
  for (const at of runs) {
    // The Bluesky step runs first and drops what its own gate refuses; an
    // entry no platform posted is then closed, and X never sees it either.
    for (const f of state.files) {
      for (const e of f.entries) {
        if (e.lang !== SOCIAL_LANGUAGE || e.postedTo?.bluesky || e.droppedOn?.bluesky) continue;
        if ((e.status !== 'auto_approved' && e.status !== 'approved') || Date.parse(e.publishAt) > at.getTime()) continue;
        const gate = blueskyPostGate(e, { priors: state.history, now: at, platform: 'bluesky', unverifiedEvents: state.unverifiedEvents });
        if (gate) markDroppedOn(e, 'bluesky', `Bluesky gate: ${gate}`);
      }
    }
    const decisions = plan(state, mode, at);
    for (const d of decisions) lastReason.set(d.item.entry, d);
    const chosen = decisions.find(d => d.verdict === 'post');
    if (!chosen) continue;
    posted.push({ at, d: chosen });
    // Carry the simulated post forward, as a real run would record it.
    const iso = at.toISOString();
    markPostedOn(chosen.item.entry, 'x', { id: `dry-run-${posted.length}`, at: iso });
    chargeX(state.budget, chosen.cost ?? rules.costPerPost);
    state.history.push({
      tweetId: `dry-run-${posted.length}`, date: utcDay(at), tracker: chosen.item.entry.tracker, type: chosen.item.entry.type,
      voice: chosen.item.entry.voice, lang: chosen.item.entry.lang, text: chosen.item.entry.text,
      cost: chosen.cost ?? rules.costPerPost, utmClicks: 0, publishedAt: iso, platform: 'x',
    });
  }

  log('');
  log(`Would post ${posted.length} today${posted.length ? ':' : '.'}`);
  posted.forEach(({ at, d }, i) => {
    const e = d.item.entry;
    log(`${i + 1}. run ${at.toISOString().slice(11, 16)} UTC — ${e.type} ${e.tracker} (${d.approval === 'manual' ? 'human approval' : `score ${d.score}`}; slot ${e.publishAt.slice(0, 16)}Z, file ${d.item.file.date})`);
    for (const t of d.texts ?? []) for (const line of t.split('\n')) log(`     | ${line}`);
  });

  const rest = [...lastReason.values()].filter(d => !posted.some(p => p.d.item.entry === d.item.entry));
  if (rest.length) {
    log('');
    log('Not posted today, and why (as of the last run that saw it):');
    for (const d of rest) {
      const e = d.item.entry;
      log(`- [${d.verdict}] ${e.type} ${e.tracker}/${e.lang} (slot ${e.publishAt.slice(0, 16)}Z${d.score !== null ? `, score ${d.score}` : ''}): ${d.reason}`);
      log(`    "${clip(one(e.text))}"`);
    }
  }
  const notDue = state.files.flatMap(f => f.entries).filter(e => !lastReason.has(e));
  if (notDue.length) {
    log('');
    log(`Not candidates for X (${notDue.length}): ${summarizeNotDue(notDue, now, mode, state.languages)}`);
  }
}

/** Why the remaining queue entries never reached the plan, counted. */
function summarizeNotDue(entries: TrackedEntry[], now: Date, mode: XMode, languages: readonly string[]): string {
  const counts = new Map<string, number>();
  const add = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  const dayEnd = new Date(`${utcDay(now)}T23:59:59Z`);
  for (const e of entries) {
    if (e.postedTo?.x) add('already on X');
    else if (e.droppedOn?.x) add('refused by X before');
    else if (e.status === 'rejected' || e.status === 'dropped' || e.status === 'expired') add(`${e.status}${e.dropReason ? ` (${clip(e.dropReason, 70)})` : ' by the judge or a poster'}`);
    else if (e.status === 'pending_review' || e.status === 'held') add(`still ${e.status}`);
    else if (!languages.includes(e.lang)) add(`language ${e.lang}`);
    else if (mode === 'off' && e.approval !== 'manual' && e.status !== 'approved') add('judge-approved, but X_AUTO_MODE is off');
    else if (Date.parse(e.publishAt) > dayEnd.getTime()) add('slot after today');
    else if (now.getTime() - Date.parse(e.publishAt) > CATCH_UP_MS) add('older than the 26 h catch-up window');
    else add('other');
  }
  return [...counts.entries()].map(([k, n]) => `${n} ${k}`).join('; ');
}

function modeArg(argv: string[]): XMode | undefined {
  const i = argv.indexOf('--mode');
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (v !== 'rules' && v !== 'off') throw new Error(`--mode must be "rules" or "off", got ${v ?? '(nothing)'}`);
  return v;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dryRun = process.argv.includes('--dry-run');
  const mode = modeArg(process.argv);
  if (mode && !dryRun) {
    console.error('[x] --mode only previews (with --dry-run); the real switch is the X_AUTO_MODE variable');
    process.exit(2);
  }
  const capOut = process.argv.indexOf('--spend-cap-out');
  const capFile = capOut === -1 ? undefined : process.argv[capOut + 1];
  postToX(dryRun, {
    mode,
    resume: process.argv.includes('--resume'),
    ...(capFile ? { onSpendCap: (message: string) => writeFileSync(capFile, message) } : {}),
  }).catch(err => {
    console.error('[x] Fatal error:', err);
    process.exit(1);
  });
}
