#!/usr/bin/env tsx
/**
 * settle-figures.ts — figures that are figures, and one of each. No model, no
 * network. After whoever writes kpis.json, econ.json or casualties.json:
 *
 *   1. what has one reading is put right (ISO dates, a change that contradicts
 *      its direction, a casualty row that cites a wiki above tier 4);
 *   2. a KPI or economy row a run added or changed that is no figure
 *      (src/lib/figures.ts), or a shared figure that jumped fivefold, goes
 *      back to what it was on --base; a new one is left out;
 *   3. an economy row that measures what a KPI of the same page measures goes
 *      away, giving the KPI its figure when it is the newer;
 *   4. every figure of ontology/figures.json takes, in all its topics, the
 *      newest value with its date and source (scripts/lib/shared-figures.ts).
 *
 * `--tracker` writes that topic's files only: the act jobs run several at a
 * time, and the others take the figure in the next deploy, nightly or KPI run.
 * `--build` is deploy.yml's, before it validates: whatever reached main without
 * passing here is put right for that build, and a row that is no figure is left
 * out of it, so neither two scans that land at once nor one bad card stop the site.
 *
 * Usage: npx tsx scripts/settle-figures.ts [--base HEAD] [--tracker <slug>] [--build] [--dry-run]
 * Exit 0 whatever it finds. GITHUB_OUTPUT gets `set_aside` (one line, for the
 * ops alert) and, with --files-out, the changed files one per line.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { casualtyTier, figureProblem, sameMeasure, tidyFigure } from '../src/lib/figures';
import type { CasualtyRow, EconItem, KpiItem } from '../src/lib/schemas';
import { editRows, type Row } from './lib/rows-file';
import { FIGURE_FILES, FiguresSchema, jumps, memberValue, newest, parseMember, withFigure, type FigureFile, type SharedFigure } from './lib/shared-figures';

export interface Outcome { ref: string; what: 'restored' | 'left-out' | 'standing' | 'one-per-page' | 'shared'; detail: string }

export function loadFigures(root: string): SharedFigure[] {
  const path = join(root, 'ontology/figures.json');
  return existsSync(path) ? FiguresSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).figures : [];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const day = (r: Row): string => String(r.lastUpdated ?? '').slice(0, 10);

class Files {
  private readonly text = new Map<string, string>();
  private readonly edits = new Map<string, Map<string, Row | null>>();
  constructor(private readonly root: string, private readonly base: string | null) {}
  path(tracker: string, file: FigureFile): string { return `trackers/${tracker}/data/${file}.json`; }
  private read(rel: string): Row[] {
    if (!this.text.has(rel)) this.text.set(rel, existsSync(join(this.root, rel)) ? readFileSync(join(this.root, rel), 'utf8') : '[]');
    try {
      const v = JSON.parse(this.text.get(rel)!);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  rows(tracker: string, file: FigureFile): Row[] {
    const edits = this.edits.get(this.path(tracker, file));
    return this.read(this.path(tracker, file)).flatMap((r) => {
      const e = edits?.get(String(r.id));
      return e === undefined ? [r] : e === null ? [] : [e];
    });
  }
  atBase(tracker: string, file: FigureFile): Map<string, Row> {
    if (this.base === null) return new Map();
    try {
      const v = JSON.parse(execFileSync('git', ['show', `${this.base}:${this.path(tracker, file)}`], { cwd: this.root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }));
      return new Map((Array.isArray(v) ? v : []).map((r: Row) => [String(r.id), r]));
    } catch {
      return new Map();
    }
  }
  set(tracker: string, file: FigureFile, id: string, row: Row | null): void {
    const rel = this.path(tracker, file);
    (this.edits.get(rel) ?? this.edits.set(rel, new Map()).get(rel)!).set(id, row);
  }
  write(dryRun: boolean): string[] {
    const changed: string[] = [];
    for (const [rel, edits] of this.edits) {
      const before = this.text.get(rel)!;
      const after = editRows(before, edits);
      if (after === before) continue;
      if (!dryRun) writeFileSync(join(this.root, rel), after);
      changed.push(rel);
    }
    return changed.sort();
  }
}

function settleTracker(files: Files, tracker: string, sharedRefs: ReadonlySet<string>, out: Outcome[]): void {
  for (const file of ['kpis', 'econ'] as const) {
    let base: Map<string, Row> | undefined;
    for (const row of files.rows(tracker, file)) {
      const id = String(row.id ?? '');
      const label = String(row.label ?? '');
      if (!id || typeof row.value !== 'string') continue; // Zod's to report
      const ref = `${tracker}/${file}/${id}`;
      const tidy = tidyFigure(row as unknown as KpiItem & EconItem) as unknown as Row;
      // Only a figure is worth going back to.
      const old = () => {
        const b = (base ??= files.atBase(tracker, file)).get(id);
        return b && typeof b.value === 'string' && !figureProblem(tidyFigure(b as unknown as KpiItem)) ? b : undefined;
      };
      const problem = figureProblem(tidy as unknown as KpiItem)
        ?? (sharedRefs.has(ref) && old() && jumps(String(old()!.value), row.value) ? `"${row.value}" is over five times (or under a fifth of) "${old()!.value}"` : null);
      if (!problem) {
        if (!same(tidy, row)) files.set(tracker, file, id, tidy);
        continue;
      }
      const before = old();
      if (!before && base?.has(id)) out.push({ ref, what: 'standing', detail: `${label}: ${problem}` });
      else {
        files.set(tracker, file, id, before ?? null);
        out.push({ ref, what: before ? 'restored' : 'left-out', detail: `${label}: ${problem}` });
      }
    }
  }
  for (const row of files.rows(tracker, 'casualties')) {
    const tier = casualtyTier({ source: String(row.source ?? ''), tier: row.tier as CasualtyRow['tier'] });
    if (tier !== row.tier) files.set(tracker, 'casualties', String(row.id), { ...row, tier });
  }
  for (const econ of files.rows(tracker, 'econ')) {
    const kpi = files.rows(tracker, 'kpis').find((k) => sameMeasure(k as never, econ as never));
    if (!kpi || sharedRefs.has(`${tracker}/econ/${String(econ.id)}`)) continue;
    if (!kpi.static && !kpi.dayCounter && day(econ) > day(kpi)) {
      const m = (file: FigureFile, r: Row) => ({ member: parseMember(`${tracker}/${file}/${String(r.id)}`), row: r });
      files.set(tracker, 'kpis', String(kpi.id), withFigure(m('econ', econ), m('kpis', kpi)));
    }
    files.set(tracker, 'econ', String(econ.id), null);
    out.push({ ref: `${tracker}/econ/${String(econ.id)}`, what: 'one-per-page', detail: `${String(econ.label)} is the KPI ${String(kpi.id)}` });
  }
}

export function settle(root: string, opts: { base: string | null; tracker?: string; dryRun?: boolean }): { outcomes: Outcome[]; files: string[] } {
  const figures = loadFigures(root);
  const files = new Files(root, opts.base);
  const outcomes: Outcome[] = [];
  const refs = new Set(figures.flatMap((f) => f.members));
  for (const tracker of opts.tracker ? [opts.tracker] : readdirSync(join(root, 'trackers')).sort()) settleTracker(files, tracker, refs, outcomes);
  // Who is newest is read before anything is copied: a casualty row that takes a new death toll takes its date too, and its injured are no newer for that.
  const chosen = figures.map((figure) => {
    const members = figure.members.map(parseMember).flatMap((member) => {
      const row = files.rows(member.tracker, member.file).find((r) => r.id === member.id);
      return row && memberValue(member, row) ? [{ member, row }] : [];
    });
    return { figure, members, from: members.length > 1 ? newest(members) : undefined };
  });
  for (const { figure, members, from } of chosen) {
    if (!from) continue;
    for (const { member } of members) {
      if (opts.tracker && member.tracker !== opts.tracker) continue;
      const to = { member, row: files.rows(member.tracker, member.file).find((r) => r.id === member.id)! };
      const next = member === from.member ? to.row : withFigure(from, to);
      if (next === to.row) continue;
      files.set(to.member.tracker, to.member.file, to.member.id, next);
      outcomes.push({ ref: to.member.ref, what: 'shared', detail: `${figure.id}: ${memberValue(to.member, to.row)} → ${memberValue(to.member, next)} (${from.member.ref}, ${day(from.row)})` });
    }
  }
  return { outcomes, files: files.write(!!opts.dryRun) };
}

export function main(argv: string[], root = process.cwd()): number {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker)) {
    console.error('[figures] invalid --tracker');
    return 2;
  }
  const { outcomes, files } = settle(root, { base: argv.includes('--build') ? null : arg('--base') ?? 'HEAD', tracker, dryRun: argv.includes('--dry-run') });
  for (const o of outcomes) console.log(`${o.what === 'shared' || o.what === 'one-per-page' ? '' : `::warning title=Figure ${o.what}::`}${o.ref}: ${o.detail.replace(/\s+/g, ' ')}`);
  const count = (w: Outcome['what']) => outcomes.filter((o) => o.what === w).length;
  console.log(`[figures] ${count('restored')} restored, ${count('left-out')} left out, ${count('one-per-page')} repeated on their page, ${count('shared')} brought up to date from another topic, ${count('standing')} already published need a person; ${files.length} file(s)`);
  if (arg('--files-out')) appendFileSync(arg('--files-out')!, files.map((f) => f + '\n').join(''));
  if (process.env.GITHUB_OUTPUT) {
    const aside = outcomes.filter((o) => o.what === 'restored' || o.what === 'left-out').map((o) => `${o.ref} (${o.what})`).join(', ').replace(/[^\w ,()/.-]/g, '').slice(0, 400);
    appendFileSync(process.env.GITHUB_OUTPUT, `set_aside=${aside}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
