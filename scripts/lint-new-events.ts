#!/usr/bin/env tsx
/**
 * lint-new-events.ts — quality linter for the events a run added.
 *
 * Zod checks shape; this checks the defects the 2026-12 fact-check found in
 * events that were schema-valid: aggregator sources at tier 1-3, news outlets
 * at tier 1, the article URL used as `thumbnail`, `year: "2026"`, the same
 * story filed twice, old news re-filed under today's date, and title figures
 * the source does not contain. Rules and thresholds: `scripts/lib/event-lint.ts`;
 * tier table: `src/lib/source-tiers.ts`.
 *
 * Scope: events present in the working tree and absent (by id, per file) from
 * `--base` (default HEAD) — the nightly finalize state after the matrix
 * artifacts are applied. Each is compared against the tracker's whole event
 * corpus. Deterministic and offline by default; `--fetch` adds page fetches
 * (published date, figures in the article text) and is never used in CI.
 *
 * Usage:
 *   npx tsx scripts/lint-new-events.ts                 # new events vs HEAD
 *   npx tsx scripts/lint-new-events.ts --base origin/main
 *   npx tsx scripts/lint-new-events.ts --all [--tracker <slug>]   # whole corpus, report
 *   npx tsx scripts/lint-new-events.ts --strict        # exit 1 on any error-severity issue
 *   options: --json, --github (workflow annotations per issue),
 *            --fetch, --no-triage, --max-print <n>,
 *            --breaking (a breaking-news run: every new event is high impact, E4-09),
 *            --no-happenings (skip the cross-tracker rule duplicate-happening),
 *            --ingest-out <file> (write the ON-07 duplicate metric as JSON)
 *
 * duplicate-happening is the one rule that looks beyond the tracker: it runs
 * ON-06's matcher over the whole corpus (scripts/ontology/ingest-duplicates.ts,
 * ~3 s) and flags a new event that tells the same fact as another tracker's
 * event without linking it. The count of such events per run is the ON-07
 * metric ("< 2 % of new events"), written to `--ingest-out` for the metrics
 * run file.
 *
 * Exit codes: 0 clean or report-only, 1 errors under --strict, 2 the linter
 * could not run (bad ref, not a git checkout). A broken invocation never
 * reads as "no new events".
 */
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lintEvent, type HappeningMatch, type LintIssue, type RuleId, type SourceText } from './lib/event-lint';
import { formatStats, ingestStats, ontologyPlan, type IngestStats } from './ontology/ingest-duplicates';
import {
  changedEventFiles,
  corpusRefs,
  eventsOfFile,
  fetchSourceTexts,
  loadTrackerCorpus,
  loadTriageTexts,
  newEventIds,
  readAtRef,
  EVENT_FILE,
  GitError,
  type FetchLike,
  type FetchStats,
} from './lib/new-events';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface LintOptions {
  root: string;
  base?: string;
  /** Lint every event instead of the diff. */
  all?: boolean;
  tracker?: string;
  now?: Date;
  /** Use the hourly triage log headlines as offline source text (default true). */
  triage?: boolean;
  fetchImpl?: FetchLike;
  /** The run was a breaking-news run: every new event must meet the high-impact sourcing bar. */
  breaking?: boolean;
  /** Run the cross-tracker rule duplicate-happening (default true; diff mode only). */
  happenings?: boolean;
}

export interface LintReport {
  base: string | null;
  changedFiles: number;
  trackers: number;
  newEvents: number;
  issues: LintIssue[];
  /** New events whose title has figures but no source text was available to check them. */
  figuresUnchecked: number;
  fetch?: FetchStats;
  /** ON-07 duplicate metric over the new events; null when the rule did not run. */
  ingest?: IngestStats | null;
  /** Why the rule could not run, when it failed (the other rules still ran). */
  ingestError?: string;
}

const key = (file: string, id: string) => `${file}\u0000${id}`;

