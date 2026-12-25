/**
 * The order of the map's list of topics. One implementation for what the list
 * renders (FeedList) and what arrow keys walk (flatSlugs), so the two can
 * never diverge again: followed → recent (≤ 48 h) → older, each in the order
 * it comes in (relevance).
 */
export const OLDER_THRESHOLD_MS = 48 * 3600 * 1000;

export interface BucketableTracker { slug: string; lastUpdated: string; domain?: string }
export interface FeedBuckets<T> { followed: T[]; recent: T[]; older: T[] }
export interface BucketOptions { followedSlugs: readonly string[]; now: number }
export type FeedSegment<T> =
  | { kind: 'rows'; bucket: 'followed' | 'recent' | 'older'; rows: T[] }
  | { kind: 'divider' };
export type FeedLayout = 'ops' | 'flat' | 'domain';

/** An unparseable date gives NaN, which is never older: same as before v2. */
export function isOlder(lastUpdated: string, now: number): boolean {
  return now - new Date(lastUpdated).getTime() > OLDER_THRESHOLD_MS;
}

export function bucketFeed<T extends BucketableTracker>(trackers: readonly T[], opts: BucketOptions): FeedBuckets<T> {
  const followed = new Set(opts.followedSlugs);
  const out: FeedBuckets<T> = { followed: [], recent: [], older: [] };
  for (const t of trackers) {
    if (followed.has(t.slug)) { out.followed.push(t); continue; }
    if (isOlder(t.lastUpdated, opts.now)) out.older.push(t); else out.recent.push(t);
  }
  return out;
}

export function feedSegments<T>(b: FeedBuckets<T>): FeedSegment<T>[] {
  const s: FeedSegment<T>[] = [];
  if (b.followed.length > 0) {
    s.push({ kind: 'rows', bucket: 'followed', rows: b.followed });
    if (b.recent.length > 0 || b.older.length > 0) s.push({ kind: 'divider' });
  }
  if (b.recent.length > 0) s.push({ kind: 'rows', bucket: 'recent', rows: b.recent });
  if (b.older.length > 0) {
    s.push({ kind: 'divider' });
    s.push({ kind: 'rows', bucket: 'older', rows: b.older });
  }
  return s;
}

/** Mirrors FeedList's branch order: DOMAIN grouping first, then flat Activity, else OPS. */
export function feedLayout(
  viewMode: 'operations' | 'geographic' | 'domain',
  sortMode: 'relevance' | 'activity',
): FeedLayout {
  if (viewMode === 'domain') return 'domain';
  return sortMode === 'activity' ? 'flat' : 'ops';
}

export function feedOrder<T extends BucketableTracker>(
  trackers: readonly T[],
  opts: BucketOptions & { layout: FeedLayout },
): T[] {
  if (opts.layout === 'flat') return [...trackers];
  if (opts.layout === 'domain') {
    const groups = new Map<string, T[]>();
    for (const t of trackers) {
      const key = t.domain ?? 'other';
      const arr = groups.get(key) ?? [];
      arr.push(t);
      groups.set(key, arr);
    }
    return [...groups.values()].flat();
  }
  const b = bucketFeed(trackers, opts);
  return [...b.followed, ...b.recent, ...b.older];
}
