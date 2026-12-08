#!/usr/bin/env tsx
/**
 * Remove duplicate event IDs inside each tracker (timeline.json + events/*.json).
 *
 * Usage:
 *   tsx scripts/dedupe-event-ids.ts                    # fix every tracker
 *   tsx scripts/dedupe-event-ids.ts --dry-run          # report only, write nothing
 *   tsx scripts/dedupe-event-ids.ts --tracker <slug>   # one tracker
 *   tsx scripts/dedupe-event-ids.ts --json             # machine-readable report
 *
 * Two copies that are the same event (same title, or dates within ±2 days, or
 * same year when one copy has only a year) are merged: the copy with a
 * day-level date in a daily partition keeps its place, text comes from the
 * richer copy, sources and media are unioned. Copies that are different events
 * keep their content and the later one gets a new ID (`<id>-<YYYY-MM-DD>`, or
 * `<id>-2`…). Only the touched events are rewritten; every other byte of each
 * file stays as it was. Re-running on clean data changes nothing.
 *
 * `npm run validate-data` fails on any duplicate this script would fix.
 */
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, collectEvents, planDedupe, type DedupeAction } from './lib/event-ids.js';

export interface TrackerReport {
  tracker: string;
  merged: number;
  renamed: number;
  files: string[];
  actions: { type: DedupeAction['type']; id: string; detail: string }[];
}

export function dedupeTrackers(trackersDir: string, opts: { dryRun?: boolean; only?: string } = {}): TrackerReport[] {
  const reports: TrackerReport[] = [];
  const slugs = fs
    .readdirSync(trackersDir)
    .filter((s) => (!opts.only || s === opts.only) && fs.statSync(path.join(trackersDir, s)).isDirectory())
    .sort();
  for (const slug of slugs) {
    const dataDir = path.join(trackersDir, slug, 'data');
    if (!fs.existsSync(dataDir)) continue;
    const plan = planDedupe(collectEvents(dataDir));
    if (plan.actions.length === 0) continue;
    const files = applyPlan(dataDir, plan, { dryRun: opts.dryRun });
    reports.push({
      tracker: slug,
      merged: plan.actions.filter((a) => a.type === 'merge').length,
      renamed: plan.actions.filter((a) => a.type === 'rename').length,
      files,
      actions: plan.actions.map((a) =>
        a.type === 'merge'
          ? { type: a.type, id: a.keep.event.id, detail: `kept ${a.keep.file}, removed ${a.remove.file} (id "${a.remove.event.id}")` }
          : { type: a.type, id: a.from, detail: `${a.occurrence.file}: "${a.from}" -> "${a.to}"` },
      ),
    });
  }
  return reports;
}

function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const json = argv.includes('--json');
  const t = argv.indexOf('--tracker');
  const only = t >= 0 ? argv[t + 1] : undefined;
  const trackersDir = path.resolve('trackers');

  const reports = dedupeTrackers(trackersDir, { dryRun, only });
  if (json) {
    console.log(JSON.stringify({ dryRun, reports }, null, 2));
    return;
  }
  for (const r of reports) {
    console.log(`${r.tracker}: ${r.merged} merged, ${r.renamed} renamed, ${r.files.length} file(s)`);
    for (const a of r.actions) console.log(`  ${a.type.padEnd(6)} ${a.id} — ${a.detail}`);
  }
  const merged = reports.reduce((n, r) => n + r.merged, 0);
  const renamed = reports.reduce((n, r) => n + r.renamed, 0);
  const files = reports.reduce((n, r) => n + r.files.length, 0);
  console.log(
    `${dryRun ? '[dry-run] would change' : 'Changed'}: ${reports.length} tracker(s), ${merged} merged, ${renamed} renamed, ${files} file(s)`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) main();
