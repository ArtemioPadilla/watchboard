#!/usr/bin/env tsx
/**
 * settle-casualty-rows.ts — a casualty row a run added or changed goes back
 * to what it was when it contradicts its own tracker (scripts/lib/death-rows.ts).
 *
 * Rows already on --base are only reported (the monitor in
 * check-kpi-contradictions.ts lists them too): this script never rewrites
 * data nobody touched. A new row that contradicts is left out.
 *
 * Usage: npx tsx scripts/settle-casualty-rows.ts [--base HEAD] [--tracker <slug>] [--dry-run]
 * Exit 0: a wrong row must not cost the run its other data. GITHUB_OUTPUT
 * gets `set_aside` (one line for the ops alert, empty when nothing was).
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rowProblem, type DeathRow, type KpiRow, type RowProblem } from './lib/death-rows';

const read = <T>(path: string): T[] => {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

function atBase(root: string, base: string, rel: string): DeathRow[] {
  try {
    const v = JSON.parse(execFileSync('git', ['show', `${base}:${rel}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function settle(root: string, opts: { base: string; tracker?: string; dryRun?: boolean }): { setAside: RowProblem[]; standing: RowProblem[] } {
  const setAside: RowProblem[] = [];
  const standing: RowProblem[] = [];
  for (const slug of opts.tracker ? [opts.tracker] : readdirSync(join(root, 'trackers')).sort()) {
    const rel = `trackers/${slug}/data/casualties.json`;
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    const rows = read<DeathRow>(path);
    const kpis = read<KpiRow>(join(root, `trackers/${slug}/data/kpis.json`));
    const problems = new Map(rows.map((r) => [r, rowProblem(slug, r, kpis)] as const).filter((x): x is readonly [DeathRow, RowProblem] => x[1] !== null));
    if (!problems.size) continue;
    const before = new Map(atBase(root, opts.base, rel).map((r) => [r.id, r]));
    const out = rows.flatMap((r) => {
      const p = problems.get(r);
      if (!p) return [r];
      const old = before.get(r.id);
      if (old && JSON.stringify(old) === JSON.stringify(r)) {
        standing.push(p);
        return [r];
      }
      setAside.push(p);
      return old ? [old] : [];
    });
    if (!opts.dryRun && setAside.some((p) => p.tracker === slug)) {
      writeFileSync(path, JSON.stringify(out, null, 2) + (text.endsWith('\n') ? '\n' : ''));
    }
  }
  return { setAside, standing };
}

const line = (p: RowProblem) => `${p.tracker}: "${p.category}" = ${p.killed}, but ${p.evidence}`;

export function main(argv: string[], root = process.cwd()): number {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker)) {
    console.error('[casualty-rows] invalid --tracker');
    return 2;
  }
  const r = settle(root, { base: arg('--base') ?? 'HEAD', tracker, dryRun: argv.includes('--dry-run') });
  for (const p of r.setAside) console.log(`::warning title=Casualty row set aside::${line(p)}`);
  for (const p of r.standing) console.log(`::warning title=Casualty row contradicts its tracker::${line(p)}`);
  console.log(`[casualty-rows] ${r.setAside.length} new or changed row(s) set aside, ${r.standing.length} already published need a person`);
  if (process.env.GITHUB_OUTPUT) {
    // Labels come from the model: one line, no control characters.
    const msg = r.setAside.map((p) => `${p.tracker}/${p.rowId} (${p.kind})`).join(', ').replace(/[^\w ,()/.-]/g, '').slice(0, 400);
    appendFileSync(process.env.GITHUB_OUTPUT, `set_aside=${msg}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY && r.setAside.length + r.standing.length) {
    const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Casualty rows that contradict their tracker\n\n| row | what happened |\n|---|---|\n${[...r.setAside.map((p) => `| ${cell(line(p))} | set aside |`), ...r.standing.map((p) => `| ${cell(line(p))} | already published |`)].join('\n')}\n\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
