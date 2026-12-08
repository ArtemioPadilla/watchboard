import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Candidate } from '../scripts/hourly-types.js';

const mkCandidate = (url: string, matchedTracker: string | null, timestamp: string): Candidate => ({
  title: url, url, source: 's', timestamp, matchedTracker, feedOrigin: 'rss',
});

/** Every RSS fetch returns `items`; GDELT fails, as it did in 77 of 77 runs. */
function stubFetch(items: Array<{ title: string; link: string; pubDate: string }>) {
  const xml =
    '<?xml version="1.0"?><rss><channel>' +
    items.map((i) => `<item><title>${i.title}</title><link>${i.link}</link><pubDate>${i.pubDate}</pubDate></item>`).join('') +
    '</channel></rss>';
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('gdeltproject.org')) throw new TypeError('fetch failed');
    return { ok: true, url, status: 200, text: async () => xml, json: async () => ({}) } as unknown as Response;
  }) as typeof fetch;
  return { fn, calls };
}


describe('hourly-scan', () => {
  describe('extractKeywords', () => {
    it('extracts 4+ char words, lowercased, without stopwords', async () => {
      const { extractKeywords } = await import('../scripts/hourly-scan.js');
      const kw = extractKeywords('Iran-US/Israel conflict 2024 military strikes');
      expect(kw).toContain('iran');
      expect(kw).toContain('israel');
      expect(kw).toContain('conflict');
      expect(kw).toContain('military');
      expect(kw).toContain('strikes');
      expect(kw).not.toContain('2024');
    });
  });

  describe('matchTrackerByKeywords', () => {
    it('returns tracker slug when >= 2 keyword hits', async () => {
      const { matchTrackerByKeywords } = await import('../scripts/hourly-scan.js');
      const trackerKeywords = new Map([
        ['iran-conflict', new Set(['iran', 'israel', 'conflict', 'military', 'strikes'])],
        ['gaza-war', new Set(['gaza', 'hamas', 'israel', 'ceasefire'])],
      ]);
      const result = matchTrackerByKeywords('Iran military operation near Israel border', trackerKeywords);
      expect(result).toBe('iran-conflict');
    });

    it('returns null when no tracker matches >= 2 keywords', async () => {
      const { matchTrackerByKeywords } = await import('../scripts/hourly-scan.js');
      const trackerKeywords = new Map([
        ['iran-conflict', new Set(['iran', 'israel', 'conflict'])],
      ]);
      const result = matchTrackerByKeywords('SpaceX launches Starship rocket', trackerKeywords);
      expect(result).toBeNull();
    });
  });

  describe('dedup', () => {
    it('removes candidates with URLs already in state', async () => {
      const { dedup } = await import('../scripts/hourly-scan.js');
      const candidates = [
        { title: 'A', url: 'https://a.com', source: 'A', timestamp: '', matchedTracker: 'x', feedOrigin: 'rss' as const },
        { title: 'B', url: 'https://b.com', source: 'B', timestamp: '', matchedTracker: 'x', feedOrigin: 'rss' as const },
      ];
      const seenUrls = new Set(['https://a.com']);
      const result = dedup(candidates, seenUrls);
      expect(result).toHaveLength(1);
      expect(result[0].title).toBe('B');
    });
  });

  describe('promotePendingCandidates', () => {
    const mkCand = (url: string, title = 'T') => ({
      title, url, source: 's', timestamp: '', matchedTracker: 'x', feedOrigin: 'rss' as const,
    });

    it('promotes pending entries into candidates even if they would be in state.seen', async () => {
      const { promotePendingCandidates } = await import('../scripts/hourly-scan.js');
      const candidates = [mkCand('https://a.com')];
      const pending = { entries: [{ candidate: mkCand('https://b.com') }] };
      // Note: the live code does NOT pass state.seen — that's the bug we fixed.
      // The helper must promote 'b' even though in production it would be in state.seen.
      const promoted = promotePendingCandidates(pending, candidates);
      expect(promoted).toBe(1);
      expect(candidates.map(c => c.url)).toEqual(['https://a.com', 'https://b.com']);
    });

    it('skips pending duplicates already in the in-flight batch', async () => {
      const { promotePendingCandidates } = await import('../scripts/hourly-scan.js');
      const candidates = [mkCand('https://a.com')];
      const pending = { entries: [{ candidate: mkCand('https://a.com') }] };
      const promoted = promotePendingCandidates(pending, candidates);
      expect(promoted).toBe(0);
      expect(candidates).toHaveLength(1);
    });

    it('dedups within the pending list itself', async () => {
      const { promotePendingCandidates } = await import('../scripts/hourly-scan.js');
      const candidates: Array<ReturnType<typeof mkCand>> = [];
      const pending = {
        entries: [
          { candidate: mkCand('https://x.com') },
          { candidate: mkCand('https://x.com', 'duplicate') },
          { candidate: mkCand('https://y.com') },
        ],
      };
      const promoted = promotePendingCandidates(pending, candidates);
      expect(promoted).toBe(2);
      expect(candidates.map(c => c.url)).toEqual(['https://x.com', 'https://y.com']);
    });

    it('ignores entries with missing url or candidate', async () => {
      const { promotePendingCandidates } = await import('../scripts/hourly-scan.js');
      const candidates: Array<ReturnType<typeof mkCand>> = [];
      const pending = {
        entries: [
          { candidate: undefined },
          {} as { candidate?: ReturnType<typeof mkCand> },
          { candidate: { ...mkCand(''), url: '' } },
          { candidate: mkCand('https://ok.com') },
        ],
      };
      const promoted = promotePendingCandidates(pending, candidates);
      expect(promoted).toBe(1);
      expect(candidates.map(c => c.url)).toEqual(['https://ok.com']);
    });
  });

  describe('parseRssFeed', () => {
    it('extracts items from RSS XML', async () => {
      const { parseRssFeed } = await import('../scripts/hourly-scan.js');
      const xml = `<?xml version="1.0"?>
        <rss version="2.0">
          <channel>
            <item>
              <title>Test Article</title>
              <link>https://example.com/article</link>
              <pubDate>Thu, 03 Apr 2026 15:00:00 GMT</pubDate>
              <source>Reuters</source>
            </item>
          </channel>
        </rss>`;
      const items = parseRssFeed(xml);
      expect(items).toHaveLength(1);
      expect(items[0].title).toBe('Test Article');
      expect(items[0].url).toBe('https://example.com/article');
    });

    it('handles Atom feeds', async () => {
      const { parseRssFeed } = await import('../scripts/hourly-scan.js');
      const xml = `<?xml version="1.0"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <title>Atom Article</title>
            <link href="https://example.com/atom"/>
            <updated>2026-04-03T15:00:00Z</updated>
          </entry>
        </feed>`;
      const items = parseRssFeed(xml);
      expect(items).toHaveLength(1);
      expect(items[0].title).toBe('Atom Article');
    });
  });

  describe('GDELT circuit breaker', () => {
    // Regression: the per-tracker GDELT sweep was a serial loop over every
    // tracker. When the endpoint stalls, each call burns its ~10s connect
    // timeout, so ~96 trackers cost ~18 min and starved the rest of the
    // hourly-scan job until it hit the 20-minute workflow timeout.
    it('stops querying after consecutive failures instead of calling once per tracker', async () => {
      const realFetch = globalThis.fetch;
      let gdeltCalls = 0;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('gdeltproject.org')) {
          gdeltCalls++;
          throw new TypeError('fetch failed'); // simulates UND_ERR_CONNECT_TIMEOUT
        }
        // Everything else (RSS) resolves as an empty feed.
        return {
          ok: true,
          url,
          status: 200,
          text: async () => '<?xml version="1.0"?><rss><channel></channel></rss>',
          json: async () => ({}),
        } as unknown as Response;
      }) as typeof fetch;

      try {
        const { scan } = await import('../scripts/hourly-scan.js');
        await scan();

        // Breaker trips at 8 consecutive failures, checked per batch of 6,
        // so the sweep must abort within a couple of batches — nowhere near
        // the ~96 active trackers it would otherwise hit.
        expect(gdeltCalls).toBeGreaterThan(0);
        expect(gdeltCalls).toBeLessThanOrEqual(20);
      } finally {
        globalThis.fetch = realFetch;
      }
    }, 30_000);
  });

  describe('scanWindowStart (P-04)', () => {
    const now = new Date('2026-12-08T12:00:00Z');

    it('starts 30 min before the previous heavy run', async () => {
      const { scanWindowStart } = await import('../scripts/hourly-scan.js');
      expect(scanWindowStart('2026-12-08T03:00:00Z', now).toISOString()).toBe('2026-12-08T02:30:00.000Z');
    });

    it('never looks back more than 24 h', async () => {
      const { scanWindowStart } = await import('../scripts/hourly-scan.js');
      expect(scanWindowStart('2026-12-05T00:00:00Z', now).toISOString()).toBe('2026-12-07T12:00:00.000Z');
    });

    it('uses 24 h when there is no previous heavy run or it is unreadable', async () => {
      const { scanWindowStart } = await import('../scripts/hourly-scan.js');
      expect(scanWindowStart(undefined, now).toISOString()).toBe('2026-12-07T12:00:00.000Z');
      expect(scanWindowStart('', now).toISOString()).toBe('2026-12-07T12:00:00.000Z');
      expect(scanWindowStart('garbage', now).toISOString()).toBe('2026-12-07T12:00:00.000Z');
    });

    it('treats a future timestamp as now', async () => {
      const { scanWindowStart } = await import('../scripts/hourly-scan.js');
      expect(scanWindowStart('2026-12-09T00:00:00Z', now).toISOString()).toBe('2026-12-08T11:30:00.000Z');
    });
  });

  describe('selectForTriage (P-04)', () => {
    it('caps at MAX_TRIAGE_CANDIDATES, which is no longer 30', async () => {
      const { selectForTriage, MAX_TRIAGE_CANDIDATES } = await import('../scripts/hourly-scan.js');
      expect(MAX_TRIAGE_CANDIDATES).toBeGreaterThanOrEqual(80);
      const many = Array.from({ length: 200 }, (_, i) => mkCandidate(`https://x/${i}`, 't', `2026-12-08T00:${String(i % 60).padStart(2, '0')}:00Z`));
      expect(selectForTriage([], many)).toHaveLength(MAX_TRIAGE_CANDIDATES);
    });

    it('takes trackers round-robin so one busy tracker cannot fill the batch', async () => {
      const { selectForTriage } = await import('../scripts/hourly-scan.js');
      const busy = Array.from({ length: 10 }, (_, i) => mkCandidate(`https://busy/${i}`, 'busy', `2026-12-08T10:0${i}:00Z`));
      const quiet = [mkCandidate('https://quiet/1', 'quiet', '2026-12-08T01:00:00Z')];
      const picked = selectForTriage([], [...busy, ...quiet], 3);
      expect(picked.map((c) => c.matchedTracker).sort()).toEqual(['busy', 'busy', 'quiet']);
      // Newest first within a tracker.
      expect(picked.find((c) => c.matchedTracker === 'busy')!.url).toBe('https://busy/9');
    });

    it('puts pending first and unmatched last', async () => {
      const { selectForTriage } = await import('../scripts/hourly-scan.js');
      const pending = [mkCandidate('https://p/1', 'a', '2026-12-01T00:00:00Z')];
      const rest = [
        mkCandidate('https://u/1', null, '2026-12-08T11:00:00Z'),
        mkCandidate('https://m/1', 'b', '2026-12-08T01:00:00Z'),
      ];
      expect(selectForTriage(pending, rest, 10).map((c) => c.url)).toEqual(['https://p/1', 'https://m/1', 'https://u/1']);
      expect(selectForTriage(pending, rest, 2).map((c) => c.url)).toEqual(['https://p/1', 'https://m/1']);
    });
  });

  describe('markTriaged (P-01)', () => {
    it('keeps every field it does not own and adds only the triaged URLs to seen', async () => {
      const { markTriaged } = await import('../scripts/hourly-scan.js');
      const now = new Date('2026-12-08T12:00:00Z');
      const prev = {
        lastScan: '2026-12-08T11:45:00Z',
        seen: [{ url: 'https://old', tracker: 't', eventId: '', ts: '2026-12-08T00:00:00Z' }],
        alerted: [{ tracker: 't', topicKey: 'k', ts: '2026-12-08T09:00:00Z' }],
        telegramFailed: [],
        gdacsSeeded: true,
        someFutureField: 42,
      };
      const next = markTriaged(prev, [mkCandidate('https://new', 't', ''), mkCandidate('https://old', 't', '')], now);
      expect(next.alerted).toEqual(prev.alerted);
      expect(next.gdacsSeeded).toBe(true);
      expect(next.telegramFailed).toEqual([]);
      expect((next as typeof prev).someFutureField).toBe(42);
      expect(next.lastHeavyScan).toBe(now.toISOString());
      expect(next.seen.map((s) => s.url)).toEqual(['https://old', 'https://new']);
    });
  });

  describe('runHeavyScan', () => {
    function setup(state: object) {
      const dir = mkdtempSync(join(tmpdir(), 'hourly-scan-'));
      const statePath = join(dir, 'state.json');
      writeFileSync(statePath, JSON.stringify(state));
      return {
        statePath,
        pendingPath: join(dir, 'pending.json'),
        candidatesPath: join(dir, 'candidates.json'),
        pollRealtime: async () => [] as Candidate[],
      };
    }

    // Regression (P-01): the heavy scan rebuilt state as { lastScan, seen },
    // so every heavy run erased the light scan's alert history and GDACS seed.
    it('saves state.json with alerted, telegramFailed and gdacsSeeded intact', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = stubFetch([]).fn;
      try {
        const now = new Date();
        const recent = new Date(now.getTime() - 3600_000).toISOString();
        const alerted = [{ tracker: 'iran-conflict', topicKey: 'strike tehran', ts: recent }];
        const telegramFailed = [{ text: 'x', ts: recent }];
        const paths = setup({ lastScan: recent, seen: [], alerted, telegramFailed, gdacsSeeded: true });

        const { runHeavyScan } = await import('../scripts/hourly-scan.js');
        await runHeavyScan({ ...paths, now });

        const saved = JSON.parse(readFileSync(paths.statePath, 'utf8'));
        expect(saved.alerted).toEqual(alerted);
        expect(saved.telegramFailed).toEqual(telegramFailed);
        expect(saved.gdacsSeeded).toBe(true);
        expect(saved.lastHeavyScan).toBe(now.toISOString());
      } finally {
        globalThis.fetch = realFetch;
      }
    }, 60_000);

    // P-04: the window runs from the previous heavy run, not a fixed 2 h, and
    // only the candidates handed to triage are marked seen.
    it('keeps items since the previous heavy run and marks only the triaged batch seen', async () => {
      const realFetch = globalThis.fetch;
      const now = new Date();
      const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
      const items = Array.from({ length: 100 }, (_, i) => ({
        title: `Item ${i}`,
        link: `https://example.test/p01-${i}`,
        pubDate: hoursAgo(1 + (i % 7)).toUTCString(), // 1 h to 7 h old
      }));
      items.push({ title: 'Too old', link: 'https://example.test/old', pubDate: hoursAgo(10).toUTCString() });
      const stub = stubFetch(items);
      globalThis.fetch = stub.fn;
      try {
        const paths = setup({ lastScan: hoursAgo(0.2).toISOString(), lastHeavyScan: hoursAgo(9).toISOString(), seen: [] });
        const { runHeavyScan, MAX_TRIAGE_CANDIDATES } = await import('../scripts/hourly-scan.js');
        const { triage, windowStart } = await runHeavyScan({ ...paths, now });

        expect(windowStart.toISOString()).toBe(hoursAgo(9.5).toISOString());
        const urls = new Set(triage.map((c) => c.url));
        // 3-7 h old items were outside the old 2 h window; now they are in.
        expect(triage.some((c) => Date.parse(c.timestamp) < hoursAgo(2).getTime())).toBe(true);
        expect(urls.has('https://example.test/old')).toBe(false);
        expect(triage).toHaveLength(MAX_TRIAGE_CANDIDATES);

        const saved = JSON.parse(readFileSync(paths.statePath, 'utf8'));
        expect(saved.seen).toHaveLength(MAX_TRIAGE_CANDIDATES);
        expect(saved.seen.every((s: { url: string }) => urls.has(s.url))).toBe(true);
        expect(JSON.parse(readFileSync(paths.candidatesPath, 'utf8'))).toHaveLength(MAX_TRIAGE_CANDIDATES);
        expect(existsSync(paths.pendingPath)).toBe(false);

        // GDELT is asked for the same window, not a fixed 120 minutes.
        const gdelt = stub.calls.find((u) => u.includes('gdeltproject.org'));
        expect(gdelt && new URL(gdelt).searchParams.get('timespan')).toBe('570min');
      } finally {
        globalThis.fetch = realFetch;
      }
    }, 60_000);
  });
});
