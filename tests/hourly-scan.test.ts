import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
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

  describe('selectPending (P-03)', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const entry = (url: string, recordedAt = '2026-12-08T11:00:00Z') => ({
      candidate: mkCandidate(url, 't', recordedAt), score: 0.5, recordedAt,
    });

    it('keeps entries the light scan saw: it ignores the light seen and checks only what the heavy scan triaged', async () => {
      const { selectPending } = await import('../scripts/hourly-scan.js');
      const out = selectPending([entry('https://a'), entry('https://b')], new Set(['https://b']), now);
      expect(out.candidates.map((c) => c.url)).toEqual(['https://a']);
      expect(out.alreadyTriaged).toBe(1);
    });

    it('dedups within the queue and drops malformed or expired entries', async () => {
      const { selectPending } = await import('../scripts/hourly-scan.js');
      const out = selectPending(
        [
          entry('https://x'),
          entry('https://x'),
          entry('https://old', '2026-12-06T11:00:00Z'), // 49 h
          { candidate: undefined, score: 0, recordedAt: '2026-12-08T11:00:00Z' } as never,
          entry('https://y'),
        ],
        new Set(),
        now,
      );
      expect(out.candidates.map((c) => c.url)).toEqual(['https://x', 'https://y']);
      expect(out.expired).toBe(2);
    });

    it('orders the batch by score, then by the longest wait', async () => {
      const { selectPending } = await import('../scripts/hourly-scan.js');
      const e = (url: string, score: number, recordedAt: string) => ({ candidate: mkCandidate(url, 't', recordedAt), score, recordedAt });
      const out = selectPending(
        [
          e('https://low-old', 0.3, '2026-12-08T02:00:00Z'),
          e('https://strong-new', 0.95, '2026-12-08T11:30:00Z'),
          e('https://mid', 0.6, '2026-12-08T10:00:00Z'),
          e('https://strong-old', 0.95, '2026-12-08T09:00:00Z'),
        ],
        new Set(),
        now,
      );
      expect(out.candidates.map((c) => c.url)).toEqual(['https://strong-old', 'https://strong-new', 'https://mid', 'https://low-old']);
    });

    it('keeps a strong candidate past PENDING_MAX_AGE_HOURS until a decision is recorded, and flags it overdue', async () => {
      const { selectPending } = await import('../scripts/hourly-scan.js');
      const e = (url: string, score: number, recordedAt: string) => ({ candidate: mkCandidate(url, 't', recordedAt), score, recordedAt });
      const queue = [e('https://strong-3d', 0.9, '2026-12-05T12:00:00Z'), e('https://weak-3d', 0.5, '2026-12-05T12:00:00Z')];
      const out = selectPending(queue, new Set(), now);
      expect(out.candidates.map((c) => c.url)).toEqual(['https://strong-3d']);
      expect(out.expired).toBe(1);
      expect(out.overdue.map((x) => x.candidate.url)).toEqual(['https://strong-3d']);
      // Decided (a trailing slash or fragment does not hide the match).
      expect(selectPending(queue, new Set(['https://strong-3d']), now).candidates).toEqual([]);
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

  describe('parseRssFeed: RDF and bad dates (2026-12-20)', () => {
    it('reads RSS 1.0 (RDF) items, which used to fail as "not an RSS or Atom document"', async () => {
      const { parseRssFeed } = await import('../scripts/hourly-scan.js');
      const xml = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel><title>Nature</title></channel>
        <item><title>Paper</title><link>https://www.nature.com/articles/x</link><dc:date>2026-12-19T00:00:00Z</dc:date></item>
      </rdf:RDF>`;
      const items = parseRssFeed(xml);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ title: 'Paper', url: 'https://www.nature.com/articles/x', publishedAt: '2026-12-19T00:00:00.000Z' });
    });

    it('an unparseable or missing date no longer fails the whole feed; publishedAt says so', async () => {
      const { parseRssFeed } = await import('../scripts/hourly-scan.js');
      const items = parseRssFeed(`<rss><channel>
        <item><title>A</title><link>https://e.test/a</link><pubDate>not a date</pubDate></item>
        <item><title>B</title><link>https://e.test/b</link></item>
      </channel></rss>`);
      expect(items.map((i) => i.publishedAt)).toEqual([null, null]);
      expect(items.every((i) => !Number.isNaN(Date.parse(i.timestamp)))).toBe(true);
    });
  });

  describe('GDELT through the GKG files', () => {
    // The DOC API delivered 0 items in every December 2026 run; the scan now
    // reads the 15-minute GKG exports. A dead stream is one failed line, not
    // a per-tracker storm of calls.
    it('asks lastupdate.txt once per stream and never calls the DOC API', async () => {
      const realFetch = globalThis.fetch;
      const calls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('gdeltproject.org')) throw new TypeError('fetch failed');
        return { ok: true, url, status: 200, text: async () => '<?xml version="1.0"?><rss><channel></channel></rss>' } as unknown as Response;
      }) as typeof fetch;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const { scan } = await import('../scripts/hourly-scan.js');
        const { sources } = await scan();
        const gdelt = calls.filter((u) => u.includes('gdeltproject.org'));
        expect(gdelt.filter((u) => u.includes('api.gdeltproject.org'))).toEqual([]);
        expect(gdelt.sort()).toEqual([
          'https://data.gdeltproject.org/gdeltv2/lastupdate-translation.txt',
          'https://data.gdeltproject.org/gdeltv2/lastupdate.txt',
        ]);
        expect(sources.gdelt.attempted).toBe(2);
        expect(sources.gdelt.failed).toHaveLength(2);
      } finally {
        warn.mockRestore();
        log.mockRestore();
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

  describe('scoreOwnCandidates (2026-12-20: ~1,000 polled items a window, triage cap 120)', () => {
    it('drops items under the threshold, lets the router correct the tracker, keeps GDELT picks and sorts by relevance', async () => {
      const { scoreOwnCandidates } = await import('../scripts/hourly-scan.js');
      const scores: Record<string, { tracker: string | null; score: number }> = {
        'https://a.test/low': { tracker: null, score: 0.1 },
        'https://a.test/mid': { tracker: 'sudan-conflict', score: 0.5 },
        'https://a.test/high': { tracker: 'iran-conflict', score: 0.9 },
        'https://a.test/nofix': { tracker: null, score: 0.45 },
      };
      const mk = (url: string, matchedTracker: string | null, feedOrigin: Candidate['feedOrigin'] = 'rss'): Candidate =>
        ({ title: url, url, source: 's', timestamp: '2026-12-20T00:00:00Z', matchedTracker, feedOrigin });
      const { kept, dropped } = scoreOwnCandidates(
        [mk('https://a.test/low', 'x'), mk('https://a.test/mid', 'mexico'), mk('https://a.test/high', null), mk('https://a.test/nofix', 'brazil'), mk('https://g.test/row', 'syria', 'gdelt')],
        (c) => scores[c.url],
      );
      expect(dropped).toBe(1);
      expect(kept.map((c) => [c.url, c.matchedTracker, c.relevance])).toEqual([
        ['https://a.test/high', 'iran-conflict', 0.9],
        ['https://a.test/mid', 'sudan-conflict', 0.5],
        ['https://g.test/row', 'syria', 0.5],
        ['https://a.test/nofix', 'brazil', 0.45],
      ]);
    });

    it('writes the triage file one candidate per line, so the Read tool sees all of it', async () => {
      const { candidatesFileText, MAX_TRIAGE_CANDIDATES } = await import('../scripts/hourly-scan.js');
      const many = Array.from({ length: MAX_TRIAGE_CANDIDATES }, (_, i): Candidate => ({
        title: `t${i}`, url: `https://a/${i}`, source: 's', timestamp: '2026-12-20T00:00:00Z', matchedTracker: 'x', feedOrigin: 'rss',
        summary: 'x'.repeat(400), alsoTrackers: ['y', 'z'],
      }));
      const text = candidatesFileText(many);
      expect(text.split('\n').length).toBeLessThan(MAX_TRIAGE_CANDIDATES + 5);
      expect(JSON.parse(text)).toEqual(many);
      expect(JSON.parse(candidatesFileText([]))).toEqual([]);
    });

    it('triages the most relevant items of a tracker first', async () => {
      const { selectForTriage } = await import('../scripts/hourly-scan.js');
      const c = (url: string, relevance: number, timestamp: string): Candidate =>
        ({ title: url, url, source: 's', timestamp, matchedTracker: 't', feedOrigin: 'rss', relevance });
      const out = selectForTriage([], [c('https://a/new-weak', 0.3, '2026-12-20T05:00:00Z'), c('https://a/old-strong', 0.9, '2026-12-20T01:00:00Z')], 1);
      expect(out.map((x) => x.url)).toEqual(['https://a/old-strong']);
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

  describe('markTriaged', () => {
    it('keeps fields it does not know and adds only the triaged URLs to seen', async () => {
      const { markTriaged } = await import('../scripts/hourly-scan.js');
      const now = new Date('2026-12-08T12:00:00Z');
      const prev = {
        lastHeavyScan: '2026-12-08T03:00:00Z',
        seen: [{ url: 'https://old', tracker: 't', eventId: '', ts: '2026-12-08T00:00:00Z' }],
        someFutureField: 42,
      };
      const next = markTriaged(prev, [mkCandidate('https://new', 't', ''), mkCandidate('https://old', 't', '')], now);
      expect((next as typeof prev).someFutureField).toBe(42);
      expect(next.lastHeavyScan).toBe(now.toISOString());
      expect(next.seen.map((s) => s.url)).toEqual(['https://old', 'https://new']);
    });
  });

  describe('runHeavyScan', () => {
    /** `heavy` is heavy-state.json (omitted = not written yet); `light` is the light scan's state.json. */
    function setup(heavy: object | null, light: object = { lastScan: '', seen: [] }, pending?: object) {
      const dir = mkdtempSync(join(tmpdir(), 'hourly-scan-'));
      const heavyStatePath = join(dir, 'heavy-state.json');
      const legacyStatePath = join(dir, 'state.json');
      const pendingPath = join(dir, 'pending-candidates.json');
      const decisionsPath = join(dir, 'heavy-triage.json');
      if (heavy) writeFileSync(heavyStatePath, JSON.stringify(heavy));
      writeFileSync(legacyStatePath, JSON.stringify(light));
      if (pending) writeFileSync(pendingPath, JSON.stringify(pending));
      return {
        heavyStatePath,
        legacyStatePath,
        pendingPath,
        decisionsPath,
        candidatesPath: join(dir, 'candidates.json'),
        pollRealtime: async () => [] as Candidate[],
      };
    }

    /** What record-heavy-triage.ts writes after a triage: one heavy decision per candidate. */
    function recordDecisions(decisionsPath: string, triaged: Candidate[], at: Date) {
      const prev = existsSync(decisionsPath) ? JSON.parse(readFileSync(decisionsPath, 'utf8')).entries : [];
      const entries = triaged.map((candidate) => ({
        timestamp: at.toISOString(), candidate, decision: 'discard', reason: 'test', confidence: 0, model: null, scanType: 'heavy',
      }));
      writeFileSync(decisionsPath, JSON.stringify({ entries: [...prev, ...entries] }));
    }

    // P-01 + P-03: the heavy scan rebuilt the shared state.json, erasing the
    // light scan's alert history. It now never writes state.json at all.
    it("never writes the light scan's state.json", async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = stubFetch([]).fn;
      try {
        const now = new Date();
        const recent = new Date(now.getTime() - 3600_000).toISOString();
        const light = {
          lastScan: recent, seen: [], gdacsSeeded: true,
          alerted: [{ tracker: 'iran-conflict', topicKey: 'strike tehran', ts: recent }],
          telegramFailed: [{ text: 'x', ts: recent }],
        };
        const paths = setup(null, light);
        const before = readFileSync(paths.legacyStatePath, 'utf8');

        const { runHeavyScan } = await import('../scripts/hourly-scan.js');
        await runHeavyScan({ ...paths, now });

        expect(readFileSync(paths.legacyStatePath, 'utf8')).toBe(before);
        const saved = JSON.parse(readFileSync(paths.heavyStatePath, 'utf8'));
        expect(saved.lastHeavyScan).toBe(now.toISOString());
        expect(Object.keys(saved).sort()).toEqual(['lastHeavyScan', 'seen']);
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
      const items = Array.from({ length: 150 }, (_, i) => ({
        // A headline the router sends to a tracker: the heavy scan keeps only
        // its own items scored >= MODERATE_THRESHOLD (scoreOwnCandidates).
        title: `Iranian missile strike hits Israeli air base, wave ${i}`,
        link: `https://example.test/p01-${i}`,
        pubDate: hoursAgo(1 + (i % 7)).toUTCString(), // 1 h to 7 h old
      }));
      items.push({ title: 'Iranian missile strike hits Israeli air base, too old', link: 'https://example.test/old', pubDate: hoursAgo(10).toUTCString() });
      const stub = stubFetch(items);
      globalThis.fetch = stub.fn;
      try {
        const paths = setup({ lastHeavyScan: hoursAgo(9).toISOString(), seen: [] });
        const { runHeavyScan, MAX_TRIAGE_CANDIDATES } = await import('../scripts/hourly-scan.js');
        const { triage, windowStart } = await runHeavyScan({ ...paths, now });

        expect(windowStart.toISOString()).toBe(hoursAgo(9.5).toISOString());
        const urls = new Set(triage.map((c) => c.url));
        // 3-7 h old items were outside the old 2 h window; now they are in.
        expect(triage.some((c) => Date.parse(c.timestamp) < hoursAgo(2).getTime())).toBe(true);
        expect(urls.has('https://example.test/old')).toBe(false);
        expect(triage).toHaveLength(MAX_TRIAGE_CANDIDATES);

        const saved = JSON.parse(readFileSync(paths.heavyStatePath, 'utf8'));
        expect(saved.seen).toHaveLength(MAX_TRIAGE_CANDIDATES);
        expect(saved.seen.every((s: { url: string }) => urls.has(s.url))).toBe(true);
        expect(JSON.parse(readFileSync(paths.candidatesPath, 'utf8'))).toHaveLength(MAX_TRIAGE_CANDIDATES);
        expect(existsSync(paths.pendingPath)).toBe(false);

        // Every feed fetched is recorded in the heavy scan's source health,
        // next to its own state (not in the repo's public/_hourly).
        const health = JSON.parse(readFileSync(join(dirname(paths.heavyStatePath), 'heavy-source-health.json'), 'utf8'));
        expect(health.scan).toBe('heavy');
        expect(Object.values(health.sources).some((r) => (r as { kind: string }).kind === 'rss')).toBe(true);
      } finally {
        globalThis.fetch = realFetch;
      }
    }, 60_000);

    // P-03 (#376): the light → heavy hand-off. The queue was gitignored and
    // both scans shared one `seen`, so nothing the light scan flagged ever
    // reached triage.
    it('triages what the light scan queued and saw, first, and records it for the light scan to drop', async () => {
      const realFetch = globalThis.fetch;
      const now = new Date();
      const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
      // Both polled URLs are in the LIGHT scan's seen: it looked at them.
      const polled = [
        { title: 'Sudan RSF drone strike kills 12 in El Fasher', link: 'https://example.test/p03-queued', pubDate: new Date(hoursAgo(1)).toUTCString() },
        { title: 'Iranian missile strike hits Israeli air base at dawn', link: 'https://example.test/p03-light-seen', pubDate: new Date(hoursAgo(1)).toUTCString() },
      ];
      globalThis.fetch = stubFetch(polled).fn;
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const lightSeen = polled.map((p) => ({ url: p.link, tracker: '', eventId: '', ts: hoursAgo(0.5) }));
        const queue = {
          version: 1,
          entries: [
            { candidate: mkCandidate('https://example.test/p03-queued', 'iran-conflict', hoursAgo(1)), score: 0.4, recordedAt: hoursAgo(0.5) },
            { candidate: mkCandidate('https://example.test/p03-only-queued', 'gaza-war', hoursAgo(2)), score: 0.9, recordedAt: hoursAgo(1.5) },
          ],
        };
        const paths = setup({ lastHeavyScan: hoursAgo(3), seen: [] }, { lastScan: hoursAgo(0.2), seen: lightSeen }, queue);
        const queueBefore = readFileSync(paths.pendingPath, 'utf8');

        const { runHeavyScan } = await import('../scripts/hourly-scan.js');
        const { triage, promoted } = await runHeavyScan({ ...paths, now });

        expect(promoted).toBe(2);
        // Queued first, highest score first (0.9 before 0.4).
        expect(triage.slice(0, 2).map((c) => c.url)).toEqual([
          'https://example.test/p03-only-queued',
          'https://example.test/p03-queued',
        ]);
        // The light scan's seen no longer hides anything from the heavy scan.
        expect(triage.map((c) => c.url)).toContain('https://example.test/p03-light-seen');
        expect(triage.filter((c) => c.url === 'https://example.test/p03-queued')).toHaveLength(1);
        expect(log.mock.calls.map((c) => String(c[0]))).toContain('[hourly-scan] promoted 2 pending candidate(s) to triage');

        // The queue file has one writer, the light scan. Marking the batch
        // seen is not a decision: until the triage records one, the queue
        // entries stay (round-3 audit N4: a run marked 15 seen, triaged none).
        expect(readFileSync(paths.pendingPath, 'utf8')).toBe(queueBefore);
        const { splitPending, loadHeavyDecidedUrls } = await import('../scripts/hourly-types.js');
        expect(splitPending(queue.entries, loadHeavyDecidedUrls(paths.decisionsPath), now).waiting).toHaveLength(2);
        // Once record-heavy-triage.ts wrote the decisions, the next light run empties the queue...
        recordDecisions(paths.decisionsPath, triage, now);
        const next = splitPending(queue.entries, loadHeavyDecidedUrls(paths.decisionsPath), now);
        expect(next.waiting).toEqual([]);
        expect(next.consumed).toHaveLength(2);

        // ...and a second heavy run does not triage the queue again.
        const again = await runHeavyScan({ ...paths, now: new Date(now.getTime() + 60_000) });
        expect(again.promoted).toBe(0);
        expect(again.triage.map((c) => c.url)).not.toContain('https://example.test/p03-only-queued');
      } finally {
        log.mockRestore();
        globalThis.fetch = realFetch;
      }
    }, 60_000);

    it('keeps pending beyond the triage cap queued for the next run instead of dropping it', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = stubFetch([]).fn;
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const now = new Date();
        const recordedAt = new Date(now.getTime() - 600_000).toISOString();
        const { runHeavyScan, MAX_TRIAGE_CANDIDATES } = await import('../scripts/hourly-scan.js');
        const n = MAX_TRIAGE_CANDIDATES + 5;
        const queue = {
          version: 1,
          entries: Array.from({ length: n }, (_, i) => ({
            candidate: mkCandidate(`https://example.test/cap-${i}`, 't', recordedAt), score: 0.5, recordedAt,
          })),
        };
        const paths = setup({ lastHeavyScan: recordedAt, seen: [] }, undefined, queue);

        const first = await runHeavyScan({ ...paths, now });
        expect(first.promoted).toBe(MAX_TRIAGE_CANDIDATES);
        recordDecisions(paths.decisionsPath, first.triage, now);
        const second = await runHeavyScan({ ...paths, now: new Date(now.getTime() + 60_000) });
        expect(second.promoted).toBe(5);
        expect(new Set([...first.triage, ...second.triage].map((c) => c.url)).size).toBe(n);
      } finally {
        log.mockRestore();
        warn.mockRestore();
        globalThis.fetch = realFetch;
      }
    }, 60_000);

    it('migrates lastHeavyScan and that run\'s URLs from state.json when heavy-state.json does not exist yet', async () => {
      const { loadHeavyState } = await import('../scripts/hourly-types.js');
      const now = new Date('2026-12-08T12:00:00Z');
      const paths = setup(null, {
        lastScan: '2026-12-08T11:45:00Z',
        lastHeavyScan: '2026-12-08T06:00:00.000Z',
        seen: [
          { url: 'https://heavy', tracker: 't', eventId: '', ts: '2026-12-08T06:00:00.000Z' },
          { url: 'https://light', tracker: 't', eventId: '', ts: '2026-12-08T06:00:01.000Z' },
        ],
      });
      const h = loadHeavyState(paths.heavyStatePath, paths.legacyStatePath, now);
      expect(h.lastHeavyScan).toBe('2026-12-08T06:00:00.000Z');
      expect(h.seen.map((e) => e.url)).toEqual(['https://heavy']);
      // Without a legacy clock it starts empty (24 h window).
      writeFileSync(paths.legacyStatePath, JSON.stringify({ lastScan: '', seen: [] }));
      expect(loadHeavyState(paths.heavyStatePath, paths.legacyStatePath, now)).toEqual({ seen: [] });
    });
  });
  // P-09: a failed source used to be swallowed (`if (!resp.ok) return`,
  // `catch {}`), so a run where feeds died printed the same "No new
  // candidates" as a quiet hour, and a dead feed read as a silent one.
  describe('honest source logging (P-09)', () => {
    it('describeSources and unhealthySources count failures and skips per family', async () => {
      const { describeSources, unhealthySources, emptyTally } = await import('../scripts/hourly-scan.js');
      const report = {
        rssTracker: { ...emptyTally(), attempted: 3, ok: 2, items: 5, failed: [{ url: 'u', reason: 'HTTP 404' }] },
        rssGeneral: { ...emptyTally(), attempted: 2, ok: 2, items: 0 },
        gdelt: { ...emptyTally(), attempted: 1, ok: 0, skipped: 1, failed: [{ url: 'gdelt:gkg', reason: 'timeout' }] },
      };
      expect(describeSources(report)).toEqual([
        'RSS (tracker feeds): 2/3 ok, 1 failed; 5 item(s) in window',
        'RSS (general feeds): 2/2 ok; 0 item(s) in window',
        'GDELT (GKG files): 0/1 ok, 1 failed, 1 skipped; 0 item(s) in window',
      ]);
      expect(unhealthySources(report)).toEqual({ failed: 2, skipped: 1, total: 7 });
    });

    it('counts and names failed feeds, and never says a plain "No new candidates" when sources failed', async () => {
      const realFetch = globalThis.fetch;
      const calls: string[] = [];
      let n = 0;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('gdeltproject.org')) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
        // Rotate failure modes over the feeds: 404, network error, HTML page, empty RSS.
        switch (n++ % 4) {
          case 0: return { ok: false, status: 404, url, text: async () => 'nope' } as unknown as Response;
          case 1: throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
          case 2: return { ok: true, status: 200, url, text: async () => '<!doctype html><html></html>' } as unknown as Response;
          default: return { ok: true, status: 200, url, text: async () => '<?xml version="1.0"?><rss><channel></channel></rss>' } as unknown as Response;
        }
      }) as typeof fetch;
      const lines: string[] = [];
      const log = vi.spyOn(console, 'log').mockImplementation((...a) => { lines.push(a.join(' ')); });
      const warn = vi.spyOn(console, 'warn').mockImplementation((...a) => { lines.push(a.join(' ')); });
      try {
        const dir = mkdtempSync(join(tmpdir(), 'hourly-scan-'));
        const { runHeavyScan } = await import('../scripts/hourly-scan.js');
        const { triage, sources } = await runHeavyScan({
          heavyStatePath: join(dir, 'heavy-state.json'),
          legacyStatePath: join(dir, 'state.json'),
          pendingPath: join(dir, 'pending.json'),
          candidatesPath: join(dir, 'candidates.json'),
          pollRealtime: async () => [],
          now: new Date(),
        });
        expect(triage).toHaveLength(0);

        const rss = [sources.rssTracker, sources.rssGeneral];
        const attempted = rss.reduce((a, t) => a + t.attempted, 0);
        const ok = rss.reduce((a, t) => a + t.ok, 0);
        const failed = rss.flatMap((t) => t.failed);
        expect(attempted).toBeGreaterThan(8);
        expect(ok + failed.length).toBe(attempted);
        // Only the empty-RSS quarter is ok; 404, ENOTFOUND and HTML all fail.
        expect(ok).toBeLessThanOrEqual(Math.ceil(attempted / 4));
        const reasons = new Set(failed.map((f) => f.reason));
        expect(reasons).toEqual(new Set(['HTTP 404', 'ENOTFOUND', 'not an RSS, Atom or RDF document']));
        expect(sources.gdelt.ok).toBe(0);
        expect(sources.gdelt.failed.every((f) => f.reason === 'timeout')).toBe(true);

        const out = lines.join('\n');
        expect(out).toMatch(/RSS failed: \S+ — HTTP 404/);
        expect(out).toMatch(/GDELT failures by reason: timeout ×\d+/);
        expect(out).toMatch(/::warning::hourly-scan: \d+ source\(s\) failed/);
        expect(out).toMatch(/No new candidates from the sources that answered \(\d+ failed, \d+ skipped\)/);
        expect(lines).not.toContain('[hourly-scan] No new candidates. Exiting.');

        // The dead Reuters world feed is no longer polled.
        expect(calls).not.toContain('https://feeds.reuters.com/reuters/worldNews');
      } finally {
        log.mockRestore();
        warn.mockRestore();
        globalThis.fetch = realFetch;
      }
    }, 60_000);
  });
});
