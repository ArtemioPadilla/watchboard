#!/usr/bin/env tsx
/**
 * nightly-run-report.ts — what each nightly agent actually did (AI-02 / R6).
 *
 * Before this, the nightly's only record of a run was the agent's prose. The
 * 2026-12 audit had to download 580 job logs and regex them to learn that the
 * median run made 2 web searches in 7 of 30 turns, and that 57% added nothing
 * (docs/reviews/2026-12/audits/prompts-ia.md §2). Nothing could gate on it or
 * even notice it.
 *
 * Two subcommands:
 *
 *   build      — in each matrix job, after the Claude step. Combines three
 *                views of the run: what the agent reports (the action's
 *                --json-schema `structured_output`), what it did (WebSearch /
 *                WebFetch / sub-agent tool calls counted in the action's
 *                execution file) and what changed (git, against HEAD). Writes
 *                one report JSON per tracker. With --write-update-log it also
 *                records this run's changed sections in update-log.json, which
 *                the agent is no longer asked to write.
 *
 *   summarize  — in finalize. Validates every report against ReportSchema,
 *                flags missing ones, writes a per-tracker table plus medians to
 *                the step summary, warns when the research minimum was not
 *                met, and writes the aggregate for the metrics run file.
 *                Exit 1 when a report is missing or invalid (the step is
 *                non-blocking; red means "the measurement failed").
 *
 * Usage:
 *   NIGHTLY_STRUCTURED_OUTPUT='{"searches":6,...}' npx tsx scripts/nightly-run-report.ts build \
 *     --slug iran-conflict --out /tmp/run-report [--execution-file f.json] [--outcome success] \
 *     [--now ISO] [--write-update-log]
 *   npx tsx scripts/nightly-run-report.ts summarize --dir /tmp/run-reports --slugs "a b c" \
 *     [--summary-file $GITHUB_STEP_SUMMARY] [--metrics-out /tmp/nightly-research.json] \
 *     [--ingest /tmp/ingest-duplicates.json]
 *
 * `--ingest` adds the ON-07 line: how many of the night's new events tell a
 * fact another tracker already told (lint-new-events.ts --ingest-out), with a
 * warning at TARGET_DUPLICATE_SHARE or more. The same block goes to the
 * metrics run file as `ingest` ("Collect metrics" in update-data.yml).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { realChanges, type ChangedFile } from './lib/run-meta';
import { structuredOutputFromExecution } from './ci/structured-output';

/** The research floor the prompt asks for (STEP 2), per tracker. */
export const MIN_SEARCHES = 6;
export const MIN_FETCHES = 3;
/** Fleet-level targets from the review (AI-02 "Hecho cuando"). */
export const TARGET_MEDIAN_SEARCHES = 4;
export const MAX_QUIET_LIVE_RATIO = 0.3;
/** Ontology plan ON-07: fewer than 2 % of new events may retell another tracker's fact. */
export const TARGET_DUPLICATE_SHARE = 0.02;

/** The ON-07 block lint-new-events.ts writes with --ingest-out (scripts/ontology/ingest-duplicates.ts). */
export const IngestBlockSchema = z.object({
  newEvents: z.number().int().nonnegative(),
  duplicates: z.number().int().nonnegative(),
  titleOnly: z.number().int().nonnegative(),
  linked: z.number().int().nonnegative(),
  sharedArticle: z.number().int().nonnegative(),
  duplicateShare: z.number(),
  sharedArticleShare: z.number(),
  examples: z.array(z.object({ event: z.string(), other: z.string(), rule: z.string() })),
});
export type IngestBlock = z.infer<typeof IngestBlockSchema>;

const ids = z.array(z.string());

/** What the agent says it did: the --json-schema payload. */
export const ReportedSchema = z.object({
  searches: z.number().int().nonnegative(),
  fetches: z.number().int().nonnegative().optional(),
  eventIds: ids,
  kpisUpdated: ids,
  kpisVerified: ids.optional(),
  kpisUnverified: ids.optional(),
  sections: ids,
  quietReason: z.string().optional(),
});
export type Reported = z.infer<typeof ReportedSchema>;

