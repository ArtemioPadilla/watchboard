import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'fs';
import { join } from 'path';

// We'll test against a temp directory
const TMP = join(__dirname, '__hourly_test_tmp__');

describe('hourly-types', () => {
  beforeEach(() => {
    mkdirSync(TMP, { recursive: true });
  });
  afterEach(() => {
    rmSync(TMP, { recursive: true, force: true });
  });

  describe('loadState', () => {
    it('returns empty state when file does not exist', async () => {
      const { loadState } = await import('../scripts/hourly-types.js');
      const state = loadState(join(TMP, 'state.json'));
      expect(state.seen).toEqual([]);
      expect(state.lastScan).toBe('');
    });

    it('loads existing state and prunes entries older than 48h', async () => {
      const { loadState } = await import('../scripts/hourly-types.js');
      const now = new Date();
      const old = new Date(now.getTime() - 49 * 60 * 60 * 1000).toISOString();
      const recent = new Date(now.getTime() - 1 * 60 * 60 * 1000).toISOString();
      writeFileSync(join(TMP, 'state.json'), JSON.stringify({
        lastScan: old,
        seen: [
          { url: 'https://old.com', tracker: 'a', eventId: 'e1', ts: old },
          { url: 'https://new.com', tracker: 'b', eventId: 'e2', ts: recent },
        ],
      }));
      const state = loadState(join(TMP, 'state.json'));
      expect(state.seen).toHaveLength(1);
      expect(state.seen[0].url).toBe('https://new.com');
    });
  });

  describe('loadManifest', () => {
    it('returns empty manifest when file does not exist', async () => {
      const { loadManifest } = await import('../scripts/hourly-types.js');
      const manifest = loadManifest(join(TMP, 'today-updates.json'));
      expect(manifest.updates).toEqual([]);
    });

    it('archives old manifest and returns fresh one on date rollover', async () => {
      const { loadManifest } = await import('../scripts/hourly-types.js');
      mkdirSync(join(TMP, 'archive'), { recursive: true });
      writeFileSync(join(TMP, 'today-updates.json'), JSON.stringify({
        date: '2026-04-02',
        updates: [{ tracker: 'test', action: 'update' }],
      }));
      const manifest = loadManifest(join(TMP, 'today-updates.json'), join(TMP, 'archive'));
      expect(manifest.date).toBe(new Date().toISOString().slice(0, 10));
      expect(manifest.updates).toEqual([]);
      expect(existsSync(join(TMP, 'archive', '2026-04-02.json'))).toBe(true);
    });
  });

  describe('Candidate normalization', () => {
    it('normalizes RSS and GDELT candidates to common shape', async () => {
      const { normalizeCandidate } = await import('../scripts/hourly-types.js');
      const c = normalizeCandidate({
        title: 'Breaking: Test Event',
        url: 'https://reuters.com/article',
        source: 'Reuters',
        timestamp: '2026-04-03T15:00:00Z',
      }, 'iran-conflict', 'rss');
      expect(c.matchedTracker).toBe('iran-conflict');
      expect(c.feedOrigin).toBe('rss');
      expect(c.title).toBe('Breaking: Test Event');
    });
  });

  describe('freshness (P-06)', () => {
    const NOW = new Date('2026-12-08T12:00:00Z');

    it('parses RFC 822, ISO and parser text nodes, and rejects junk', async () => {
      const { parsePublishedAt } = await import('../scripts/hourly-types.js');
      expect(parsePublishedAt('Tue, 08 Dec 2026 10:30:00 GMT')).toBe('2026-12-08T10:30:00.000Z');
      expect(parsePublishedAt('2026-12-08T10:30:00+02:00')).toBe('2026-12-08T08:30:00.000Z');
      expect(parsePublishedAt({ '#text': '2026-12-08T10:30:00Z' })).toBe('2026-12-08T10:30:00.000Z');
      expect(parsePublishedAt('not a date')).toBeNull();
      expect(parsePublishedAt(undefined)).toBeNull();
    });

    it('keeps items up to 24 h old and rejects older, undated and future ones', async () => {
      const { checkFreshness } = await import('../scripts/hourly-types.js');
      expect(checkFreshness('2026-12-07T12:00:01Z', NOW)).toBeNull();
      expect(checkFreshness('2026-12-07T11:59:59Z', NOW)).toBe('too-old');
      expect(checkFreshness(null, NOW)).toBe('undated');
      expect(checkFreshness('2026-12-08T12:30:00Z', NOW)).toBeNull(); // small clock skew
      expect(checkFreshness('2026-12-09T12:00:00Z', NOW)).toBe('future');
    });

    it('`seen` outlives the freshness window, so a forgotten URL can never be fresh again', async () => {
      const { PRUNE_HOURS, MAX_ITEM_AGE_HOURS } = await import('../scripts/hourly-types.js');
      expect(PRUNE_HOURS).toBeGreaterThanOrEqual(MAX_ITEM_AGE_HOURS);
    });
  });

  describe('withTimeout (P-07)', () => {
    it('rejects at the deadline even when the work ignores the abort signal', async () => {
      const { withTimeout } = await import('../scripts/hourly-types.js');
      let aborted = false;
      const start = Date.now();
      await expect(withTimeout('probe', 50, (signal) => {
        signal.addEventListener('abort', () => { aborted = true; });
        return new Promise(() => {});
      })).rejects.toThrow('probe timed out after 50 ms');
      expect(aborted).toBe(true);
      expect(Date.now() - start).toBeLessThan(1_000);
    });

    it('returns the value when the work finishes in time', async () => {
      const { withTimeout } = await import('../scripts/hourly-types.js');
      expect(await withTimeout('ok', 1_000, async () => 42)).toBe(42);
    });
  });
});
