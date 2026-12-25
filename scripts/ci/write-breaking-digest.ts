#!/usr/bin/env tsx
/**
 * write-breaking-digest.ts — the "Write digest entry" step of hourly-scan.yml's
 * act job. Writes (or replaces) today's `source: 'breaking'` digest of one
 * tracker, with the ids of the events this run wrote (scripts/lib/breaking-digest.ts).
 *
 * Env:
 *   TRACKER_SLUG       the tracker
 *   ENTRY_DATA         the triage entry ({events: [{summary, sources: [url]}]})
 *   STRUCTURED_OUTPUT  the act agent's validated reply ({eventIds, sections, summaryEs?}); may be empty
 *   EXECUTION_FILE     optional: the action's execution file, read for the reply when
 *                      STRUCTURED_OUTPUT is empty (a session over --max-turns, #642)
 *   MERGED_EVENTS_FILE optional: {newId: existingId} from scripts/ci/settle-new-events.ts;
 *                      an id the agent reported that was merged into an existing
 *                      event is replaced by that event's id
 *
 * `summaryEs` is asked for only when the Spanish Telegram channel exists
 * (hourly-scan.yml); it is kept only if checkSpanishSummary accepts it
 * (reads as Spanish, no figure the English summary lacks), else dropped with
 * a notice — that update then simply has no Spanish post.
 *
 * Event ids: the agent's `eventIds` that exist in the tracker's event files;
 * without them (the agent hit its turn limit but its data was kept), the
 * events this run added against HEAD, those citing the triage item's URL
 * first. A git failure only costs the ids, never the digest.
 */
import { houseSpanish } from '../lib/house-style.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildBreakingDigest, pickEventIds, upsertBreakingDigest } from '../lib/breaking-digest.js';
import { changedEventFiles, eventsOfFile, loadTrackerCorpus, newEventIds, readAtRef } from '../lib/new-events.js';
import { checkSpanishSummary } from '../lib/spanish-channels.js';
import { resolveStructuredOutput } from './structured-output.js';

const ROOT = process.cwd();

function parse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

const tracker = process.env.TRACKER_SLUG ?? '';
if (!/^[a-z0-9][a-z0-9-]*$/.test(tracker)) {
  console.log(`::error::write-breaking-digest: invalid TRACKER_SLUG "${tracker}"`);
  process.exit(1);
}

const data = parse<{ events?: Array<{ summary?: string; sources?: unknown }> }>(process.env.ENTRY_DATA, {});
const execRaw = process.env.EXECUTION_FILE && existsSync(process.env.EXECUTION_FILE) ? readFileSync(process.env.EXECUTION_FILE, 'utf8') : null;
const report = resolveStructuredOutput(process.env.STRUCTURED_OUTPUT, execRaw);
if (report.source === 'execution') console.log('::notice::write-breaking-digest: agent reply recovered from the execution file (turn limit overrun)');
const structured = parse<{ eventIds?: unknown; summaryEs?: unknown }>(report.json, {});
const first = (data.events ?? [])[0] ?? {};
const sourceUrls = Array.isArray(first.sources) ? first.sources.filter((u): u is string => typeof u === 'string') : [];

const corpus = loadTrackerCorpus(ROOT, tracker);
const existing = new Set(corpus.events.map((e) => String(e.event.id)));

let added: Array<{ id: string; urls: string[] }> = [];
try {
  const prefix = `trackers/${tracker}/data/`;
  for (const file of changedEventFiles(ROOT, 'HEAD').filter((f) => f.startsWith(prefix))) {
    const current = eventsOfFile(JSON.parse(readFileSync(join(ROOT, file), 'utf8')), file);
    const fresh = newEventIds(readAtRef(ROOT, 'HEAD', file), file, current);
    for (const raw of current) {
      const id = String(raw.event.id);
      if (!fresh.has(id)) continue;
      const sources = Array.isArray(raw.event.sources) ? raw.event.sources as Array<{ url?: unknown }> : [];
      added.push({ id, urls: sources.map((s) => s?.url).filter((u): u is string => typeof u === 'string') });
    }
  }
} catch (err) {
  console.log(`::warning::write-breaking-digest: could not list this run's new events (${(err as Error).message}); using the agent's ids only`);
  added = [];
}

const merged = parse<Record<string, unknown>>(
  process.env.MERGED_EVENTS_FILE && existsSync(process.env.MERGED_EVENTS_FILE) ? readFileSync(process.env.MERGED_EVENTS_FILE, 'utf8') : undefined,
  {},
);
const claimed = Array.isArray(structured.eventIds)
  ? [...new Set(structured.eventIds.map((id) => (typeof id === 'string' && typeof merged[id] === 'string' ? (merged[id] as string) : id)))]
  : structured.eventIds;
const eventIds = pickEventIds({ claimed, existing, added, sourceUrls });
if (Array.isArray(claimed) && claimed.length && !eventIds.length) {
  // Everything the agent wrote was taken out (settle-published.ts: another year's story): there is no news to tell.
  console.log(`::notice::write-breaking-digest: none of the events reported for ${tracker} is in its files any more; no digest`);
  process.exit(0);
}
let summaryEs: string | undefined;
if (structured.summaryEs !== undefined) {
  const es = checkSpanishSummary(structured.summaryEs, first.summary || '');
  if (es.ok) summaryEs = houseSpanish(es.text, first.summary || '');
  else console.log(`::notice::write-breaking-digest: Spanish summary not kept (${es.reason}) — no Spanish channel post for this update`);
}
const entry = buildBreakingDigest({ summary: first.summary || '', pipeline: 'hourly-scan', now: new Date(), eventIds, summaryEs });

const digestPath = join(ROOT, 'trackers', tracker, 'data', 'digests.json');
let digests: unknown[] = [];
if (existsSync(digestPath)) {
  const parsed = parse<unknown>(readFileSync(digestPath, 'utf8'), []);
  digests = Array.isArray(parsed) ? parsed : [];
}
writeFileSync(digestPath, JSON.stringify(upsertBreakingDigest(digests as Array<{ source?: string; date?: string }>, entry), null, 2));
console.log(`Digest updated for ${tracker} (event ids: ${eventIds.length ? eventIds.join(', ') : 'none'})`);