export const ReportSchema = z.object({
  slug: z.string(),
  temporal: z.enum(['live', 'historical']),
  /** Outcome of the Claude step: success | failure | skipped | cancelled. */
  outcome: z.string(),
  measured: z.object({
    searches: z.number().int().nullable(),
    fetches: z.number().int().nullable(),
    turns: z.number().int().nullable(),
    subagents: z.number().int().nullable(),
  }),
  /** null when the agent returned no (valid) structured output. */
  reported: ReportedSchema.nullable(),
  reportedError: z.string().optional(),
  changes: z.object({
    /** Data files with a real change, relative to the tracker dir. */
    files: ids,
    sections: ids,
    newEventIds: ids,
    kpisChanged: ids,
  }),
  /** No real data change at all. */
  quiet: z.boolean(),
});
export type Report = z.infer<typeof ReportSchema>;

// ── build ────────────────────────────────────────────────────────────────

export interface ToolCounts {
  searches: number;
  fetches: number;
  subagents: number;
  turns: number | null;
}

/**
 * Count tool calls in claude-code-action's execution file: a JSON array (or
 * JSON lines) of SDK messages. Returns null when the file is absent or holds
 * no message we recognise, so "not measured" never reads as "zero searches".
 */
export function countToolCalls(raw: string | null): ToolCounts | null {
  if (!raw || !raw.trim()) return null;
  let messages: unknown[] = [];
  try {
    const parsed = JSON.parse(raw);
    messages = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { messages.push(JSON.parse(line)); } catch { /* skip */ }
    }
  }
  let seen = 0;
  const counts: ToolCounts = { searches: 0, fetches: 0, subagents: 0, turns: null };
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const msg = m as { type?: string; num_turns?: number; message?: { content?: unknown } };
    if (msg.type === 'result' && typeof msg.num_turns === 'number') counts.turns = msg.num_turns;
    if (msg.type !== 'assistant') continue;
    seen++;
    const content = Array.isArray(msg.message?.content) ? (msg.message!.content as unknown[]) : [];
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as { type?: string; name?: string };
      if (b.type !== 'tool_use' && b.type !== 'server_tool_use') continue;
      if (b.name === 'WebSearch' || b.name === 'web_search') counts.searches++;
      else if (b.name === 'WebFetch' || b.name === 'web_fetch') counts.fetches++;
      else if (b.name === 'Task' || b.name === 'Agent') counts.subagents++;
    }
  }
  return seen > 0 || counts.turns !== null ? counts : null;
}

/** Parse the action's structured_output; never throws. */
export function parseReported(raw: string | undefined): { reported: Reported | null; error?: string } {
  if (!raw || !raw.trim()) return { reported: null, error: 'no structured output' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { reported: null, error: 'structured output is not JSON' };
  }
  const r = ReportedSchema.safeParse(json);
  if (!r.success) {
    const e = r.error.issues[0];
    return { reported: null, error: `structured output invalid: ${e.path.join('.') || '(root)'} ${e.message}` };
  }
  return { reported: r.data };
}

/** `data/events/2026-12-05.json` → `events`; `data/map-points.json` → `map-points`. */
export function sectionOf(relPath: string): string | null {
  const parts = relPath.split('/');
  if (parts[0] !== 'data') return null;
  if (parts[1] === 'events') return 'events';
  if (parts.length === 2 && parts[1].endsWith('.json')) return parts[1].slice(0, -'.json'.length);
  return null;
}

