#!/usr/bin/env tsx
/**
 * figure-sample.ts — thirty figures a week, opened at the page they cite
 * (plan 2, "un dato, un valor"). The 2026-12-24 audit found 1 in 4 figures
 * wrong or out of date by reading 70 by hand; this keeps that number public.
 *
 * No model: the week's draw is a hash, so nobody picks which ones. A page that
 * prints the figure counts as "same"; one read whole that does not, "differs"
 * (a mistake here, or a page that has moved on since); one that refuses robots
 * is "unreadable" and another figure is drawn in its place.
 *
 * Only writer of public/_metrics/figure-sample.json (metrics-daily.yml, once
 * a week; the file already holding this week's draw is left alone).
 *
 * Usage: npx tsx scripts/metrics/figure-sample.ts [--force] [--dry-run]
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FigureSampleFile, SampledFigure } from '../../src/lib/figure-sample';
import { cardFigures, FIGURE_FILES, figureRow, isOnePage, saysFigure, type FigureRow } from '../lib/figure-link';
import { fetchPage, type Fetcher } from '../settle-evidence';

export const SAMPLE_SIZE = 30;
/** Pages tried before the week settles for fewer: one site in three refuses robots. */
const MAX_TRIED = 75;
/** Less text than this is a page drawn by a script, or a wall. */
const READ_WHOLE = 1500;
const WEEKS_KEPT = 104;

export interface Drawn extends FigureRow { tracker: string; section: string; sourceUrl: string }

/** ISO week of a day: 2026-12-24 → 2026-W52. */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const week = Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Every figure of the topics that are on the site, with how many name a page. */
export function readFigures(root: string): { all: number; linked: Drawn[] } {
  let all = 0;
  const linked: Drawn[] = [];
  for (const tracker of readdirSync(join(root, 'trackers')).sort()) {
    const config = join(root, 'trackers', tracker, 'tracker.json');
    if (!existsSync(config) || JSON.parse(readFileSync(config, 'utf8')).status !== 'active') continue;
    for (const file of FIGURE_FILES) {
      const path = join(root, 'trackers', tracker, 'data', file);
      if (!existsSync(path)) continue;
      for (const raw of JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>[]) {
        if (raw.dayCounter) continue;
        const row = figureRow(file, raw);
        if (!cardFigures(row.value).length) continue;
        all++;
        if (row.sourceUrl && isOnePage(row.sourceUrl)) linked.push({ ...row, sourceUrl: row.sourceUrl, tracker, section: file.replace('.json', '') });
      }
    }
  }
  return { all, linked };
}

/** The week's order: a hash of the week and the figure, so it is the same whoever runs it. */
export function draw(rows: readonly Drawn[], week: string): Drawn[] {
  const at = (r: Drawn) => createHash('sha256').update(`${week} ${r.tracker}/${r.section}/${r.id}`).digest('hex');
  return rows.map((r) => ({ r, k: at(r) })).sort((a, b) => (a.k < b.k ? -1 : 1)).map((x) => x.r);
}

/** A table "in billions of dollars" prints "$196.9B" as 196.9: enough when the number itself is not a common one. */
function printed(value: string, text: string): boolean {
  const n = /\d[\d,]*(?:\.\d+)?/.exec(value)?.[0] ?? '';
  return n.replace(/\D/g, '').length >= 4 && new RegExp(`(?<![\\d.,])${n.replace(/\./g, '\\.')}(?![\\d]|[.,]\\d)`).test(text);
}

export async function check(row: Drawn, read: Fetcher): Promise<SampledFigure['result']> {
  try {
    const page = await read(row.sourceUrl);
    if (page.status < 200 || page.status >= 300) return 'unreadable';
    if (saysFigure(row.value, page.text) || printed(row.value, page.text)) return 'same';
    return page.text.length >= READ_WHOLE ? 'differs' : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

export async function sample(rows: readonly Drawn[], week: string, read: Fetcher, size = SAMPLE_SIZE): Promise<{ checked: SampledFigure[]; unreadable: number }> {
  const queue = draw(rows, week).slice(0, MAX_TRIED);
  const checked: SampledFigure[] = [];
  let unreadable = 0;
  while (checked.length < size && queue.length) {
    const batch = queue.splice(0, Math.min(6, size - checked.length));
    const results = await Promise.all(batch.map((r) => check(r, read)));
    results.forEach((result, i) => {
      const r = batch[i];
      if (result === 'unreadable') unreadable++;
      else checked.push({ tracker: r.tracker, section: r.section, id: r.id, label: r.label, value: r.value, url: r.sourceUrl, result });
    });
  }
  return { checked, unreadable };
}

export async function main(argv: string[], root = process.cwd(), read: Fetcher = fetchPage, today = new Date().toISOString().slice(0, 10)): Promise<number> {
  const path = join(root, 'public/_metrics/figure-sample.json');
  const before = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as FigureSampleFile) : null;
  const week = isoWeek(today);
  if (before?.weeks.some((w) => w.week === week) && !argv.includes('--force')) {
    console.log(`[figure-sample] ${week} is already drawn`);
    return 0;
  }
  const { all, linked } = readFigures(root);
  const { checked, unreadable } = await sample(linked, week, read);
  if (!checked.length) {
    console.error('[figure-sample] no page could be read: nothing is written');
    return 1;
  }
  const same = checked.filter((c) => c.result === 'same').length;
  const row = { week, day: today, checked: checked.length, same, differs: checked.length - same, unreadable, figures: all, linked: linked.length };
  const file: FigureSampleFile = {
    generatedAt: new Date().toISOString(),
    latest: checked,
    weeks: [...(before?.weeks ?? []).filter((w) => w.week !== week), row].sort((a, b) => (a.week < b.week ? -1 : 1)).slice(-WEEKS_KEPT),
  };
  const lines = [`Figures opened at the page they cite, ${week}: ${same} of ${checked.length} say the same (${unreadable} pages could not be read; ${linked.length} of ${all} figures link a page)`,
    ...checked.filter((c) => c.result === 'differs').map((c) => `- ${c.tracker}/${c.section}/${c.id}: "${c.value}" is not on ${c.url}`)];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### ${lines[0]}\n\n${lines.slice(1).join('\n')}\n`);
  if (!argv.includes('--dry-run')) writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
