/**
 * Shared types and utilities for the Social Command Center pipeline.
 */
import fs from 'fs';
import path from 'path';
import { normalizeBudget } from './lib/social-budget.js';

// ── Types ──

/**
 * Tweet types.
 *
 * `hot_take` and `meme` were removed after the account was suspended for
 * "inauthentic behavior". Both generated provocative or comedic content at
 * volume, which is the pattern anti-spam systems look for, and neither drew on
 * anything a competitor could not reproduce with a prompt.
 *
 * The four types that replaced them can only be written by something that has
 * actually tracked the data: 2,299 recorded contested claims across 110
 * trackers, 685 casualty figures flagged as disputed, and a 14-day escalation
 * baseline per tracker. That is the differentiator — what the account knows,
 * not how many personas it performs.
 */
export type TweetType =
  | 'digest'
  | 'breaking'
  | 'thread'
  | 'data_viz'
  | 'contested'      // two sourced sides of a disputed figure
  | 'stale_data'     // an official number frozen while reality moved
  | 'escalation'     // a tracker spiking above its own baseline
  | 'cross_tracker'; // a pattern only visible across many trackers

/**
 * One voice.
 *
 * A single automated account rotating through analyst / journalist / edgy /
 * witty produces the appearance of several people writing, which is close to
 * what X's authenticity policy describes. Authority here comes from the data,
 * not from the register.
 */
export type Voice = 'analyst';

/**
 * What the archive contains, which is not the same question.
 *
 * `history.json` holds 93 posts: 57 `journalist`, 33 `analyst`, 2 `edgy`, one
 * with no voice at all. Those registers existed before the April 2026
 * suspension cut the account to one, and the rows are a record of what was
 * published — narrowing their type to `Voice` would not unpublish them, it
 * would only make every reader of the archive lie about it.
 */
export type ArchivedVoice = Voice | 'journalist' | 'edgy';
export type Verdict = 'PUBLISH' | 'REVIEW' | 'HOLD' | 'KILL';
export type FactCheckStatus = 'verified' | 'warning' | 'unverifiable' | 'failed';
/**
 * `dropped` (2026-12-15): the rules said no — the judge did not return
 * PUBLISH, the entry is not English, it contradicts a recent post, or the
 * day's contested post has gone out — and `dropReason` says which. Final, like
 * `rejected`: nothing waits for a human any more (owner decision O5, social
 * queue review 2026-12-14).
 */
export type QueueStatus = 'auto_approved' | 'pending_review' | 'held' | 'approved' | 'rejected' | 'posted' | 'expired' | 'dropped';

export interface FactCheck {
  claim: string;
  status: FactCheckStatus;
  source: string;
}

/**
 * `method: 'rules'` — written by scripts/lib/social-judge.ts, which checks the
 * post against the tracker data deterministically; `score` is then the share
 * of figures in the post that appear in that data. The model's own opinion of
 * its post is kept in `selfAssessment`, as a record, and can only make the
 * outcome stricter. Entries without `method` predate this (2026-12) and hold
 * the model's self-assessment as the judge.
 */
export interface JudgeAssessment {
  score: number;
  verdict: Verdict;
  comment: string;
  factChecks: FactCheck[];
  method?: 'rules' | 'template';
  selfAssessment?: {
    score?: number;
    verdict?: Verdict;
    comment?: string;
    factChecks?: FactCheck[];
  };
}

export interface QueueEntry {
  id: string;
  type: TweetType;
  voice: Voice;
  tracker: string;
  lang: string;
  text: string;
  hashtags: string[];
  link: string;
  image: string | null;
  memegenUrl: string | null;
  publishAt: string;
  status: QueueStatus;
  estimatedCost: number;
  judge: JudgeAssessment;
  threadTweets: string[] | null;
  tweetId: string | null;
  postedAt: string | null;
  /** Why the rules dropped (or rejected) it; see QueueStatus `dropped`. */
  dropReason?: string;
}