function eventIdsOf(raw: string | null, relPath: string): Set<string> {
  const out = new Set<string>();
  if (raw === null) return out;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return out; }
  const events: unknown[] = relPath.endsWith('timeline.json')
    ? (Array.isArray(json) ? json : []).flatMap((era) =>
        era && typeof era === 'object' && Array.isArray((era as { events?: unknown }).events)
          ? (era as { events: unknown[] }).events
          : [])
    : (Array.isArray(json) ? json : [json]);
  for (const e of events) {
    if (e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string') out.add((e as { id: string }).id);
  }
  return out;
}

function kpisById(raw: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (raw === null) return out;
  try {
    const json = JSON.parse(raw);
    for (const k of Array.isArray(json) ? json : []) {
      if (k && typeof k === 'object' && typeof k.id === 'string') out.set(k.id, JSON.stringify(k));
    }
  } catch { /* unparseable: no KPIs */ }
  return out;
}

/** What changed, from the before/after contents of the tracker's files. */
export function describeChanges(files: ChangedFile[]): Report['changes'] {
  const real = realChanges(files);
  const realSet = new Set(real);
  const sections = [...new Set(real.map(sectionOf).filter((s): s is string => !!s))].sort();
  const newEventIds: string[] = [];
  const kpisChanged: string[] = [];
  for (const f of files) {
    if (!realSet.has(f.path)) continue;
    if (sectionOf(f.path) === 'events' || f.path === 'data/timeline.json') {
      const before = eventIdsOf(f.before, f.path);
      for (const id of eventIdsOf(f.after, f.path)) if (!before.has(id)) newEventIds.push(id);
    }
    if (f.path === 'data/kpis.json') {
      const before = kpisById(f.before);
      for (const [id, k] of kpisById(f.after)) if (before.get(id) !== k) kpisChanged.push(id);
    }
  }
  return { files: real, sections, newEventIds: [...new Set(newEventIds)].sort(), kpisChanged: kpisChanged.sort() };
}

export interface BuildInput {
  slug: string;
  temporal: 'live' | 'historical';
  outcome: string;
  structuredOutput?: string;
  executionFile?: string | null;
  files: ChangedFile[];
}

export function buildReport(input: BuildInput): Report {
  const tools = countToolCalls(input.executionFile ?? null);
  // claude-code-action drops `structured_output` when a finished session used
  // more turns than --max-turns; the execution file still has the report
  // (#642). It is a claim either way: `changes` below is what git says.
  const { reported, error } = parseReported(input.structuredOutput?.trim() || structuredOutputFromExecution(input.executionFile) || undefined);
  const changes = describeChanges(input.files);
  return {
    slug: input.slug,
    temporal: input.temporal,
    outcome: input.outcome,
    measured: {
      searches: tools?.searches ?? null,
      fetches: tools?.fetches ?? null,
      turns: tools?.turns ?? null,
      subagents: tools?.subagents ?? null,
    },
    reported,
    ...(error ? { reportedError: error } : {}),
    changes,
    quiet: changes.files.length === 0,
  };
}

/**
 * update-log.json `sections` for this run: one entry per section with a real
 * change. Replaces the previous run's entries, because the adaptive-frequency
 * step in finalize reads `sections` as "what the last nightly run changed".
 */
export function sectionsForLog(changes: Report['changes'], now: string): Record<string, { lastRun: string; status: 'updated' }> {
  return Object.fromEntries(changes.sections.map((s) => [s, { lastRun: now, status: 'updated' as const }]));
}

// ── summarize ────────────────────────────────────────────────────────────

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Measured count when the execution file was readable, else the agent's own. */
export function searchesOf(r: Report): number | null {
  return r.measured.searches ?? r.reported?.searches ?? null;
}
export function fetchesOf(r: Report): number | null {
  return r.measured.fetches ?? r.reported?.fetches ?? null;
}

export interface Aggregate {
  trackers: number;
  reportsMissing: number;
  medianSearches: number | null;
  medianFetches: number | null;
  eventsAdded: number;
  kpisUpdated: number;
  quietLive: number;
  liveTrackers: number;
}

export interface Summary {
  aggregate: Aggregate;
  invalid: string[];
  missing: string[];
  warnings: string[];
  markdown: string;
}

