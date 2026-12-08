import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({
  queues: {} as Record<string, any[]>,
  saves: [] as string[],
  budget: null as any,
  history: [] as any[],
}));
vi.mock('./social-types.js', () => ({
  loadConfig: () => ({ handle: '@watchboard_dev', languages: ['en', 'es'] }),
  loadBudget: () => store.budget,
  loadHistory: () => store.history,
  loadQueue: (date: string) => store.queues[date] ?? [],
  saveQueue: (date: string) => { store.saves.push(date); },
  saveBudget: () => {},
  saveHistory: () => {},
}));
import { postToX } from './post-social-queue';
import { shortDisclosureLine } from '../src/lib/ai-disclosure';

const NOW = new Date('2026-12-08T08:04:00Z');

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'digest', voice: 'analyst', tracker: 'gaza-war', lang: 'en', text: `Text ${id}`, hashtags: ['#Gaza', '#Watchboard'],
  link: 'https://watchboard.dev/gaza-war/', image: null, memegenUrl: null, publishAt: '2026-12-08T08:00:00Z',
  status: 'approved', estimatedCost: 0.01, judge: { comment: '' }, threadTweets: null, tweetId: null, postedAt: null,
  ...over,
});

function client() {
  const tweets: any[] = [];
  return {
    tweets,
    api: {
      v1: { uploadMedia: async () => 'm1' },
      v2: { tweet: async (p: any) => { tweets.push(p); return { data: { id: String(1000 + tweets.length) } }; } },
    },
  };
}

const run = (c: ReturnType<typeof client>, allowAutoApproved = false) =>
  postToX(false, { getClient: () => c.api, sleep: async () => {}, now: () => NOW, allowAutoApproved });

describe('postToX', () => {
  beforeEach(() => {
    store.queues = {};
    store.saves = [];
    store.history = [];
    store.budget = { monthlyTarget: 1, currentMonth: '2026-12', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2, bluesky: { posts: 7 } };
  });

  // C-08: the 22:00 run that never started used to lose the entry at midnight.
  it('posts yesterday\'s approved entry whose slot was skipped, on the next run, and saves that file', async () => {
    store.queues['2026-12-07'] = [entry('y', { publishAt: '2026-12-07T22:00:00Z' })];
    const c = client();
    await run(c);
    expect(c.tweets).toHaveLength(1);
    expect(store.queues['2026-12-07'][0].postedTo.x.id).toBe('1001');
    expect(store.saves).toContain('2026-12-07');
  });

  it('keeps the manual-approval gate: an auto-approved entry is not posted unless allowed', async () => {
    store.queues['2026-12-08'] = [entry('a', { status: 'auto_approved' })];
    const c = client();
    await run(c);
    expect(c.tweets).toHaveLength(0);
    await run(c, true);
    expect(c.tweets).toHaveLength(1);
  });

  it('charges the X budget, records platform x, and links with utm_source=x', async () => {
    store.queues['2026-12-08'] = [entry('a', { link: 'https://watchboard.dev/gaza-war/?utm_source=bluesky' })];
    const c = client();
    await run(c);
    expect(store.budget).toMatchObject({ spent: 0.01, remaining: 0.99, tweetsPosted: 1, bluesky: { posts: 7 } });
    expect(store.history[0]).toMatchObject({ platform: 'x', tweetId: '1001' });
    const link = c.tweets[0].text.split('\n\n')[1];
    expect(new URL(link).searchParams.get('utm_source')).toBe('x');
  });

  // E6-01: the AI label goes on the post when it fits.
  it('adds the short AI label line under the body when the post has room', async () => {
    store.queues['2026-12-08'] = [entry('a', { lang: 'es' })];
    const c = client();
    await run(c);
    expect(c.tweets[0].text.split('\n\n')[0]).toBe(`Text a\n${shortDisclosureLine({ locale: 'es' })}`);
  });

  it('posts nothing when the X budget is exhausted', async () => {
    store.budget = { ...store.budget, spent: 1, remaining: 0 };
    store.queues['2026-12-08'] = [entry('a')];
    const c = client();
    await run(c);
    expect(c.tweets).toHaveLength(0);
  });
});
