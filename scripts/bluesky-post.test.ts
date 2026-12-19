import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({
  queues: {} as Record<string, any[]>,
  saves: [] as Array<{ date: string; posted: string[] }>,
  budget: null as any,
  budgetSaves: [] as any[],
  history: [] as any[],
}));
// Event marks are read from trackers/; the fixtures link no real event.
vi.mock('./lib/unverified-events-node.js', () => ({ loadUnverifiedEventPaths: () => new Set<string>() }));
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
import { postFromQueue, formatBlueskyPost, threadLastPost, fitWhole, linkDisplay, withLinkFacet } from './bluesky-post';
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

const run = (agent: any, now = NOW, minGapMs?: number) =>
  postFromQueue(false, { getAgent: async () => agent, sleep: async () => {}, now: () => now, minGapMs });

describe('postFromQueue', () => {
  beforeEach(() => {
    store.saves = [];
    store.budgetSaves = [];
    store.history = [];
    store.queues = {};
    store.budget = { monthlyTarget: 1, currentMonth: '2026-09', spent: 0.5, tweetsPosted: 3, remaining: 0.5, ledger: 2, bluesky: { posts: 0 } };
  });

  it('does not post an event page the account already posted this week, from an older queue file (2026-12 audit)', async () => {
    const link = 'https://watchboard.dev/venezuela/events/2026-09-21-rodriguez-largest-presidential-pardon';
    store.queues['2026-09-22'] = [entry('old', 'Venezuela announced its largest pardon.', {
      tracker: 'venezuela', link, status: 'posted', postedTo: { bluesky: { id: 'at://x/1', at: '2026-09-22T22:22:00Z' } },
    })];
    store.queues[TODAY] = [entry('again', 'Acting President Rodriguez announced the largest pardon.', { tracker: 'venezuela', link, type: 'breaking' })];
    const { agent, posted } = makeAgent();
    await run(agent);
    expect(posted).toHaveLength(0);
    expect(store.queues[TODAY][0].status).toBe('dropped');
    expect(JSON.stringify(store.queues[TODAY][0])).toMatch(/event page already posted on 2026-09-22T22:22Z/);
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
    await run(agent, NOW, 0);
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
    await run(agent, NOW, 0);
    expect(posted.map(p => p.text.split('\n')[0].replace(/^\S+ /, ''))).toEqual(['Earlier headline', 'Later headline']);
  });

  it('does not post an entry older than the 26 h catch-up window, and closes it with the reason', async () => {
    store.queues[YESTERDAY] = [entry('old', 'Stale headline\nbody', { publishAt: '2026-09-23T05:00:00Z' })];
    const { agent, posted } = makeAgent();
    await run(agent);
    expect(posted).toHaveLength(0);
    expect(store.queues[YESTERDAY][0]).toMatchObject({ status: 'dropped', droppedOn: { bluesky: expect.stringContaining('26 h catch-up window') } });
    expect(store.saves.some(s => s.date === YESTERDAY)).toBe(true);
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
  // 2026-12-14: social is English-only; 443 of 517 posts had no `langs`.
  it('tags the post langs [en] and links with utm_source=bluesky', async () => {
    store.queues[TODAY] = [entry('a', 'Headline\nbody', { link: 'https://watchboard.dev/gaza-war/?utm_source=x&utm_medium=digest' })];
    const { agent, posted } = makeAgent();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      await run(agent);
    } finally {
      fetchSpy.mockRestore();
    }
    expect(posted[0].langs).toEqual(['en']);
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
    // Since 2026-12-15 the link shown is the event page, not the tracker home.
    expect(post).toBe(`🇺🇦 ${text}\n\n🔗 watchboard.dev/ukraine-war/events/x\n${shortDisclosureLine()}`);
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
    expect(threadLastPost('Wrap-up.', 'https://watchboard.dev/x/?utm_source=bluesky', 'es')).toBe(`Wrap-up.\n\n🔗 watchboard.dev/x/\n${shortDisclosureLine({ locale: 'es' })}`);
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

// Owner decision O5 (2026-12-15): publish by rules, spaced, consistent, English.
describe('publishing by rules (2026-12-15)', () => {
  beforeEach(() => {
    store.saves = [];
    store.budgetSaves = [];
    store.history = [];
    store.queues = {};
    store.budget = { monthlyTarget: 1, currentMonth: '2026-09', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2, bluesky: { posts: 0 } };
  });
  const offline = async (fn: () => Promise<void>) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try { await fn(); } finally { fetchSpy.mockRestore(); }
  };

  // Audit finding 7: up to 8 posts went out in the same minute.
  it('posts at most one entry per 45 minutes; the rest wait for a later slot', async () => {
    store.queues[TODAY] = ['a', 'b', 'c'].map((id, i) => entry(id, `Headline ${id}\nbody`, { publishAt: `2026-09-24T0${i}:00:00Z`, status: 'auto_approved' }));
    const { agent, posted } = makeAgent();
    await offline(() => run(agent));
    expect(posted).toHaveLength(1);
    expect(store.queues[TODAY].map(e => e.status)).toEqual(['posted', 'auto_approved', 'auto_approved']);

    await offline(() => run(agent, new Date(NOW.getTime() + 30 * 60_000)));
    expect(posted).toHaveLength(1);

    await offline(() => run(agent, new Date(NOW.getTime() + 46 * 60_000)));
    expect(posted).toHaveLength(2);
    expect(store.queues[TODAY][1].status).toBe('posted');
  });

  it('counts a post recorded in history.json (another run, another file) for the spacing', async () => {
    store.history = [{ tracker: 'x', text: 't', type: 'digest', lang: 'en', platform: 'bluesky', publishedAt: '2026-09-24T07:40:00Z' }];
    store.queues[TODAY] = [entry('a', 'Headline\nbody')];
    const { agent, posted } = makeAgent();
    await offline(() => run(agent));
    expect(posted).toHaveLength(0);
    expect(store.queues[TODAY][0].status).toBe('approved');
  });

  it('the English account never posts a Spanish entry, and leaves it for the Spanish account', async () => {
    store.queues[TODAY] = [entry('es', 'Titular\ncuerpo', { lang: 'es', status: 'auto_approved' })];
    const { agent, posted } = makeAgent();
    await offline(() => run(agent));
    expect(posted).toHaveLength(0);
    expect(store.queues[TODAY][0]).toMatchObject({ status: 'auto_approved' });
    expect(store.queues[TODAY][0].droppedOn).toBeUndefined();
  });

  // Audit finding 10: "passed 13,000 confirmed cases" on Dec 12, "12,956 confirmed" on Dec 13.
  it('drops a post whose figure is lower than one the tracker posted this week, unexplained', async () => {
    store.history = [{ tracker: 'gaza-war', text: 'The outbreak has passed 13,000 confirmed cases, health authorities told AP.', type: 'breaking', lang: 'en', platform: 'bluesky', publishedAt: '2026-09-22T08:00:00Z' }];
    store.queues[TODAY] = [entry('low', 'ECDC counts 12,956 confirmed cases and 6,445 deaths.')];
    const { agent, posted } = makeAgent();
    await offline(() => run(agent));
    expect(posted).toHaveLength(0);
    expect(store.queues[TODAY][0].status).toBe('dropped');
    expect(store.queues[TODAY][0].dropReason).toMatch(/12,956 confirmed cases.*lower than.*13,000 confirmed cases.*2026-09-22/);
  });

  it('settles what was waiting for a human: rules PUBLISH goes out, anything else is dropped with the reason', async () => {
    store.queues[TODAY] = [
      entry('ok', "Ukraine's General Staff says 42.74% of capacity is disabled. The IEA says losses were above 20% at peak.", {
        type: 'contested', status: 'pending_review', judge: { method: 'rules', verdict: 'PUBLISH', score: 1, comment: 'ok', factChecks: ['42.74', '20'].map(claim => ({ claim, status: 'verified', source: 'data' })) },
      }),
      entry('no', 'A figure 77,777.', { status: 'pending_review', publishAt: '2026-09-24T01:00:00Z', judge: { method: 'rules', verdict: 'REVIEW', score: 0, comment: 'figure not in the tracker data: 77,777', factChecks: [] } }),
    ];
    const { agent, posted } = makeAgent();
    await offline(() => run(agent));
    expect(posted).toHaveLength(1);
    expect(store.queues[TODAY][0]).toMatchObject({ status: 'posted', approval: 'rules' });
    expect(store.queues[TODAY][1]).toMatchObject({ status: 'dropped', dropReason: 'judge: figure not in the tracker data: 77,777' });
  });

  // Audit finding 12: links went to the tracker home.
  it('shows the event page and links it, with the UTM URL, through a facet', async () => {
    store.queues[TODAY] = [entry('ev', 'Headline\nbody', { link: 'https://watchboard.dev/gaza-war/events/2026-09-24-ceasefire-talks' })];
    const { agent, posted } = makeAgent();
    await offline(() => run(agent));
    const text: string = posted[0].text;
    expect(text).toContain('🔗 watchboard.dev/gaza-war/events/2026-09-24-cease…');
    const linkFacets = posted[0].facets.filter((f: any) => f.features[0].$type === 'app.bsky.richtext.facet#link');
    const facet = linkFacets.find((f: any) => f.features[0].uri.includes('/events/'));
    const uri = new URL(facet.features[0].uri);
    expect(uri.pathname).toBe('/gaza-war/events/2026-09-24-ceasefire-talks');
    expect(uri.searchParams.get('utm_source')).toBe('bluesky');
    const bytes = new TextEncoder().encode(text);
    expect(new TextDecoder().decode(bytes.slice(facet.index.byteStart, facet.index.byteEnd))).toBe('watchboard.dev/gaza-war/events/2026-09-24-cease…');
  });
});

describe('fitting without cutting words (audit finding 2)', () => {
  it('drops whole sentences from the end, never cuts one', () => {
    const text = 'First sentence is here. Second sentence follows it. Third one is long enough to overflow.';
    expect(fitWhole(text, 55)).toBe('First sentence is here. Second sentence follows it.');
    expect(fitWhole(text, 30)).toBe('First sentence is here.');
    expect(fitWhole(text, 200)).toBe(text);
  });

  it('does not treat "5.1" or "U.S." as a sentence end', () => {
    const text = 'A 5.1 quake hit the U.S. coast on Dec 14. Damage is being assessed.';
    expect(fitWhole(text, 50)).toBe('A 5.1 quake hit the U.S. coast on Dec 14.');
  });

  it('cuts at a word, with "…", only when the first sentence alone does not fit', () => {
    const out = fitWhole('Alpha beta gamma delta epsilon.', 20);
    expect(out).toBe('Alpha beta gamma…');
  });

  it('formatBlueskyPost keeps a long post whole-sentenced, adds one leading emoji, and shortens long links', () => {
    const text = 'Officials counted 4,386 dead since Mar 2. ' + 'Another sentence with more detail follows here. '.repeat(8);
    const post = formatBlueskyPost(text.split('\n')[0], text, 'https://watchboard.dev/lebanon-war-2026/events/2026-12-14-a-very-long-event-id-that-goes-on', '🇱🇧');
    const body = post.split('\n\n🔗')[0];
    expect(body.endsWith('.')).toBe(true);
    expect([...new Intl.Segmenter().segment(post)].length).toBeLessThanOrEqual(300);
    expect(formatBlueskyPost('🔥 Fire spreads.', '🔥 Fire spreads.', 'https://watchboard.dev/x/', '🇱🇧').startsWith('🔥 Fire')).toBe(true);
    expect(linkDisplay('https://watchboard.dev/gaza-war/?utm_source=bluesky')).toBe('watchboard.dev/gaza-war/');
  });

  it('withLinkFacet replaces a detected facet that overlaps the shown link', () => {
    const text = 'Body\n\n🔗 watchboard.dev/x/events/abc…\nlabel';
    const detected = [{ index: { byteStart: 12, byteEnd: 30 }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://watchboard.dev/x/events/abc' }] }];
    const out = withLinkFacet(text, detected, 'watchboard.dev/x/events/abc…', 'https://watchboard.dev/x/events/abcdef?utm_source=bluesky');
    expect(out).toHaveLength(1);
    expect(out[0].features[0].uri).toContain('abcdef?utm_source=bluesky');
  });
});

// 2026-12-15: the separate Spanish account (--account es).
describe('the Spanish Bluesky account', () => {
  beforeEach(() => {
    store.saves = [];
    store.budgetSaves = [];
    store.history = [];
    store.queues = {};
    store.budget = { monthlyTarget: 1, currentMonth: '2026-09', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2, bluesky: { posts: 0 } };
  });
  const offline = async (fn: () => Promise<void>) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try { await fn(); } finally { fetchSpy.mockRestore(); }
  };
  const esEnv = { BLUESKY_HANDLE: 'watchboard.bsky.social', BLUESKY_HANDLE_ES: 'watchboard-es.bsky.social', BLUESKY_PASSWORD_ES: 'pw' };
  const runEs = (agent: any, now = NOW, env: Record<string, string | undefined> = esEnv) =>
    postFromQueue(false, { account: 'es', env, getAgent: async () => agent, sleep: async () => {}, now: () => now });

  it('is a clean no-op with a warning without its secrets: nothing read, settled or written', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    store.queues[TODAY] = [entry('es', 'Titular\ncuerpo', { lang: 'es', status: 'auto_approved' })];
    const getAgent = vi.fn();
    await postFromQueue(false, { account: 'es', env: { BLUESKY_HANDLE: 'x' }, getAgent, now: () => NOW });
    expect(getAgent).not.toHaveBeenCalled();
    expect(store.saves).toEqual([]);
    expect(log.mock.calls.flat().join(' ')).toMatch(/::warning::BLUESKY_HANDLE_ES\/BLUESKY_PASSWORD_ES not set/);
    log.mockRestore();
  });

  it('refuses a Spanish handle equal to the English one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    store.queues[TODAY] = [entry('es', 'Titular\ncuerpo', { lang: 'es', status: 'auto_approved' })];
    const getAgent = vi.fn();
    await postFromQueue(false, { account: 'es', env: { ...esEnv, BLUESKY_HANDLE_ES: 'watchboard.bsky.social' }, getAgent, now: () => NOW });
    expect(getAgent).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('posts only Spanish entries, tagged es, with its own UTM and history platform; English entries are left alone', async () => {
    store.queues[TODAY] = [
      entry('en', 'Headline\nbody', { status: 'auto_approved', publishAt: '2026-09-24T00:00:00Z' }),
      entry('es', 'Titular en español\ncuerpo', { lang: 'es', status: 'auto_approved', publishAt: '2026-09-24T01:00:00Z', link: 'https://watchboard.dev/es/gaza-war/' }),
    ];
    const { agent, posted } = makeAgent();
    await offline(() => runEs(agent));
    expect(posted).toHaveLength(1);
    expect(posted[0].langs).toEqual(['es']);
    expect(posted[0].text).toContain('Titular en español');
    expect(posted[0].text).toContain(shortDisclosureLine({ locale: 'es' }));
    expect(posted[0].text).toContain('🔗 watchboard.dev/es/gaza-war/');
    const uri = posted[0].facets.find((f: any) => f.features[0].$type === 'app.bsky.richtext.facet#link').features[0].uri;
    expect(new URL(uri).searchParams.get('utm_source')).toBe('bluesky_es');
    expect(store.queues[TODAY][1].postedTo.bluesky_es).toBeDefined();
    expect(store.queues[TODAY][0]).toMatchObject({ status: 'auto_approved' });
    expect(store.history.at(-1)).toMatchObject({ platform: 'bluesky_es', lang: 'es' });
    // The English budget counter is not the Spanish account's.
    expect(store.budget.bluesky.posts).toBe(0);
  });

  it('spacing is per account: an English post a minute ago does not hold the Spanish one back', async () => {
    store.history = [{ tracker: 'x', text: 't', type: 'digest', lang: 'en', platform: 'bluesky', publishedAt: '2026-09-24T08:04:00Z' }];
    store.queues[TODAY] = [
      entry('a', 'Uno\ncuerpo', { lang: 'es', status: 'auto_approved' }),
      entry('b', 'Dos\ncuerpo', { lang: 'es', status: 'auto_approved', publishAt: '2026-09-24T01:00:00Z' }),
    ];
    const { agent, posted } = makeAgent();
    await offline(() => runEs(agent));
    expect(posted).toHaveLength(1);
    await offline(() => runEs(agent, new Date(NOW.getTime() + 20 * 60_000)));
    expect(posted).toHaveLength(1);
  });
});