export function summarize(raw: Array<{ name: string; json: unknown }>, expectedSlugs: string[], ingest?: IngestBlock | null): Summary {
  const reports: Report[] = [];
  const invalid: string[] = [];
  for (const { name, json } of raw) {
    const r = ReportSchema.safeParse(json);
    if (r.success) reports.push(r.data);
    else invalid.push(`${name}: ${r.error.issues[0].path.join('.')} ${r.error.issues[0].message}`);
  }
  reports.sort((a, b) => a.slug.localeCompare(b.slug));
  const have = new Set(reports.map((r) => r.slug));
  const missing = expectedSlugs.filter((s) => !have.has(s));

  const searchCounts = reports.map(searchesOf).filter((n): n is number => n !== null);
  const fetchCounts = reports.map(fetchesOf).filter((n): n is number => n !== null);
  const live = reports.filter((r) => r.temporal === 'live');
  const quietLive = live.filter((r) => r.quiet).length;
  const aggregate: Aggregate = {
    trackers: reports.length,
    reportsMissing: missing.length,
    medianSearches: median(searchCounts),
    medianFetches: median(fetchCounts),
    eventsAdded: reports.reduce((n, r) => n + r.changes.newEventIds.length, 0),
    kpisUpdated: reports.reduce((n, r) => n + r.changes.kpisChanged.length, 0),
    quietLive,
    liveTrackers: live.length,
  };

  const warnings: string[] = [];
  if (aggregate.medianSearches !== null && aggregate.medianSearches < TARGET_MEDIAN_SEARCHES) {
    warnings.push(`Median web searches per tracker is ${aggregate.medianSearches} (target >= ${TARGET_MEDIAN_SEARCHES}).`);
  }
  if (live.length > 0 && quietLive / live.length > MAX_QUIET_LIVE_RATIO) {
    warnings.push(
      `${quietLive}/${live.length} live trackers (${Math.round((quietLive / live.length) * 100)}%) changed no data (target < ${Math.round(MAX_QUIET_LIVE_RATIO * 100)}%).`,
    );
  }
  const underResearched = reports.filter((r) => r.outcome === 'success' && (searchesOf(r) ?? 0) < MIN_SEARCHES).map((r) => r.slug);
  if (underResearched.length) {
    warnings.push(`Below the research minimum of ${MIN_SEARCHES} searches: ${underResearched.join(', ')}.`);
  }
  const delegated = reports.filter((r) => (r.measured.subagents ?? 0) > 0).map((r) => r.slug);
  if (delegated.length) warnings.push(`Used sub-agents despite the prompt: ${delegated.join(', ')}.`);
  const failed = reports.filter((r) => r.outcome !== 'success').map((r) => `${r.slug} (${r.outcome})`);
  if (failed.length) warnings.push(`Claude step did not succeed: ${failed.join(', ')}.`);
  const noStructured = reports.filter((r) => r.outcome === 'success' && !r.reported).map((r) => r.slug);
  if (noStructured.length) warnings.push(`No valid structured output: ${noStructured.join(', ')}.`);
  // The agent's own claims against git: an event it lists that is not in the
  // data, or data it changed without saying so, means the report is unreliable.
  if (ingest && ingest.newEvents > 0 && ingest.duplicateShare >= TARGET_DUPLICATE_SHARE) {
    warnings.push(
      `${ingest.duplicates}/${ingest.newEvents} new events (${(ingest.duplicateShare * 100).toFixed(1)} %) retell a fact another tracker already has (target < ${TARGET_DUPLICATE_SHARE * 100} %, ON-07); see duplicate-happening in the new-event lint.`,
    );
  }
  const mismatched = reports.filter((r) => r.reported && r.reported.eventIds.some((id) => !r.changes.newEventIds.includes(id))).map((r) => r.slug);
  if (mismatched.length) warnings.push(`Reported event ids not found among the new events: ${mismatched.join(', ')}.`);

  const fmt = (n: number | null) => (n === null ? '—' : String(n));
  const lines: string[] = [
    '### Nightly research report',
    '',
    `${reports.length} report(s) for ${expectedSlugs.length} tracker(s)` +
      (missing.length ? `; **missing: ${missing.join(', ')}**` : '') +
      (invalid.length ? `; **invalid: ${invalid.length}**` : '') + '.',
    '',
    `- Median searches: **${fmt(aggregate.medianSearches)}** (target ≥ ${TARGET_MEDIAN_SEARCHES}; minimum per tracker ${MIN_SEARCHES})`,
    `- Median fetches: **${fmt(aggregate.medianFetches)}** (minimum per tracker ${MIN_FETCHES})`,
    `- Quiet live trackers: **${quietLive}/${live.length}** (target < ${Math.round(MAX_QUIET_LIVE_RATIO * 100)}%)`,
    `- New events: **${aggregate.eventsAdded}** · KPIs changed: **${aggregate.kpisUpdated}**`,
    ...(ingest
      ? [
          `- Cross-tracker duplicates (ON-07): **${ingest.duplicates}/${ingest.newEvents}** (${(ingest.duplicateShare * 100).toFixed(1)} %, target < ${TARGET_DUPLICATE_SHARE * 100} %; ${ingest.titleOnly} by title only) · linked to the other tracker's event: **${ingest.linked}** · sharing an article with another tracker: ${ingest.sharedArticle}`,
        ]
      : []),
    '',
    'Searches and fetches are counted from the agent\'s tool calls when the execution log was readable, otherwise taken from its own report (marked *).',
    '',
    '| Tracker | Mode | Claude | Searches | Fetches | Turns | New events | KPIs changed | KPIs not found | Sections changed | Quiet |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of reports) {
    const star = (m: number | null, v: number | null) => (m === null && v !== null ? `${v}*` : fmt(v));
    lines.push(
      `| ${r.slug} | ${r.temporal} | ${r.outcome} | ${star(r.measured.searches, searchesOf(r))} | ` +
        `${star(r.measured.fetches, fetchesOf(r))} | ${fmt(r.measured.turns)} | ${r.changes.newEventIds.length} | ` +
        `${r.changes.kpisChanged.length} | ${r.reported?.kpisUnverified?.length ?? '—'} | ` +
        `${r.changes.sections.join(', ') || '—'} | ${r.quiet ? 'yes' : ''} |`,
    );
  }
  if (warnings.length) lines.push('', '**Warnings**', '', ...warnings.map((w) => `- ${w}`));
  if (invalid.length) lines.push('', '**Invalid reports**', '', ...invalid.map((w) => `- ${w}`));

  return { aggregate, invalid, missing, warnings, markdown: lines.join('\n') + '\n' };
}

