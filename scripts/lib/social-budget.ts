/**
 * social-budget.ts — the X budget, kept apart from Bluesky.
 *
 * `budget.json` exists because X charges per post ($0.01 text, $0.02 with an
 * image; $1/month target). Bluesky is free, but bluesky-post.ts checked and
 * charged the same counter: November closed at $0.84 of $1.00 with zero
 * tweets, all of it Bluesky (audit 2026-12, SC-03 / subsistemas S5). At ~60
 * posts a month Bluesky would have exhausted the budget and then blocked both
 * itself ("Monthly budget exhausted") and X.
 *
 * Now `spent`, `remaining` and `tweetsPosted` are X only, and Bluesky keeps
 * its own uncapped counter under `bluesky`. A budget file written before this
 * split (no `ledger`) is rebuilt once from history.json: rows whose id is an
 * AT URI are Bluesky, everything else is X.
 */
import type { BudgetData, HistoryEntry } from '../social-types.js';

export const BUDGET_LEDGER = 2;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function isBlueskyPostId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith('at://');
}

function platformOf(h: HistoryEntry): 'bluesky' | 'x' | 'bluesky_es' {
  if (h.platform) return h.platform;
  return isBlueskyPostId(h.tweetId) ? 'bluesky' : 'x';
}

/**
 * Rebuild a pre-split budget from history for `month` (YYYY-MM). Returns true
 * when it changed anything. Idempotent: a budget already on BUDGET_LEDGER is
 * left alone.
 */
export function normalizeBudget(budget: BudgetData, history: readonly HistoryEntry[], month: string): boolean {
  if (budget.ledger === BUDGET_LEDGER) return false;
  const rows = history.filter((h) => (h.date ?? '').startsWith(month));
  const x = rows.filter((h) => platformOf(h) === 'x');
  budget.spent = round2(x.reduce((s, h) => s + (Number(h.cost) || 0), 0));
  budget.tweetsPosted = x.length;
  budget.remaining = round2(budget.monthlyTarget - budget.spent);
  budget.bluesky = { posts: rows.length - x.length };
  budget.ledger = BUDGET_LEDGER;
  return true;
}

/** An X post went out: charge it. */
export function chargeX(budget: BudgetData, cost: number): void {
  budget.spent = round2(budget.spent + (Number(cost) || 0));
  budget.remaining = round2(budget.monthlyTarget - budget.spent);
  budget.tweetsPosted++;
}

/** A Bluesky post went out: count it, charge nothing. */
export function recordBlueskyPost(budget: BudgetData): void {
  budget.bluesky = { posts: (budget.bluesky?.posts ?? 0) + 1 };
}

/** The X gate. Bluesky never asks. */
export function xBudgetExhausted(budget: BudgetData): boolean {
  return !(budget.remaining > 0);
}

// ── X's own spend cap ──────────────────────────────────────────────────────
//
// The developer portal has a monthly spend cap that budget.json knows nothing
// about. From 2026-12-18 11:17 UTC X answered every post with 403 "Your
// monthly spend cap has been reached" while budget.json said $0.90 was left:
// the poster filed it under "duplicate content or account restricted", closed
// the best entry of each run for X for good, and the job stayed green with
// no alert (round-3 audits, social 1 / pipelines N2). A spend-cap answer is
// about the account's month, not about the entry: nothing is marked, X is
// paused in budget.json until the cap resets, and the ops chat hears once.

/** X refused the post because the account's monthly spend cap is used up. */
export function isXSpendCapError(err: unknown): boolean {
  const e = err as {
    code?: number;
    data?: { status?: number; type?: string; detail?: string; title?: string; errors?: Array<{ message?: string }> };
    errors?: Array<{ message?: string }>;
  };
  if (e?.code !== 403 && e?.data?.status !== 403) return false;
  const text = [
    e?.data?.type,
    e?.data?.detail,
    e?.data?.title,
    ...[...(e?.errors ?? []), ...(e?.data?.errors ?? [])].map((x) => x?.message),
  ].filter(Boolean).join(' ').toLowerCase();
  return text.includes('spend-cap-reached') || /spend(ing)?[ -]cap/.test(text);
}

/** 00:00 UTC on the first day of the month after `now`: when X's monthly cap resets. */
export function firstOfNextMonthUtc(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

/** Record that X refuses posts until its cap resets. */
export function pauseX(budget: BudgetData, now: Date, reason: string): void {
  budget.xPausedUntil = firstOfNextMonthUtc(now);
  budget.xPauseReason = reason;
  budget.xPausedAt = now.toISOString();
}

export function clearXPause(budget: BudgetData): boolean {
  const had = budget.xPausedUntil !== undefined || budget.xPauseReason !== undefined || budget.xPausedAt !== undefined;
  delete budget.xPausedUntil;
  delete budget.xPauseReason;
  delete budget.xPausedAt;
  return had;
}

/** The pause in force at `now`, or null (none, unreadable, or already over). */
export function xPauseAt(budget: BudgetData, now: Date): { until: string; reason: string } | null {
  const until = typeof budget.xPausedUntil === 'string' ? Date.parse(budget.xPausedUntil) : NaN;
  if (Number.isNaN(until) || now.getTime() >= until) return null;
  return { until: budget.xPausedUntil as string, reason: budget.xPauseReason ?? 'no reason recorded' };
}
