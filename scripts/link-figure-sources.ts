#!/usr/bin/env tsx
/**
 * link-figure-sources.ts — the page of the figures that only name their source
 * (plan 2.3). No model: an event of the same topic that cites that source and
 * tells the same number (scripts/lib/figure-link.ts), and the page is opened
 * before it is kept. Writes `sourceUrl` and nothing else.
 *
 * Runs daily in kpi-refresh.yml's data-feeds job: every night's events bring
 * pages the figures did not have. What a run writes on its own is checked by
 * settle-evidence.ts.
 *
 * Usage: npx tsx scripts/link-figure-sources.ts [--tracker <slug>] [--budget-seconds 180] [--dry-run]
 */
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIGURE_FILES, figureRow, linkCandidates, type CitingEvent } from './lib/figure-link';
import { citingEvents, fetchPage, firstPage, writeRows, type Fetcher } from './settle-evidence';

type Row = Record<string, unknown> & { id?: unknown };
export interface LinkReport { linked: { key: string; url: string }[]; refused: { key: string; reason: string }[]; rows: number; withLink: number }

export async function linkFigures(root: string, opts: { tracker?: string; dryRun?: boolean; read?: Fetcher; budgetMs?: number; clock?: () => number } = {}): Promise<LinkReport> {
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? 180_000);
  const cache = new Map<string, ReturnType<Fetcher>>();
  const read: Fetcher = (url) => {
    if (clock() > deadline) return Promise.reject(new Error('time budget spent'));
    const hit = cache.get(url) ?? (opts.read ?? fetchPage)(url);
    cache.set(url, hit);
    return hit;
  };
  const report: LinkReport = { linked: [], refused: [], rows: 0, withLink: 0 };
  const files: { path: string; text: string; rows: Row[] }[] = [];
  const jobs: (() => Promise<void>)[] = [];
  for (const slug of opts.tracker ? [opts.tracker] : readdirSync(join(root, 'trackers')).sort()) {
    let events: CitingEvent[] | undefined;
    for (const file of FIGURE_FILES) {
      const path = join(root, 'trackers', slug, 'data', file);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      const rows = JSON.parse(text) as Row[];
      if (!Array.isArray(rows)) continue;
      files.push({ path, text, rows });
      for (const row of rows) {
        report.rows++;
        if (row.sourceUrl) report.withLink++;
        if (row.sourceUrl || row.dayCounter) continue;
        const urls = linkCandidates(figureRow(file, row), (events ??= citingEvents(root, slug)));
        if (!urls.length) continue;
        jobs.push(async () => {
          const key = `${slug}/${file.replace('.json', '')}/${String(row.id)}`;
          const { url, reason } = await firstPage(file, row, urls, read);
          if (url) { row.sourceUrl = url; report.withLink++; report.linked.push({ key, url }); }
          else report.refused.push({ key, reason: reason ?? '' });
        });
      }
    }
  }
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < jobs.length) await jobs[next++](); }));
  if (!opts.dryRun) for (const f of files) {
    const out = writeRows(f.text, f.rows);
    if (out !== f.text) writeFileSync(f.path, out);
  }
  return report;
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker)) {
    console.error('[figures] invalid --tracker');
    return 2;
  }
  const seconds = Number(arg('--budget-seconds') ?? 180);
  const r = await linkFigures(root, { tracker, dryRun: argv.includes('--dry-run'), budgetMs: (Number.isFinite(seconds) ? seconds : 180) * 1000 });
  const line = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').slice(0, 240);
  for (const x of r.linked) console.log(line(`[figures] linked ${x.key} ${x.url}`));
  for (const x of r.refused) console.log(line(`[figures] not linked ${x.key}: ${x.reason}`));
  const sum = `${r.withLink} of ${r.rows} figures link their source (${r.linked.length} new, ${r.refused.length} pages refused)`;
  console.log(`[figures] ${sum}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Pages of the figures\n\n${sum}\n\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
