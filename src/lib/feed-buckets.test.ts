import { describe, it, expect } from 'vitest';
import {
  OLDER_THRESHOLD_MS, bucketFeed, feedSegments, feedLayout, feedOrder,
  type BucketableTracker, type FeedSegment,
} from './feed-buckets';

const NOW = Date.parse('2026-09-24T12:00:00Z');
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const tr = (slug: string, hoursAgo: number, domain = 'conflict'): BucketableTracker =>
  ({ slug, lastUpdated: ago(hoursAgo), domain });

/** Literal copy of today's OPS algorithm (SidebarPanel.tsx:454-482), rows + dividers as tokens. */
function legacyTokens(trackers: BucketableTracker[], followedSlugs: string[], now: number): string[] {
  const followed = new Set(followedSlugs);
  const f: BucketableTracker[] = []; const recent: BucketableTracker[] = []; const older: BucketableTracker[] = [];
  for (const t of trackers) {
    if (followed.has(t.slug)) { f.push(t); continue; }
    const age = now - new Date(t.lastUpdated).getTime();
    if (age > 48 * 3600 * 1000) older.push(t); else recent.push(t);
  }
  const out: string[] = [];
  if (f.length > 0) { out.push(...f.map(t => t.slug)); if (recent.length > 0 || older.length > 0) out.push('|'); }
  out.push(...recent.map(t => t.slug));
  if (older.length > 0) out.push('|');
  out.push(...older.map(t => `~${t.slug}`));
  return out;
}

function tokens(segs: FeedSegment<BucketableTracker>[]): string[] {
  return segs.flatMap(s => s.kind === 'divider' ? ['|']
    : s.rows.map(t => (s.bucket === 'older' ? '~' : '') + t.slug));
}

describe('constants', () => {
  it('match the spec', () => {
    expect(OLDER_THRESHOLD_MS).toBe(48 * 3600 * 1000);
  });
});

describe('followed, recent, older', () => {
  const cases: [string, BucketableTracker[], string[]][] = [
    ['empty', [], []],
    ['only recent', [tr('a', 1), tr('b', 2)], []],
    ['only older', [tr('a', 50), tr('b', 60)], []],
    ['mixed + followed', [tr('a', 1), tr('b', 50), tr('c', 3), tr('d', 70)], ['d']],
    ['all followed', [tr('a', 1), tr('b', 50)], ['a', 'b']],
    ['exact 48 h edge stays recent', [tr('edge', 48), tr('past', 48.001)], []],
    ['invalid date stays recent', [{ slug: 'bad', lastUpdated: 'not-a-date' }, tr('old', 99)], []],
  ];
  for (const [name, list, followed] of cases) {
    it(name, () => {
      const b = bucketFeed(list, { followedSlugs: followed, now: NOW });
      expect(tokens(feedSegments(b))).toEqual(legacyTokens(list, followed, NOW));
    });
  }
});

describe('layout and order', () => {
  it('feedLayout: domain wins, then activity is flat, else ops', () => {
    expect(feedLayout('domain', 'activity')).toBe('domain');
    expect(feedLayout('operations', 'activity')).toBe('flat');
    expect(feedLayout('operations', 'relevance')).toBe('ops');
    expect(feedLayout('geographic', 'relevance')).toBe('ops');
  });
  it('flat keeps input order', () => {
    const list = [tr('a', 90), tr('g', 1, 'governance'), tr('b', 1)];
    expect(feedOrder(list, { followedSlugs: ['b'], now: NOW, layout: 'flat' }).map(t => t.slug))
      .toEqual(['a', 'g', 'b']);
  });
  it('domain groups by first appearance, keeping order inside a group', () => {
    const list = [tr('a', 1, 'science'), tr('b', 1, 'conflict'), tr('c', 1, 'science'), { slug: 'd', lastUpdated: ago(1) }];
    expect(feedOrder(list, { followedSlugs: [], now: NOW, layout: 'domain' }).map(t => t.slug))
      .toEqual(['a', 'c', 'b', 'd']);
  });
});
