import { describe, it, expect } from 'vitest';
import { normalizeBudget, chargeX, recordBlueskyPost, xBudgetExhausted, BUDGET_LEDGER } from './social-budget';
import type { BudgetData, HistoryEntry } from '../social-types';

const row = (tweetId: string, date: string, cost: number): HistoryEntry => ({
  tweetId, date, tracker: 't', type: 'digest', voice: 'analyst', lang: 'en', text: 'x', cost, utmClicks: 0, publishedAt: `${date}T10:00:00Z`,
});

describe('social budget (SC-03)', () => {
  it('rebuilds a pre-split budget: Bluesky rows stop counting as X spend', () => {
    // November as audited: $0.84 spent, zero tweets, all of it Bluesky.
    const b: BudgetData = { monthlyTarget: 1, currentMonth: '2026-11', spent: 0.84, tweetsPosted: 60, remaining: 0.16 };
    const history = [
      ...Array.from({ length: 42 }, (_, i) => row(`at://did:plc:x/app.bsky.feed.post/${i}`, '2026-11-10', 0.02)),
      row('1777', '2026-04-07', 0.01), // an April tweet does not count in November
    ];
    expect(normalizeBudget(b, history, '2026-11')).toBe(true);
    expect(b).toMatchObject({ spent: 0, tweetsPosted: 0, remaining: 1, bluesky: { posts: 42 }, ledger: BUDGET_LEDGER });
    expect(normalizeBudget(b, history, '2026-11')).toBe(false);
  });

  it('keeps real X spend when rebuilding', () => {
    const b: BudgetData = { monthlyTarget: 1, currentMonth: '2026-12', spent: 0.5, tweetsPosted: 9, remaining: 0.5 };
    normalizeBudget(b, [row('1', '2026-12-01', 0.02), row('2', '2026-12-02', 0.01), row('at://a/app.bsky.feed.post/1', '2026-12-02', 0.01)], '2026-12');
    expect(b).toMatchObject({ spent: 0.03, tweetsPosted: 2, remaining: 0.97, bluesky: { posts: 1 } });
  });

  it('a Bluesky post never changes spent; an X post does', () => {
    const b: BudgetData = { monthlyTarget: 1, currentMonth: '2026-12', spent: 0.99, tweetsPosted: 1, remaining: 0.01, ledger: 2 };
    recordBlueskyPost(b);
    expect(b).toMatchObject({ spent: 0.99, remaining: 0.01, tweetsPosted: 1, bluesky: { posts: 1 } });
    chargeX(b, 0.01);
    expect(b).toMatchObject({ spent: 1, remaining: 0, tweetsPosted: 2 });
    expect(xBudgetExhausted(b)).toBe(true);
  });
});
