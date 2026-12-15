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