/**
 * The X budget. `spent`, `remaining` and `tweetsPosted` count X only; Bluesky
 * is free and has its own uncapped counter (scripts/lib/social-budget.ts).
 */
export interface BudgetData {
  monthlyTarget: number;
  currentMonth: string;
  spent: number;
  tweetsPosted: number;
  remaining: number;
  /** BUDGET_LEDGER once the X/Bluesky split has been applied to this file. */
  ledger?: number;
  bluesky?: { posts: number };
  /**
   * X refuses posts until this time (ISO): its own monthly spend cap was
   * reached (scripts/lib/social-budget.ts pauseX). The poster calls no X API
   * while it holds; cleared at the monthly reset or by a dispatch of
   * post-social-queue.yml with `x_resume`.
   */
  xPausedUntil?: string;
  xPauseReason?: string;
  xPausedAt?: string;
}

export interface HistoryEntry {
  tweetId: string;
  date: string;
  tracker: string;
  type: TweetType;
  /** Historical rows carry retired registers — see ArchivedVoice. */
  voice: ArchivedVoice;
  lang: string;
  text: string;
  cost: number;
  utmClicks: number;
  publishedAt: string;
  /** Absent on rows written before per-platform history; see social-budget.ts.
   *  `bluesky_es` is the separate Spanish Bluesky account (2026-12-15). */
  platform?: 'bluesky' | 'x' | 'bluesky_es';
}

/**
 * The Spanish Bluesky account's queue entries (2026-12-15). Drafted only
 * when that account is configured (BLUESKY_HANDLE_ES / BLUESKY_PASSWORD_ES);
 * posted only there, never on the English account or X.
 */
export interface SpanishSocialConfig {
  lang: 'es';
  /** At most this many Spanish entries per queue file (day). */
  maxPerDay: number;
  /** Trackers to prefer for Spanish versions (LatAm first). */
  priorityTrackers: string[];
}

export interface SocialConfig {
  baseUrl: string;
  handle: string;
  budget: { monthlyTarget: number; currency: string };
  apiCosts: { contentCreate: number; mediaCreate: number };
  scheduling: { slots: string[]; timezone: string };
  judge: { autoApproveThreshold: number; reviewThreshold: number };
  hashtags: { brandTag: string; maxPerTweet: number; threadsLastOnly: boolean };
  /** Languages of the English account and X: ['en']. */
  languages: string[];
  tweetTypes: TweetType[];
  spanish?: SpanishSocialConfig;
}

// ── Paths ──

const ROOT = process.cwd();
export const PATHS = {
  config: path.join(ROOT, 'social-config.json'),
  budget: path.join(ROOT, 'public', '_social', 'budget.json'),
  history: path.join(ROOT, 'public', '_social', 'history.json'),
  socialDir: path.join(ROOT, 'public', '_social'),
  trackersDir: path.join(ROOT, 'trackers'),
};

// ── Atomic writes ──

/**
 * Atomic write: write to a temp file then rename (rename is atomic on POSIX).
 * Prevents corrupted/truncated JSON if the process is killed mid-write
 * (e.g. a CI runner SIGTERM).
 */
