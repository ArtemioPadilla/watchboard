/**
 * telegram-coverage-node.ts — how many independent outlets carry an event at
 * the time a Telegram run decides (scripts/lib/telegram-relevance.ts).
 *
 * Two readings, the larger wins: the stored coverage (ontology/coverage/,
 * refreshed every 3 h) and the same clustering run now on the light scan's
 * triage log (state/light-scan, at most 15 min old) for the asked events only.
 * All events would take about 20 s; one run asks for a few dozen.
 */
import { join } from 'node:path';
import { buildCoverage, buildPool, type CoverageEventInput } from '../../src/lib/coverage/cluster.js';
import { COVERAGE_DIR, loadOutletIndex, readCoverageFile, storyKey } from '../../src/lib/coverage/coverage-node.js';
import { makeResolver, readHeadlines, retierViaItems } from '../coverage/build-coverage.js';
import { independentOutlets } from './telegram-relevance.js';
import type { EventLike } from './telegram-updates.js';

/** Headlines older than this cannot belong to an update of the last day. */
const HEADLINE_DAYS = 4;

export function outletCounter(root: string, now: () => Date = () => new Date()) {
  let pool: ReturnType<typeof buildPool> | null = null;
  const memo = new Map<string, number>();
  return (events: ReadonlyArray<{ tracker: string; event: EventLike }>): ReadonlyMap<string, number> => {
    const asked: CoverageEventInput[] = [];
    for (const { tracker, event } of events) {
      const key = storyKey(tracker, event.id ?? '');
      if (!event.id || !event.title || !event.partitionDate || memo.has(key)) continue;
      memo.set(key, 0);
      asked.push({ tracker, id: event.id, date: event.partitionDate, title: event.title, sources: event.sources ?? [] });
    }
    if (!asked.length) return memo;
    const since = new Date(now().getTime() - HEADLINE_DAYS * 86_400_000).toISOString();
    pool ??= buildPool(readHeadlines(join(root, 'public', '_hourly')).filter((h) => (h.seenAt ?? '') >= since));
    const stories = buildCoverage(asked, pool, { resolve: makeResolver(loadOutletIndex(root)) }).map(retierViaItems);
    const months = new Map([...new Set(asked.map((e) => e.date.slice(0, 7)))]
      .map((m) => [m, readCoverageFile(join(root, COVERAGE_DIR, `${m}.json`))] as const));
    for (const s of stories) {
      const key = storyKey(s.tracker, s.eventId);
      const stored = months.get(s.date.slice(0, 7))?.stories[key];
      memo.set(key, Math.max(independentOutlets(s.items), stored ? independentOutlets(stored.items) : 0));
    }
    return memo;
  };
}