export async function lintRepo(opts: LintOptions): Promise<LintReport> {
  const root = opts.root;
  const now = opts.now ?? new Date();
  const issues: LintIssue[] = [];
  const newKeys = new Set<string>();
  const slugs = new Set<string>();
  let changedFiles = 0;

  if (opts.all) {
    const dir = join(root, 'trackers');
    for (const slug of existsSync(dir) ? readdirSync(dir).sort() : []) {
      if (opts.tracker && slug !== opts.tracker) continue;
      if (existsSync(join(dir, slug, 'data'))) slugs.add(slug);
    }
  } else {
    const base = opts.base ?? 'HEAD';
    const files = changedEventFiles(root, base).filter((f) => !opts.tracker || f.match(EVENT_FILE)?.[1] === opts.tracker);
    changedFiles = files.length;
    for (const file of files) {
      const slug = file.match(EVENT_FILE)![1];
      let current;
      try {
        current = eventsOfFile(JSON.parse(readFileSync(join(root, file), 'utf8')), file);
      } catch (e) {
        issues.push({ rule: 'invalid-file', severity: 'error', tracker: slug, file, id: '-', message: (e as Error).message });
        continue;
      }
      const ids = newEventIds(readAtRef(root, base, file), file, current);
      for (const id of ids) newKeys.add(key(file, id));
      if (ids.size) slugs.add(slug);
    }
  }

  let triage: Map<string, SourceText> | undefined;
  const sourceTexts = (): Map<string, SourceText> => {
    if (!triage) triage = opts.triage === false ? new Map() : loadTriageTexts(root);
    return triage;
  };

  // Pass 1: corpora and the set of events to lint.
  const work = [...slugs].sort().map((slug) => {
    const corpus = loadTrackerCorpus(root, slug);
    const rows = corpusRefs(corpus, (raw) => opts.all === true || newKeys.has(key(raw.file, String(raw.event.id))));
    return { corpus, rows, refs: rows.map((r) => r.ref) };
  });

  let texts: Map<string, SourceText> | undefined;
  let fetchStats: FetchStats | undefined;
  const targets = work.flatMap((w) => w.rows.filter((r) => r.ref.isNew));
  if (targets.length > 0) {
    texts = new Map(sourceTexts());
    if (opts.fetchImpl) {
      const urls = targets.flatMap((t) =>
        (Array.isArray(t.raw.event.sources) ? t.raw.event.sources : [])
          .map((s) => (s as { url?: unknown })?.url)
          .filter((u): u is string => typeof u === 'string'),
      );
      const fetched = await fetchSourceTexts(urls, { fetchImpl: opts.fetchImpl });
      fetchStats = fetched.stats;
      for (const [k, v] of fetched.texts) texts.set(k, { ...texts.get(k), ...v });
    }
  }

  // Cross-tracker: ON-06's matcher over the whole corpus, once. A failure
  // here (no ontology/ in the checkout, a corrupt file) costs this rule only.
  let matches: Map<string, HappeningMatch[]> | undefined;
  let ingest: IngestStats | null = null;
  let ingestError: string | undefined;
  if (!opts.all && opts.happenings !== false && targets.length > 0) {
    try {
      const newTrackerKeys = new Set(targets.map((t) => `${t.ref.tracker}/${t.ref.id}`));
      const r = ingestStats(ontologyPlan(root), newTrackerKeys);
      // Only duplicates no happening will group (a planned grouping is the link: ingest-graph.ts).
      matches = r.unlinked;
      ingest = r.stats;
    } catch (e) {
      ingestError = (e as Error).message;
    }
  } else if (!opts.all && opts.happenings !== false) {
    ingest = { newEvents: 0, duplicates: 0, titleOnly: 0, linked: 0, sharedArticle: 0, duplicateShare: 0, sharedArticleShare: 0, examples: [] };
  }

  let figuresUnchecked = 0;
  for (const w of work) {
    // In diff mode a broken changed file was reported above; an unchanged
    // broken file is not this run's doing.
    if (opts.all) {
      for (const inv of w.corpus.invalid) {
        issues.push({ rule: 'invalid-file', severity: 'error', tracker: w.corpus.slug, file: inv.file, id: '-', message: inv.reason });
      }
    }
    for (const { raw, ref } of w.rows) {
      if (!ref.isNew) continue;
      const result = lintEvent(raw.event, {
        tracker: w.corpus.slug,
        temporal: w.corpus.temporal,
        file: raw.file,
        partitioned: raw.partitionDate !== null,
        self: ref,
        corpus: w.refs,
        now,
        sourceTexts: texts,
        breaking: opts.breaking,
        ...(matches ? { happeningMatches: matches.get(`${w.corpus.slug}/${ref.id}`) ?? [] } : {}),
      });
      issues.push(...result.issues);
      if (!result.figuresChecked) figuresUnchecked++;
    }
  }

  return {
    base: opts.all ? null : (opts.base ?? 'HEAD'),
    changedFiles,
    trackers: slugs.size,
    newEvents: targets.length,
    issues,
    figuresUnchecked,
    fetch: fetchStats,
    ingest,
    ...(ingestError ? { ingestError } : {}),
  };
}

