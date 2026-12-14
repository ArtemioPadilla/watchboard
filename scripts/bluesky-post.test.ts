import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({
  queues: {} as Record<string, any[]>,
  saves: [] as Array<{ date: string; posted: string[] }>,
  budget: null as any,
  budgetSaves: [] as any[],
  history: [] as any[],
}));
vi.mock('./social-types.js', () => ({
  todayDateString: () => '2026-09-24',
  loadConfig: () => ({}),
  loadBudget: () => store.budget,
  loadHistory: () => store.history,
  loadQueue: (date: string) => store.queues[date] ?? [],
  saveQueue: (date: string, q: any[]) => { store.saves.push({ date, posted: q.filter(e => e.status === 'posted').map(e => e.id) }); },
  saveBudget: (b: any) => { store.budgetSaves.push(JSON.parse(JSON.stringify(b))); },
  saveHistory: () => {},
}));
import { postFromQueue, formatBlueskyPost, threadLastPost } from './bluesky-post';
import { shortDisclosureLine, withDisclosure } from '../src/lib/ai-disclosure';

const TODAY = '2026-09-24';
const YESTERDAY = '2026-09-23';
const NOW = new Date('2026-09-24T08:05:00Z');

const entry = (id: string, text: string, over: Record<string, unknown> = {}) => ({
  id, type: 'digest', voice: 'analyst', tracker: 'gaza-war', lang: 'en', text, hashtags: [], link: 'https://watchboard.dev/gaza-war/',
  image: null, memegenUrl: null, publishAt: '2026-09-24T00:00:00Z', status: 'approved', estimatedCost: 0.01, judge: {}, threadTweets: null, tweetId: null, postedAt: null,
  ...over,
});

function makeAgent(onPost?: (r: any, n: number) => any) {
  const posted: any[] = [];
  const agent: any = {
    session: { did: 'did:plc:bot' },
    getAuthorFeed: async () => ({ data: { feed: [] } }),
    post: async (r: any) => {
      posted.push(r);
      const custom = onPost?.(r, posted.length);
      return custom ?? { uri: `at://did:plc:bot/app.bsky.feed.post/${posted.length}`, cid: 'c' };
    },
  };
  return { agent, posted };
}

const run = (agent: any, now = NOW) =>
  postFromQueue(false, { getAgent: async () => agent, sleep: async () => {}, now: () => now });

describe('postFromQueue', () => {
  beforeEach(() => {
    store.saves = [];
    store.budgetSaves = [];
    store.history = [];
    store.queues = {};
    store.budget = { monthlyTarget: 1, currentMonth: '2026-09', spent: 0.5, tweetsPosted: 3, remaining: 0.5, ledger: 2, bluesky: { posts: 0 } };
  });

  it('persists after each post, so a crash on the 2nd keeps the 1st recorded', async () => {
    store.queues[TODAY] = [entry('a', 'First headline\nbody'), entry('b', 'Second headline\nbody')];
    // What had been persisted when the 2nd post started. postSkeet swallows a thrown
    // post() and the loop always reaches a final save, so checking store.saves after
    // the run would pass even without the per-post persist. A real crash (runner
    // killed mid-request) never reaches that final save: only what was on disk at
    // this moment survives.
    let savedBeforeSecondPost: Array<{ date: string; posted: string[] }> | null = null;
    const { agent, posted } = makeAgent((_r, n) => {
      if (n === 2) { savedBeforeSecondPost = store.saves.map(s => ({ ...s, posted: [...s.posted] })); throw new Error('network'); }
      return undefined;
    });
    await run(agent);
    expect(posted).toHaveLength(2);
    expect(savedBeforeSecondPost).not.toBeNull();
    expect(savedBeforeSecondPost!.at(-1)).toEqual({ date: TODAY, posted: ['a'] });
    expect(store.queues[TODAY][0].tweetId).toBe('at://did:plc:bot/app.bsky.feed.post/1');
    expect(store.queues[TODAY][1].status).toBe('approved');
  });

  it('does not re-post an entry already on its own feed; marks it posted with that uri', async () => {
    store.queues[TODAY] = [entry('a', 'First headline\nbody')];
    const { agent, posted } = makeAgent();
    // First run publishes and captures the exact text that went out.
    await run(agent);
    const sentText = (posted[0] as { text: string }).text;
    // Simulate the failed push: the queue on disk is the pre-run one, the feed already has the post.
    store.queues[TODAY] = [entry('a', 'First headline\nbody')];
    posted.length = 0;
    agent.getAuthorFeed = async () => ({ data: { feed: [{ post: { uri: 'at://new', record: { text: sentText, createdAt: new Date().toISOString() } } }] } });
    await run(agent);
    expect(posted).toHaveLength(0);
    expect(store.queues[TODAY][0]).toMatchObject({ status: 'posted', tweetId: 'at://new' });
  });

  // C-08: GitHub ran 60 of 120 slots in November. An entry whose slot was
  // skipped used to vanish at midnight because only today's file was read.
  it('posts an entry from yesterday\'s file whose 22:00 slot never ran, and saves it to that file', async () => {
    store.queues[YESTERDAY] = [entry('late', 'Missed headline\nbody', { publishAt: '2026-09-23T22:00:00Z', status: 'auto_approved' })];
    store.queues[TODAY] = [];
    const { agent, posted } = makeAgent();
    await run(agent);
    expect(posted).toHaveLength(1);
    expect(store.queues[YESTERDAY][0].postedTo?.bluesky?.id).toBe('at://did:plc:bot/app.bsky.feed.post/1');
    expect(store.saves.some(s => s.date === YESTERDAY && s.posted.includes('late'))).toBe(true);
  });

  it('posts the missed earlier slot of today on the next run, oldest first', async () => {
    store.queues[TODAY] = [
      entry('b', 'Later headline\nbody', { publishAt: '2026-09-24T08:00:00Z' }),
      entry('a', 'Earlier headline\nbody', { publishAt: '2026-09-23T13:00:00Z' }),
    ];
    const { agent, posted } = makeAgent();
    await run(agent);
    expect(posted.map(p => p.text.split('\n')[0].replace(/^\S+ /, ''))).toEqual(['Earlier headline', 'Later headline']);
  });

  it('leaves an entry older than the 26 h catch-up window alone', async () => {
    store.queues[YESTERDAY] = [entry('old', 'Stale headline\nbody', { publishAt: '2026-09-23T05:00:00Z' })];
    const { agent, posted } = makeAgent();
    await run(agent);
    expect(posted).toHaveLength(0);
    expect(store.queues[YESTERDAY][0].status).toBe('approved');
  });

  // SC-03: Bluesky is free; it used to charge (and be blocked by) X's budget.
  it('posts with the X budget exhausted and does not charge it', async () => {
    store.budget = { monthlyTarget: 1, currentMonth: '2026-09', spent: 1, tweetsPosted: 100, remaining: 0, ledger: 2, bluesky: { posts: 4 } };
    store.queues[TODAY] = [entry('a', 'Headline\nbody')];
    const { agent, posted } = makeAgent();
    await run(agent);
    expect(posted).toHaveLength(1);
    const last = store.budgetSaves.at(-1);
    expect(last).toMatchObject({ spent: 1, remaining: 0, tweetsPosted: 100, bluesky: { posts: 5 } });
    expect(store.history[0]).toMatchObject({ platform: 'bluesky', cost: 0 });
  });

  // C-06: links carried utm_source=x and posts had no language.
  it('tags the post with its language and links with utm_source=bluesky', async () => {
    store.queues[TODAY] = [entry('a', 'Titular\ncuerpo', { lang: 'es', link: 'https://watchboard.dev/gaza-war/?utm_source=x&utm_medium=digest' })];
    const { agent, posted } = makeAgent();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      await run(agent);
    } finally {
      fetchSpy.mockRestore();
    }
    expect(posted[0].langs).toEqual(['es']);
    const uri = new URL(posted[0].embed.external.uri);
    expect(uri.searchParams.get('utm_source')).toBe('bluesky');
    expect(uri.searchParams.get('utm_medium')).toBe('digest');
    expect(uri.searchParams.get('utm_campaign')).toBe('2026-09-24');
  });
});

