#!/usr/bin/env tsx
/**
 * normalize-event-enums.ts — repair confusable confidence enums on timeline
 * events before the nightly validates them.
 *
 * Events carry two confidence fields with different vocabularies:
 * `confidence` (high | medium | low) and `eventConfidence` (verified |
 * official_claim | disputed | unverified). Models swap them, or write a
 * synonym ("confirmed"). One such value fails Zod, and a Zod failure costs the
 * whole night: every tracker's data is held back until the fix agent repairs
 * it. Deterministic repair is cheaper and more reliable than an LLM for a
 * fixed set of format mistakes.
 *
 * This used to live inline in update-data.yml and walked only
 * `data/events/*.json`. The same events also live inside the eras of
 * `data/timeline.json`, and 8 of the fix agent's 11 invocations in 90 days
 * were exactly this mistake there (`"confirmed"` as eventConfidence in
 * timeline.json; docs/reviews/2026-12/audits/prompts-ia.md R5, item AI-08).
 *
 * Usage:
 *   npx tsx scripts/normalize-event-enums.ts [--dry-run] [--trackers-dir <dir>]
 *
 * Writes only the files it changed and logs every repair.
 */
import fs from 'node:fs';
import path from 'node:path';

export const CONFIDENCE = ['high', 'medium', 'low'] as const;
export const EVENT_CONFIDENCE = ['verified', 'official_claim', 'disputed', 'unverified'] as const;

const CONFIDENCE_MAP: Record<string, string> = {
  verified: 'high', official_claim: 'medium', disputed: 'low', unverified: 'low',
  confirmed: 'high', certain: 'high', probable: 'medium', possible: 'low',
};
const EVENT_CONFIDENCE_MAP: Record<string, string> = {
  confirmed: 'verified', high: 'verified', medium: 'official_claim',
  low: 'unverified', official: 'official_claim', contested: 'disputed',
};

export interface Repair {
  id: string;
  field: 'confidence' | 'eventConfidence';
  from: unknown;
  to: string;
}

/** Repair one event in place; returns what it changed. */
export function normalizeEvent(e: unknown): Repair[] {
  if (!e || typeof e !== 'object') return [];
  const ev = e as Record<string, unknown>;
  const id = typeof ev.id === 'string' ? ev.id : '?';
  const out: Repair[] = [];
  if (ev.confidence !== undefined && !(CONFIDENCE as readonly unknown[]).includes(ev.confidence)) {
    const to = CONFIDENCE_MAP[String(ev.confidence).toLowerCase()] ?? 'medium';
    out.push({ id, field: 'confidence', from: ev.confidence, to });
    ev.confidence = to;
  }
  if (ev.eventConfidence !== undefined && !(EVENT_CONFIDENCE as readonly unknown[]).includes(ev.eventConfidence)) {
    const to = EVENT_CONFIDENCE_MAP[String(ev.eventConfidence).toLowerCase()] ?? 'unverified';
    out.push({ id, field: 'eventConfidence', from: ev.eventConfidence, to });
    ev.eventConfidence = to;
  }
  return out;
}

/** An events partition: an array of events (or, defensively, one event). */
export function normalizeEventsFile(raw: unknown): Repair[] {
  return (Array.isArray(raw) ? raw : [raw]).flatMap(normalizeEvent);
}

/** timeline.json: an array of eras, each with `events`. */
export function normalizeTimelineFile(raw: unknown): Repair[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((era) =>
    era && typeof era === 'object' && Array.isArray((era as { events?: unknown }).events)
      ? ((era as { events: unknown[] }).events).flatMap(normalizeEvent)
      : [],
  );
}

function main(): void {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const i = args.indexOf('--trackers-dir');
  const trackersDir = i !== -1 ? args[i + 1] : 'trackers';

  let files = 0;
  let repairs = 0;
  const fix = (fp: string, normalize: (raw: unknown) => Repair[]) => {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch {
      return; // JSON syntax is the previous step's job.
    }
    const r = normalize(raw);
    if (r.length === 0) return;
    for (const x of r) {
      console.log(`  ${fp}: ${x.id} ${x.field} ${JSON.stringify(x.from)} -> ${x.to}`);
    }
    files++;
    repairs += r.length;
    if (!dryRun) fs.writeFileSync(fp, JSON.stringify(raw, null, 2) + '\n');
  };

  for (const slug of fs.readdirSync(trackersDir).sort()) {
    const dataDir = path.join(trackersDir, slug, 'data');
    if (!fs.existsSync(dataDir) || !fs.statSync(dataDir).isDirectory()) continue;
    const timeline = path.join(dataDir, 'timeline.json');
    if (fs.existsSync(timeline)) fix(timeline, normalizeTimelineFile);
    const eventsDir = path.join(dataDir, 'events');
    if (fs.existsSync(eventsDir)) {
      for (const f of fs.readdirSync(eventsDir).filter((n) => n.endsWith('.json')).sort()) {
        fix(path.join(eventsDir, f), normalizeEventsFile);
      }
    }
  }

  console.log(`normalize-event-enums: ${repairs} repair(s) in ${files} file(s)${dryRun ? ' (dry run)' : ''}`);
}

if (process.argv[1] && process.argv[1].includes('normalize-event-enums')) {
  main();
}
