/** status-page-node.ts — the files /es/estado/ is written from. One that is missing or broken is left out. Build only. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { statusPage, type StatusFiles, type StatusPage } from './status-page';

const read = (file: string): any => { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { return JSON.parse(readFileSync(join(process.cwd(), 'public/_metrics', file), 'utf8')); } catch { return undefined; }
};

export function readStatusPage(now = new Date()): StatusPage {
  const runs = read('index.json');
  const watchdog = read('self-heal.json');
  const trend = read('freshness.json')?.trend;
  const files: StatusFiles = {
    runs: Array.isArray(runs) ? runs : [],
    problems: Object.keys(watchdog?.problems ?? {}).length,
    ...(typeof watchdog?.updatedAt === 'string' ? { checkedAt: watchdog.updatedAt } : {}),
    ...(typeof trend?.live === 'number' && typeof trend?.stale === 'number' ? { figures: { live: trend.live, stale: trend.stale } } : {}),
    sample: read('figure-sample.json')?.weeks?.at(-1),
    visits: read('traffic-history.json') ?? null,
  };
  return statusPage(files, now);
}