export function atomicWriteFile(filePath: string, content: string): void {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

// ── Loaders ──

export function loadConfig(): SocialConfig {
  return JSON.parse(fs.readFileSync(PATHS.config, 'utf8'));
}

export function loadBudget({ autoSave = true } = {}): BudgetData {
  const budget: BudgetData = JSON.parse(fs.readFileSync(PATHS.budget, 'utf8'));
  const currentMonth = new Date().toISOString().slice(0, 7);
  if (budget.currentMonth !== currentMonth) {
    // Only reset when monthlyTarget is a sane positive number — a malformed
    // budget file would otherwise wipe spend tracking and set remaining=NaN.
    if (typeof budget.monthlyTarget === 'number' && Number.isFinite(budget.monthlyTarget) && budget.monthlyTarget > 0) {
      console.warn(
        `[social] ⚠️  MONTHLY BUDGET RESET: ${budget.currentMonth} → ${currentMonth} ` +
        `(spent $${Number(budget.spent ?? 0).toFixed(2)} / ${budget.tweetsPosted ?? 0} tweets last month; ` +
        `remaining reset to $${budget.monthlyTarget.toFixed(2)})`,
      );
      budget.currentMonth = currentMonth;
      budget.spent = 0;
      budget.tweetsPosted = 0;
      budget.remaining = budget.monthlyTarget;
      budget.bluesky = { posts: 0 };
      // X's own spend cap resets with the month too.
      delete budget.xPausedUntil;
      delete budget.xPauseReason;
      delete budget.xPausedAt;
      if (autoSave) saveBudget(budget);
    } else {
      console.warn(
        `[social] ⚠️  Month rolled over (${budget.currentMonth} → ${currentMonth}) but monthlyTarget ` +
        `is invalid (${JSON.stringify(budget.monthlyTarget)}) — SKIPPING budget reset. Fix public/_social/budget.json.`,
      );
    }
  }
  // One-time split of a budget file that still counts Bluesky as X spend.
  if (typeof budget.monthlyTarget === 'number' && Number.isFinite(budget.monthlyTarget)
    && normalizeBudget(budget, loadHistory(), budget.currentMonth)) {
    console.log(`[social] budget.json migrated to the X-only ledger: spent $${budget.spent.toFixed(2)} on ${budget.tweetsPosted} X post(s), ${budget.bluesky?.posts ?? 0} Bluesky post(s) not charged`);
    if (autoSave) saveBudget(budget);
  }
  return budget;
}

export function saveBudget(budget: BudgetData): void {
  atomicWriteFile(PATHS.budget, JSON.stringify(budget, null, 2));
}

export function loadHistory(): HistoryEntry[] {
  if (!fs.existsSync(PATHS.history)) return [];
  return JSON.parse(fs.readFileSync(PATHS.history, 'utf8'));
}

export function saveHistory(history: HistoryEntry[]): void {
  atomicWriteFile(PATHS.history, JSON.stringify(history, null, 2));
}

export function loadQueue(date: string): QueueEntry[] {
  const queuePath = path.join(PATHS.socialDir, `queue-${date}.json`);
  if (!fs.existsSync(queuePath)) return [];
  return JSON.parse(fs.readFileSync(queuePath, 'utf8'));
}

export function saveQueue(date: string, queue: QueueEntry[]): void {
  fs.mkdirSync(PATHS.socialDir, { recursive: true });
  const queuePath = path.join(PATHS.socialDir, `queue-${date}.json`);
  atomicWriteFile(queuePath, JSON.stringify(queue, null, 2));
}

// ── Character counting ──

const TCO_LINK_LENGTH = 23;
const URL_REGEX = /https?:\/\/\S+/g;

/**
 * Computes the character count X would use for a post.
 * X wraps every URL to t.co (23 chars), regardless of actual length.
 */
export function twitterWeightedLength(text: string): number {
  let length = text.length;
  const urls = text.match(URL_REGEX);
  if (urls) {
    for (const url of urls) {
      length += TCO_LINK_LENGTH - url.length;
    }
  }
  return length;
}

/**
 * Compute the estimated cost of a queue entry.
 */
export function estimateCost(entry: Pick<QueueEntry, 'image' | 'threadTweets'>, config: SocialConfig): number {
  const { contentCreate, mediaCreate } = config.apiCosts;
  if (entry.threadTweets) {
    const threadCost = entry.threadTweets.length * contentCreate;
    return entry.image ? threadCost + mediaCreate : threadCost;
  }
  return entry.image ? contentCreate + mediaCreate : contentCreate;
}

export function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}
