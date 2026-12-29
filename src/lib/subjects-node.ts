/**
 * subjects-node.ts — the old addresses of the names we follow. A topic about
 * one name (tracker.json `subject`) is that name's page, so `/entity/Q96/`
 * goes to `/mexico/`. Read by astro.config.mjs, outside Vite.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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
