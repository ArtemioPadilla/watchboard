/**
 * unverified-events-node.ts — the event pages that carry an "Unverified"
 * badge now, as the paths social posts link (`/<tracker>/events/<slug>/`).
 *
 * Read by the social queue's judge (generate-social-queue.ts --postprocess)
 * and again at post time (bluesky-post.ts, post-social-queue.ts), because a
 * mark can be set or cleared between the two (mark-unverified-events.ts runs
 * in every nightly finalize). See unverifiedEventProblem in social-judge.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eventPermalink } from '../../src/lib/event-slug.js';
import { resolveEventDate } from '../../src/lib/timeline-utils.js';

export const TRACKERS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'trackers');

/** Queue entries link events of the last week; this reads a little more. */
export const UNVERIFIED_LOOKBACK_DAYS = 21;

/** Paths of the event pages whose event has `status: "unverified"`, from partitions of the last `days` days. */
export function loadUnverifiedEventPaths(now: Date, trackersDir = TRACKERS_DIR, days = UNVERIFIED_LOOKBACK_DAYS): Set<string> {
  const out = new Set<string>();
  const from = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  let slugs: string[];
  try {
    slugs = fs.readdirSync(trackersDir);
  } catch {
    return out;
  }
  for (const slug of slugs) {
    const dir = path.join(trackersDir, slug, 'data', 'events');
    let files: string[];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
      if (!m || m[1] < from) continue;
      let events: unknown;
      try {
        events = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      } catch {
        continue;
      }
      if (!Array.isArray(events)) continue;
      for (const ev of events as Array<Record<string, unknown>>) {
        if (!ev || ev.status !== 'unverified' || typeof ev.id !== 'string' || !ev.id) continue;
        const date = typeof ev.year === 'string' ? resolveEventDate(ev.year) : null;
        out.add(eventPermalink(slug, date ?? m[1], ev.id));
      }
    }
  }
  return out;
}