// ── CLI ──────────────────────────────────────────────────────────────────

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : undefined;
}

function gitFiles(trackerDir: string): ChangedFile[] {
  const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const atHead = (p: string): string | null => {
    try {
      return execFileSync('git', ['show', `HEAD:${p}`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  const tracked = git('diff', '--name-only', 'HEAD', '--', trackerDir).split('\n').filter(Boolean);
  const untracked = git('ls-files', '--others', '--exclude-standard', '--', trackerDir).split('\n').filter(Boolean);
  return [...new Set([...tracked, ...untracked])].map((p) => ({
    path: path.posix.relative(trackerDir, p),
    before: atHead(p),
    after: fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null,
  }));
}

function cliBuild(args: string[]): void {
  const slug = arg(args, '--slug');
  const out = arg(args, '--out');
  if (!slug || !/^[a-z0-9-]+$/.test(slug) || !out) {
    console.error('nightly-run-report build: --slug <tracker> and --out <dir> are required');
    process.exit(2);
  }
  const trackerDir = `trackers/${slug}`;
  let temporal: 'live' | 'historical' = 'live';
  try {
    const cfg = JSON.parse(fs.readFileSync(`${trackerDir}/tracker.json`, 'utf8'));
    if (cfg.temporal === 'historical') temporal = 'historical';
  } catch { /* default live */ }

  const execPath = arg(args, '--execution-file');
  const executionFile = execPath && fs.existsSync(execPath) ? fs.readFileSync(execPath, 'utf8') : null;
  if (!executionFile) console.log(`::warning::${slug}: no execution file — tool calls not measured, using the agent's own counts`);

  const report = buildReport({
    slug,
    temporal,
    outcome: arg(args, '--outcome') || 'unknown',
    structuredOutput: process.env.NIGHTLY_STRUCTURED_OUTPUT,
    executionFile,
    files: fs.existsSync(trackerDir) ? gitFiles(trackerDir) : [],
  });

  if (args.includes('--write-update-log') && fs.existsSync(`${trackerDir}/data`)) {
    const logPath = `${trackerDir}/data/update-log.json`;
    let log: Record<string, unknown> = {};
    try { log = JSON.parse(fs.readFileSync(logPath, 'utf8')); } catch { /* new log */ }
    if (!log || typeof log !== 'object' || Array.isArray(log)) log = {};
    log.sections = sectionsForLog(report.changes, arg(args, '--now') ?? new Date().toISOString());
    fs.writeFileSync(logPath, JSON.stringify(log, null, 2) + '\n');
  }

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${slug}.json`), JSON.stringify(report, null, 2) + '\n');
  const s = searchesOf(report);
  console.log(
    `nightly-run-report: ${slug}: searches=${s ?? '?'} fetches=${fetchesOf(report) ?? '?'} ` +
      `newEvents=${report.changes.newEventIds.length} kpisChanged=${report.changes.kpisChanged.length} ` +
      `sections=[${report.changes.sections.join(',')}] quiet=${report.quiet}` +
      (report.reportedError ? ` (${report.reportedError})` : ''),
  );
}

function cliSummarize(args: string[]): void {
  const dir = arg(args, '--dir');
  if (!dir) {
    console.error('nightly-run-report summarize: --dir <dir> is required');
    process.exit(2);
  }
  const slugs = (arg(args, '--slugs') ?? '').split(/\s+/).filter(Boolean);
  const raw: Array<{ name: string; json: unknown }> = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      try {
        raw.push({ name: f, json: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) });
      } catch {
        raw.push({ name: f, json: null });
      }
    }
  }
  let ingest: IngestBlock | null = null;
  const ingestFile = arg(args, '--ingest');
  if (ingestFile && fs.existsSync(ingestFile)) {
    const parsed = IngestBlockSchema.safeParse(JSON.parse(fs.readFileSync(ingestFile, 'utf8')));
    if (parsed.success) ingest = parsed.data;
    else console.log(`::warning::${ingestFile} is not an ingest block: ${parsed.error.issues[0].message}`);
  }
  const s = summarize(raw, slugs, ingest);
  process.stdout.write(s.markdown);
  for (const w of s.warnings) console.log(`::warning::${w}`);
  for (const m of s.missing) console.log(`::error::No nightly run report for ${m}`);
  for (const i of s.invalid) console.log(`::error::Invalid nightly run report ${i}`);

  const summaryFile = arg(args, '--summary-file');
  if (summaryFile) fs.appendFileSync(summaryFile, s.markdown + '\n');
  const metricsOut = arg(args, '--metrics-out');
  if (metricsOut) fs.writeFileSync(metricsOut, JSON.stringify(s.aggregate, null, 2) + '\n');

  process.exitCode = s.missing.length || s.invalid.length ? 1 : 0;
}

if (process.argv[1] && process.argv[1].includes('nightly-run-report')) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'build') cliBuild(rest);
  else if (cmd === 'summarize') cliSummarize(rest);
  else {
    console.error('usage: nightly-run-report.ts build|summarize …');
    process.exit(2);
  }
}
