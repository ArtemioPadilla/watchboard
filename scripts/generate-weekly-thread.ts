#!/usr/bin/env tsx
/**
 * generate-weekly-thread.ts — append the Sunday "Watchboard Weekly" thread to
 * today's social queue. Run by .github/workflows/weekly-digest.yml.
 * See scripts/lib/social-weekly.ts for why it is auto-approved.
 *
 * Usage: npx tsx scripts/generate-weekly-thread.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PATHS, loadConfig, loadQueue, saveQueue, todayDateString } from './social-types.js';
import { buildWeeklyThread, mergeWeekly, type WeeklyTrackerInput } from './lib/social-weekly.js';

function readJson(p: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

const trackers: WeeklyTrackerInput[] = [];
for (const slug of fs.readdirSync(PATHS.trackersDir)) {
  const cfg = readJson(path.join(PATHS.trackersDir, slug, 'tracker.json')) as { status?: string; shortName?: string; name?: string } | null;
  if (!cfg || cfg.status === 'draft') continue;
  const digests = readJson(path.join(PATHS.trackersDir, slug, 'data', 'digests.json'));
  if (!Array.isArray(digests)) continue;
  trackers.push({ slug, name: cfg.shortName ?? cfg.name ?? slug, digests });
}

const config = loadConfig();
const thread = buildWeeklyThread(trackers, {
  now: new Date(),
  baseUrl: config.baseUrl,
  newId: randomUUID,
  costPerPost: config.apiCosts.contentCreate,
});
if (!thread) {
  console.log('No tracker recorded verified news this week — no weekly thread.');
  process.exit(0);
}

const today = todayDateString();
saveQueue(today, mergeWeekly(loadQueue(today), thread));
console.log(`Weekly thread (${thread.threadTweets?.length} parts, auto_approved) written to public/_social/queue-${today}.json`);
thread.threadTweets?.forEach((t, i) => console.log(`--- ${i + 1}\n${t}`));
