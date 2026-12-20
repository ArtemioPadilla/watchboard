#!/usr/bin/env tsx
/**
 * check-bullets.ts — the post-agent check of the living story summaries
 * (W10, rules in src/lib/coverage/bullets.ts). Runs after the nightly and
 * hourly-scan agents, before their data is committed:
 *
 *   npx tsx scripts/coverage/check-bullets.ts --tracker <slug> --pipeline hourly-scan
 *   npx tsx scripts/coverage/check-bullets.ts --changed --pipeline nightly
 *
 * `--changed` checks every tracker whose summary file differs from `--base`
 * (default HEAD). Committed bullets the agent edited are put back, new ones
 * are checked and stamped, refused ones are dropped and listed in the step
 * summary. Never fails the job: a refused bullet costs the bullet, not the
 * run. `--source-text <file>` (JSON object url → text) lets the figure check
 * also accept figures from source pages the run read.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSummary, emptySummary, SummaryFileSchema, type EventContext, type SummaryFile } from '../../src/lib/coverage/bullets';
import { loadAllCoverage, storyKey, summaryPath } from '../../src/lib/coverage/coverage-node';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const opt = (flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const PIPELINE = opt('--pipeline') ?? 'manual';
const BASE = opt('--base') ?? 'HEAD';

function committed(slug: string): SummaryFile {
  const r = spawnSync('git', ['show', `${BASE}:${summaryPath(slug)}`], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return emptySummary();
  try { return SummaryFileSchema.parse(JSON.parse(r.stdout)); } catch { return emptySummary(); }
}

export function trackerEvents(root: string, slug: string): Map<string, EventContext> {
  const out = new Map<string, EventContext>();
  const dir = path.join(root, 'trackers', slug, 'data/events');
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) continue;
    try {
      for (const e of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { id?: string; title?: string; detail?: string; sources?: { url?: string }[] }[]) {
        if (!e?.id || !e.title) continue;
        const story = loadAllCoverage(root).get(storyKey(slug, e.id));
        const coverage = (story?.items ?? []).filter((i) => i.url).map((i) => ({ url: i.url as string, headline: i.headline }));
        out.set(e.id, { title: e.title, detail: e.detail, sources: (e.sources ?? []).map((s) => s.url).filter((u): u is string => !!u), ...(coverage.length ? { coverage } : {}) });
      }
    } catch { /* a broken partition is the validator's to report */ }
  }
  return out;
}

function changedSlugs(): string[] {
  const r = spawnSync('git', ['--literal-pathspecs', 'status', '--porcelain=v1', '-uall', '--', 'trackers'], { cwd: ROOT, encoding: 'utf8' });
  const slugs = new Set<string>();
  for (const line of r.stdout.split('\n')) {
    const m = line.slice(3).match(/^trackers\/([^/]+)\/data\/coverage\/summary\.json$/);
    if (m) slugs.add(m[1]);
  }
  return [...slugs].sort();
}

function main(): void {
  const slugs = args.includes('--changed') ? changedSlugs() : [opt('--tracker')].filter((x): x is string => !!x);
  const sourceText = opt('--source-text') && fs.existsSync(opt('--source-text')!) ? new Map(Object.entries(JSON.parse(fs.readFileSync(opt('--source-text')!, 'utf8')) as Record<string, string>)) : undefined;
  const lines: string[] = [];
  for (const slug of slugs) {
    const file = path.join(ROOT, summaryPath(slug));
    if (!fs.existsSync(file)) continue;
    let after: unknown;
    try { after = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { after = {}; lines.push(`| ${slug} | — | file was not JSON: committed version restored |`); }
    const before = committed(slug);
    const res = checkSummary(before, after, { events: trackerEvents(ROOT, slug), sourceText, now: new Date().toISOString(), pipeline: PIPELINE });
    const empty = !Object.keys(res.file.events).length;
    if (empty && !Object.keys(before.events).length) fs.unlinkSync(file);
    else fs.writeFileSync(file, JSON.stringify(res.file, null, 1) + '\n');
    console.log(`${slug}: ${res.accepted.length} accepted, ${res.rejected.length} refused, ${res.restored} committed bullet(s) restored`);
    for (const r of res.rejected) {
      console.log(`  refused (${r.eventId}): ${r.reason} — ${r.text.slice(0, 120)}`);
      lines.push(`| ${slug} | ${r.eventId} | refused: ${r.reason} |`);
    }
    for (const a of res.accepted) lines.push(`| ${slug} | ${a.eventId} | added ${a.bullet.id}${a.bullet.supersededBy ? '' : ''} |`);
    if (res.restored) lines.push(`| ${slug} | — | ${res.restored} committed bullet(s) restored |`);
  }
  if (process.env.GITHUB_STEP_SUMMARY && lines.length) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Story summaries\n\n| Tracker | Event | Result |\n|---|---|---|\n${lines.join('\n')}\n`);
  }
}

main();