// E6-01: queue posts are model-written, so they carry the short AI label.
describe('the AI label on Bluesky posts', () => {
  const graphemes = (t: string) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(t)].length;

  it('reserves the label before fitting the description, in the post language', () => {
    const long = 'word '.repeat(200);
    for (const lang of ['en', 'es']) {
      const post = formatBlueskyPost('Headline', long, 'https://watchboard.dev/gaza-war/', '🕊', lang);
      expect(post.endsWith(shortDisclosureLine({ locale: lang }))).toBe(true);
      expect(graphemes(post)).toBeLessThanOrEqual(300);
    }
    const hugeTitle = formatBlueskyPost('T'.repeat(400), 'd', 'https://watchboard.dev/gaza-war/', '🕊');
    expect(hugeTitle.endsWith(shortDisclosureLine())).toBe(true);
    expect(graphemes(hugeTitle)).toBeLessThanOrEqual(300);
  });

  it('does not repeat a one-line text as its own description', () => {
    const text = "The UK accuses Russia's FSB of a cyberattack on the British energy sector in June and sanctions FSB Centre 16, Al Jazeera reports on 14 December 2026. Russia's response not yet recorded.";
    const post = formatBlueskyPost(text, text, 'https://watchboard.dev/ukraine-war/events/x', '🇺🇦');
    expect(post).toBe(`🇺🇦 ${text}\n\n🔗 watchboard.dev/ukraine-war/\n${shortDisclosureLine()}`);
    expect(post.match(/The UK accuses/g)).toHaveLength(1);
  });

  it('keeps the lines after the title as the description', () => {
    const post = formatBlueskyPost('Headline', 'Headline\nBody line.', 'https://watchboard.dev/gaza-war/', '🕊');
    expect(post).toBe(`🕊 Headline\n\nBody line.\n\n🔗 watchboard.dev/gaza-war/\n${shortDisclosureLine()}`);
  });

  it('replaces the long RSS label with the short one instead of carrying both', () => {
    const post = formatBlueskyPost('Headline', withDisclosure('Body.'), 'https://watchboard.dev/gaza-war/', '🕊');
    expect(post).not.toContain('cited sources');
    expect(post.match(/watchboard\.dev\/methodology/g)).toHaveLength(1);
  });

  it('labels the last post of a thread when it fits', () => {
    expect(threadLastPost('Wrap-up.', 'https://watchboard.dev/x/', 'es')).toBe(`Wrap-up.\n\n🔗 https://watchboard.dev/x/\n${shortDisclosureLine({ locale: 'es' })}`);
  });

  it('is what goes out', async () => {
    store.saves = []; store.budgetSaves = []; store.history = [];
    store.budget = { monthlyTarget: 1, currentMonth: '2026-09', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2, bluesky: { posts: 0 } };
    store.queues = { [TODAY]: [entry('a', 'Headline\nBody')] };
    const { agent, posted } = makeAgent();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      await run(agent);
    } finally {
      fetchSpy.mockRestore();
    }
    expect(posted[0].text).toContain(shortDisclosureLine());
  });
});