function ghEscape(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function formatReport(report: LintReport, opts: { maxPrint?: number; github?: boolean } = {}): string[] {
  const lines: string[] = [];
  const errors = report.issues.filter((i) => i.severity === 'error');
  const warnings = report.issues.filter((i) => i.severity === 'warning');
  const scope = report.base ? `new vs ${report.base}` : 'whole corpus';
  lines.push(
    `[lint-events] ${scope}: ${report.changedFiles ? `${report.changedFiles} changed event files, ` : ''}${report.newEvents} events in ${report.trackers} trackers — ${errors.length} errors, ${warnings.length} warnings`,
  );
  if (report.issues.length) {
    const byRule = new Map<RuleId, { e: number; w: number }>();
    for (const i of report.issues) {
      const r = byRule.get(i.rule) ?? { e: 0, w: 0 };
      if (i.severity === 'error') r.e++;
      else r.w++;
      byRule.set(i.rule, r);
    }
    lines.push(`[lint-events] by rule: ${[...byRule.entries()].sort((a, b) => b[1].e + b[1].w - (a[1].e + a[1].w)).map(([r, c]) => `${r}=${c.e}E/${c.w}W`).join(' ')}`);
  }
  if (report.figuresUnchecked) lines.push(`[lint-events] ${report.figuresUnchecked} events with title figures had no source text to check against (offline; --fetch to check)`);
  if (report.ingest) lines.push(`[lint-events] ${formatStats(report.ingest, 'ontology (ON-07)')}`);
  if (report.ingestError) lines.push(`[lint-events] duplicate-happening did not run: ${report.ingestError}`);
  if (report.fetch) lines.push(`[lint-events] fetch: ${report.fetch.fetched} fetched, ${report.fetch.failed} failed, ${report.fetch.skipped} skipped`);
  const max = opts.maxPrint ?? 200;
  const ordered = [...errors, ...warnings];
  for (const i of ordered.slice(0, max)) {
    lines.push(`${i.severity === 'error' ? 'ERROR' : 'warn '}  ${i.file}  ${i.id}  [${i.rule}] ${i.message}`);
  }
  if (ordered.length > max) lines.push(`... and ${ordered.length - max} more (--json for all)`);
  if (opts.github) {
    for (const i of ordered.slice(0, max)) {
      lines.push(`::${i.severity === 'error' ? 'error' : 'warning'} file=${i.file},title=${i.rule}::${ghEscape(`${i.id}: ${i.message}`)}`);
    }
  }
  return lines;
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function main(argv: string[], log: (s: string) => void = console.log, root = ROOT): Promise<number> {
  const opts: LintOptions = {
    root,
    base: argValue(argv, '--base') ?? 'HEAD',
    all: argv.includes('--all'),
    tracker: argValue(argv, '--tracker'),
    triage: !argv.includes('--no-triage'),
    fetchImpl: argv.includes('--fetch') ? (globalThis.fetch as unknown as FetchLike) : undefined,
    breaking: argv.includes('--breaking'),
    happenings: !argv.includes('--no-happenings'),
  };
  let report: LintReport;
  try {
    report = await lintRepo(opts);
  } catch (e) {
    if (e instanceof GitError) {
      log(`[lint-events] ERROR: ${e.message}`);
      return 2;
    }
    throw e;
  }
  const ingestOut = argValue(argv, '--ingest-out');
  if (ingestOut && report.ingest) writeFileSync(ingestOut, JSON.stringify(report.ingest, null, 2) + '\n');
  if (argv.includes('--json')) {
    log(JSON.stringify(report, null, 2));
  } else {
    const maxPrint = Number(argValue(argv, '--max-print') ?? 200);
    const github = argv.includes('--github');
    for (const line of formatReport(report, { maxPrint, github })) log(line);
  }
  const errors = report.issues.filter((i) => i.severity === 'error').length;
  return argv.includes('--strict') && errors > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      // exitCode, not exit(): exit() can cut off a large --json write to a pipe.
      process.exitCode = code;
    },
    (e) => {
      console.error(e);
      process.exitCode = 2;
    },
  );
}
