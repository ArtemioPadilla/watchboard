/**
 * wikimedia-match-node.ts — the I/O half of wikimedia-match.ts: the word
 * frequencies of every event title in trackers/, which the match weighs
 * words by. Shared by check-wikimedia-media.ts and backfill-wikimedia.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DocFreq } from './wikimedia-match';

function titlesIn(file: string): string[] {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data)) return [];
    const events = path.basename(file) === 'timeline.json' ? data.flatMap((era: { events?: unknown[] }) => era?.events ?? []) : data;
    return events.map((e: { title?: unknown }) => (typeof e?.title === 'string' ? e.title : '')).filter(Boolean);
  } catch {
    return [];
  }
}

/** Document frequency over every event title (timeline eras and daily partitions) of every tracker. */
export function corpusDocFreq(trackersDir = 'trackers'): DocFreq {
  const df = new DocFreq();
  for (const slug of fs.readdirSync(trackersDir)) {
    const data = path.join(trackersDir, slug, 'data');
    if (!fs.existsSync(path.join(trackersDir, slug, 'tracker.json'))) continue;
    const files = [path.join(data, 'timeline.json')];
    const evDir = path.join(data, 'events');
    if (fs.existsSync(evDir)) for (const f of fs.readdirSync(evDir)) if (f.endsWith('.json')) files.push(path.join(evDir, f));
    for (const f of files) if (fs.existsSync(f)) for (const t of titlesIn(f)) df.add(t);
  }
  return df;
}

/** "Sudan Conflict sudan conflict": the tracker words an event's text is read with. */
export function trackerWords(slug: string, trackersDir = 'trackers'): string {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(trackersDir, slug, 'tracker.json'), 'utf8'));
    return `${cfg.name ?? ''} ${cfg.shortName ?? ''} ${slug.replace(/-/g, ' ')}`;
  } catch {
    return slug.replace(/-/g, ' ');
  }
}
