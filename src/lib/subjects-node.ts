/**
 * subjects-node.ts — the old addresses of the names we follow. A topic about
 * one name (tracker.json `subject`) is that name's page, so `/entity/Q96/`
 * goes to `/mexico/`. Read by astro.config.mjs, outside Vite.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eventPermalink } from './event-slug';

export function subjectRedirects(root: string): Record<string, string> {
  const dir = join(root, 'trackers');
  const out: Record<string, string> = {};
  for (const slug of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const file = join(dir, slug, 'tracker.json');
    if (!existsSync(file)) continue;
    const { subject, status } = JSON.parse(readFileSync(file, 'utf8')) as { subject?: string; status?: string };
    if (!subject || status === 'draft') continue;
    out[`/entity/${subject}`] = `/${slug}/`;
    out[`/es/entity/${subject}`] = `/es/${slug}/`;
  }
  return out;
}

/** Two reports of one fact, merged by hand: whoever has the address of the one that went reaches the one that stayed (src/data/moved-events.json). */
export function movedEventRedirects(root: string): Record<string, string> {
  const moved = JSON.parse(readFileSync(join(root, 'src/data/moved-events.json'), 'utf8')) as { tracker: string; day: string; from: string; to: string; /** When its date was wrong too. */ toDay?: string }[];
  return Object.fromEntries(['', '/es'].flatMap((l) => moved.map((m) => [
    eventPermalink(m.tracker, m.day, m.from, `${l}/`).replace(/\/$/, ''),
    // The Spanish page exists only once translated; the English one always does.
    eventPermalink(m.tracker, m.toDay ?? m.day, m.to, '/'),
  ])));
}
