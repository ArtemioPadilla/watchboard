/** upcoming-node.ts — reads the topics' `data/upcoming.json`. Build and scripts only. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { UpcomingSchema, type UpcomingItem } from './schemas';

export function loadUpcoming(slug: string, root = process.cwd()): UpcomingItem[] {
  const path = join(root, 'trackers', slug, 'data/upcoming.json');
  return existsSync(path) ? z.array(UpcomingSchema).parse(JSON.parse(readFileSync(path, 'utf8'))) : [];
}
