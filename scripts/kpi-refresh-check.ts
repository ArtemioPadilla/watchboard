#!/usr/bin/env tsx
/**
 * kpi-refresh-check.ts — what the KPI refresh agents may write, and proof that
 * they did what they report (#544).
 *
 * A `lastUpdated` is a claim: "somebody checked this figure on this date". A
 * date written without the check is worse than an old date, because the strip
 * then hides the "as of" label that would have warned the reader
 * (docs/silent-failure-patterns.md). So nothing the agent writes reaches main
 * unless its structured report and its tool calls back it up:
 *
 *   - only `trackers/<slug>/data/kpis.json`, only KPIs that already exist, never
 *     a day counter, never a new or removed id, never a label;
 *   - every edited KPI re-stamps `lastUpdated` with the run's date and passes
 *     KpiSchema (value at most KPI_VALUE_MAX_LENGTH characters);
 *   - every edited KPI has a report entry `changed` or `verified` citing at
 *     least one URL that the fixed tier table (src/lib/source-tiers.ts) rates
 *     tier 1-3, and that URL was fetched or returned by a search in the same
 *     session (when the execution file can tell);
 *   - the accepted KPI keeps that URL as its `sourceUrl`, the page the reader
 *     opens (plan 2.3): a page of the source it names before any other;
 *   - a report entry claiming `changed`/`verified` whose KPI has no new
 *     `lastUpdated` in the diff is a mismatch, reported, not applied.
 * Anything else is reverted KPI by KPI; the accepted KPIs are spliced into the
 * kpis.json on main as it is at finalize time (json-splice keeps the file's
 * layout), skipping any KPI that main changed after the agent started.
 *
 * Subcommands:
 *   collect  (matrix job, after the agent) --slug <slug> --out <dir>
 *            env STRUCTURED_OUTPUT, EXECUTION_FILE, AGENT_OUTCOME.
 *            Reverts edits outside kpis.json and saves base/after kpis.json,
 *            the report, the URLs the session saw and its tool counts.
 *   apply    (finalize, on a fresh checkout of main) --dir <artifacts> --plan <plan.json>
 *            [--state public/_metrics/kpi-refresh.json] [--files-out <list>] [--now ISO]
 *            Checks every tracker, writes the accepted KPIs and the state file,
 *            a summary table; GITHUB_OUTPUT: data_changed, changed, verified, problems.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { KpiSchema } from '../src/lib/schemas';
import { classifySource } from '../src/lib/source-tiers';
import { isPublisherNamed } from '../src/lib/figure-source';
import { spliceKpi } from './kpi-data/apply';
import { parseLocated, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';
import { countToolCalls } from './nightly-run-report';
import { MAX_LOST_SESSIONS, MAX_RUNS, STATE_PATH, readState, type KpiRefreshState, type Plan, type TrackerAttempt } from './kpi-refresh-pick';

// ── The agent's report (--json-schema in kpi-refresh.yml) ──

export const OUTCOMES = ['changed', 'verified', 'not_found'] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const ReportSchema = z.object({
  kpis: z.array(
    z.object({
      id: z.string(),
      outcome: z.enum(OUTCOMES),
      sources: z.array(z.string()).default([]),
      note: z.string().optional(),
    }),
  ),
  searches: z.number().int().nonnegative().optional(),
  fetches: z.number().int().nonnegative().optional(),
});
export type Report = z.infer<typeof ReportSchema>;

/** The JSON schema handed to the agent; kept here so a test can compare the two. */
export const REPORT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    kpis: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          outcome: { type: 'string', enum: [...OUTCOMES] },
          sources: { type: 'array', items: { type: 'string' } },
          note: { type: 'string' },
        },
        required: ['id', 'outcome', 'sources'],
      },
    },
    searches: { type: 'integer', minimum: 0 },
    fetches: { type: 'integer', minimum: 0 },
  },
  required: ['kpis'],
} as const;

export function parseReport(raw: string | undefined | null): { report: Report | null; error?: string } {
  if (!raw || !raw.trim()) return { report: null, error: 'no structured report' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { report: null, error: 'structured report is not JSON' };
  }
  const r = ReportSchema.safeParse(json);
  if (!r.success) {
    const e = r.error.issues[0];
    return { report: null, error: `structured report invalid: ${e.path.join('.') || '(root)'} ${e.message}` };
  }
  return { report: r.data };
}

// ── URLs the session actually saw ──

const URL_RE = /https?:\/\/[^\s"'<>()[\]{}\\`]+/g;

/** host (without www.) + path, for comparing a reported URL with the ones a session saw. */
export function normalizeUrl(u: string): string | null {
  try {
    const url = new URL(u.replace(/[.,;:!?]+$/, ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname.replace(/\/+$/, '');
    // No query or fragment: tracking parameters differ between the search
    // result, the fetch and the report for the same page.
    return `${host}${path}`;
  } catch {
    return null;
  }
}

function textOf(x: unknown): string {
  if (typeof x === 'string') return x;
  try { return JSON.stringify(x) ?? ''; } catch { return ''; }
}

/**
 * Normalised URLs that a WebFetch opened or a tool result (a search result
 * list, a fetched page) contained, from claude-code-action's execution file.
 * The agent's own text and its final report are not read: a URL it merely
 * wrote down was not seen. Null when the file holds no tool result at all
 * (missing, or a shape we do not know), so "cannot tell" never reads as
 * "saw nothing".
 */
function executionMessages(raw: string): unknown[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    const messages: unknown[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { messages.push(JSON.parse(line)); } catch { /* skip */ }
    }
    return messages;
  }
}

/**
 * The session's structured report, read from the final `result` entry of the
 * execution file. claude-code-action only sets its `structured_output` output
 * when the step succeeds, and it fails a session that finished normally but
 * used more turns than `--max-turns` allows: on 2026-12-16 five of the eight
 * first sessions reported, then lost their report that way. The report is a
 * claim either way; `apply` checks it against the diff and the tool calls.
 */
export function structuredOutputFromExecution(raw: string | null): string {
  if (!raw || !raw.trim()) return '';
  const messages = executionMessages(raw);
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as { type?: string; structured_output?: unknown } | null;
    if (m && typeof m === 'object' && m.type === 'result' && m.structured_output && typeof m.structured_output === 'object') {
      return JSON.stringify(m.structured_output);
    }
  }
  return '';
}

export function urlsSeen(raw: string | null): string[] | null {
  if (!raw || !raw.trim()) return null;
  const messages = executionMessages(raw);
  const seen = new Set<string>();
  let results = 0;
  const add = (text: string) => {
    for (const m of text.match(URL_RE) ?? []) {
      const n = normalizeUrl(m);
      if (n) seen.add(n);
    }
  };
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const msg = m as { type?: string; message?: { content?: unknown } };
    const content = Array.isArray(msg.message?.content) ? (msg.message!.content as unknown[]) : [];
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as { type?: string; name?: string; input?: { url?: unknown }; content?: unknown };
      if (msg.type === 'assistant' && (b.type === 'tool_use' || b.type === 'server_tool_use') && (b.name === 'WebFetch' || b.name === 'web_fetch')) {
        if (typeof b.input?.url === 'string') add(b.input.url);
      } else if (b.type === 'tool_result' || b.type === 'web_search_tool_result' || b.type === 'web_fetch_tool_result') {
        results++;
        add(textOf(b.content));
      }
    }
  }
  return results > 0 ? [...seen].sort() : null;
}

// ── The check ──

type Kpi = Record<string, unknown> & { id: string };

export interface KpiResult {
  id: string;
  /** `rejected`: the agent edited it and the edit was refused. */
  outcome: Outcome | 'rejected';
  reason?: string;
  sources?: string[];
  note?: string;
}

export interface CheckInput {
  before: unknown;
  after: unknown;
  report: Report | null;
  reportError?: string;
  /** UTC date the run started (plan.date): the earliest acceptable stamp. */
  date: string;
  now: Date;
  /** Normalised URLs seen in the session; null = unknown, not enforced. */
  seen: string[] | null;
}

export interface CheckResult {
  /** id → the agent's KPI object, for KPIs whose edit passed every rule. */
  accepted: Map<string, Kpi>;
  results: KpiResult[];
  /** Report entries the diff does not bear out, and edits ignored outright. */
  mismatches: string[];
}

const asKpis = (x: unknown): Kpi[] =>
  Array.isArray(x) ? (x.filter((k) => k && typeof k === 'object' && typeof (k as Kpi).id === 'string') as Kpi[]) : [];

/** "2026-12-16" or "2026-12-16T09:12:00Z" → its UTC date, or null. */
function stampDate(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Date(ms).toISOString().slice(0, 10);
}

export function checkKpiEdits(input: CheckInput): CheckResult {
  const before = asKpis(input.before);
  const beforeById = new Map(before.map((k) => [k.id, k]));
  const out: CheckResult = { accepted: new Map(), results: [], mismatches: [] };
  const entries = new Map((input.report?.kpis ?? []).map((e) => [e.id, e]));
  const today = input.now.toISOString().slice(0, 10);
  const seen = input.seen ? new Set(input.seen) : null;

  if (!Array.isArray(input.after)) {
    const edited = !isDeepStrictEqual(input.after, input.before);
    if (edited) out.mismatches.push('kpis.json after the run is not a JSON array: every edit refused');
    for (const e of entries.values()) out.results.push({ id: e.id, outcome: e.outcome === 'not_found' ? 'not_found' : 'rejected', reason: e.outcome === 'not_found' ? undefined : 'kpis.json unreadable' });
    return out;
  }
  const after = asKpis(input.after);
  const afterById = new Map(after.map((k) => [k.id, k]));
  for (const k of after) if (!beforeById.has(k.id)) out.mismatches.push(`${k.id}: new KPI id added by the agent — not applied`);
  for (const k of before) if (!afterById.has(k.id)) out.mismatches.push(`${k.id}: removed by the agent — kept`);

  const reject = (id: string, reason: string, e?: Report['kpis'][number]) =>
    out.results.push({ id, outcome: 'rejected', reason, sources: e?.sources, note: e?.note });

  for (const b of before) {
    let a = afterById.get(b.id);
    const e = entries.get(b.id);
    // A timestamp on the run's date is the run's date: sessions wrote
    // "2026-12-17T12:00:00Z" (a made-up hour, in the future at 08:31) and
    // six verified KPIs were refused for it. The KPI keeps the plain date.
    if (a && typeof a.lastUpdated === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(a.lastUpdated) && a.lastUpdated.slice(0, 10) === input.date) {
      a = { ...a, lastUpdated: input.date };
    }
    if (!a || isDeepStrictEqual(a, b)) {
      if (e && e.outcome !== 'not_found') {
        out.mismatches.push(`${b.id}: reported ${e.outcome}, but its lastUpdated did not change`);
      } else if (e) {
        out.results.push({ id: b.id, outcome: 'not_found', note: e.note });
      }
      continue;
    }
    if (b.dayCounter || a.dayCounter) { reject(b.id, 'day counters are computed by the site, never edited', e); continue; }
    const parsed = KpiSchema.safeParse(a);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      reject(b.id, `schema: ${i.path.join('.') || '(root)'} ${i.message}`, e);
      continue;
    }
    if (a.label !== b.label) { reject(b.id, 'the label names the KPI on the page and is never rewritten here', e); continue; }
    if (a.lastUpdated === b.lastUpdated) { reject(b.id, 'edited without re-stamping lastUpdated', e); continue; }
    const stamp = stampDate(a.lastUpdated);
    if (!stamp || stamp < input.date || stamp > today || Date.parse(String(a.lastUpdated)) > input.now.getTime() + 3_600_000) {
      reject(b.id, `lastUpdated ${JSON.stringify(a.lastUpdated)} is not the run's date (${input.date})`, e);
      continue;
    }
    if (!input.report) { reject(b.id, input.reportError ?? 'no structured report', e); continue; }
    if (!e || e.outcome === 'not_found') { reject(b.id, 'stamped without a "changed" or "verified" report entry', e); continue; }
    const tiered = e.sources.filter((u) => normalizeUrl(u) && classifySource({ url: u }).bestTier <= 3);
    if (!tiered.length) { reject(b.id, 'no tier 1-3 source URL in the report', e); continue; }
    if (seen && !tiered.some((u) => seen.has(normalizeUrl(u)!))) {
      reject(b.id, 'no reported tier 1-3 URL was fetched or returned by a search in this session', e);
      continue;
    }
    const valueMoved = a.value !== b.value;
    if (e.outcome === 'verified' && valueMoved) out.mismatches.push(`${b.id}: reported verified, but its value changed — counted as changed`);
    const read = seen ? tiered.filter((u) => seen.has(normalizeUrl(u)!)) : tiered;
    const source = String(a.source ?? '');
    const page = read.find((u) => u === a!.sourceUrl) ?? read.find((u) => isPublisherNamed(u, source)) ?? read[0];
    out.accepted.set(b.id, { ...a, sourceUrl: page });
    out.results.push({ id: b.id, outcome: valueMoved ? 'changed' : 'verified', sources: tiered, note: e.note });
  }
  for (const e of entries.values()) if (!beforeById.has(e.id)) out.mismatches.push(`${e.id}: reported, but no KPI has that id`);
  return out;
}

// ── Merge onto main ──

export interface MergeResult {
  text: string;
  applied: string[];
  skipped: { id: string; reason: string }[];
}

/**
 * Splice the accepted KPIs into main's kpis.json. A KPI that main changed
 * since the run's base (the nightly or a heavy scan got there first) keeps
 * main's version: that writer's figure is at least as new. Throws when the
 * result would not pass the schema, so a bad file is never written.
 */
export function mergeOntoMain(mainText: string, before: unknown, agentText: string, accepted: Map<string, Kpi>): MergeResult {
  const beforeById = new Map(asKpis(before).map((k) => [k.id, k]));
  const mainArr = JSON.parse(mainText) as Kpi[];
  const mainNode = parseLocated(mainText);
  // What the check decided (the page, a plain date) is in `accepted`, not in the agent's file.
  for (const [id, kpi] of accepted) agentText = spliceKpi(agentText, id, kpi);
  const agentNode = parseLocated(agentText);
  const agentArr = JSON.parse(agentText) as Kpi[];
  if (mainNode.kind !== 'array' || agentNode.kind !== 'array' || !Array.isArray(mainArr) || !Array.isArray(agentArr)) {
    throw new Error('kpis.json is not an array');
  }
  const expected = [...mainArr];
  const edits: TextEdit[] = [];
  const res: MergeResult = { text: mainText, applied: [], skipped: [] };
  for (const [id, kpi] of accepted) {
    const mi = mainArr.findIndex((k) => k && k.id === id);
    if (mi < 0) { res.skipped.push({ id, reason: 'no longer on main' }); continue; }
    if (!isDeepStrictEqual(mainArr[mi], beforeById.get(id))) { res.skipped.push({ id, reason: 'changed on main after the run started; main kept' }); continue; }
    const ai = agentArr.findIndex((k) => k && k.id === id);
    const from = (agentNode.items as JsonNode[])[ai];
    const to = (mainNode.items as JsonNode[])[mi];
    edits.push({ start: to.start, end: to.end, text: agentText.slice(from.start, from.end) });
    expected[mi] = kpi;
    res.applied.push(id);
  }
  if (!edits.length) return res;
  const check = z.array(KpiSchema).safeParse(expected);
  if (!check.success) {
    const i = check.error.issues[0];
    throw new Error(`merged kpis.json fails the schema: ${i.path.join('.')} ${i.message}`);
  }
  res.text = spliceOrStringify(mainText, edits, expected).text;
  return res;
}

// ── collect / apply ──

const kpiPath = (slug: string) => `trackers/${slug}/data/kpis.json`;
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });

function collect(slug: string, outDir: string) {
  const path = kpiPath(slug);
  // Everything the agent touched besides kpis.json is undone and reported.
  const status = git('status', '--porcelain=v1', '-z', '--untracked-files=all');
  const outOfScope: string[] = [];
  const entries = status.split('\0').filter(Boolean);
  for (let i = 0; i < entries.length; i++) {
    const code = entries[i].slice(0, 2);
    const p = entries[i].slice(3);
    if (code[0] === 'R' || code[0] === 'C') i++; // the source path follows a rename
    if (p === path) continue;
    outOfScope.push(p);
    if (code === '??') rmSync(p, { force: true, recursive: true });
    else git('checkout', 'HEAD', '--', `:(literal)${p}`);
  }
  for (const p of outOfScope) console.log(`::warning::kpi-refresh ${slug}: reverted an edit outside ${path}: ${p}`);

  const base = git('show', `HEAD:${path}`);
  const after = existsSync(path) ? readFileSync(path, 'utf8') : '';
  let execRaw: string | null = null;
  const ef = process.env.EXECUTION_FILE;
  if (ef && existsSync(ef)) execRaw = readFileSync(ef, 'utf8');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'base.json'), base);
  writeFileSync(join(outDir, 'after.json'), after);
  writeFileSync(
    join(outDir, 'result.json'),
    JSON.stringify(
      {
        slug,
        agentOutcome: process.env.AGENT_OUTCOME ?? '',
        structuredOutput: process.env.STRUCTURED_OUTPUT?.trim() || structuredOutputFromExecution(execRaw),
        seen: urlsSeen(execRaw),
        tools: countToolCalls(execRaw),
        outOfScope,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`[kpi-refresh] ${slug}: collected (agent ${process.env.AGENT_OUTCOME || 'unknown'}, ${after === base ? 'kpis.json unchanged' : 'kpis.json edited'})`);
}

export interface TrackerOutcome {
  slug: string;
  missing: boolean;
  reportError?: string;
  results: KpiResult[];
  mismatches: string[];
  applied: string[];
  skipped: { id: string; reason: string }[];
  searches: number | null;
  fetches: number | null;
  outOfScope: string[];
  error?: string;
  /** No structured report and not stamped as an attempt (MAX_LOST_SESSIONS). */
  lostSession?: boolean;
}

const count = (o: TrackerOutcome, what: KpiResult['outcome']) => o.results.filter((r) => r.outcome === what).length;

/** Attempts in a row that found a KPI nowhere, from which it is listed as a candidate for `static: true`. */
export const STATIC_CANDIDATE_STREAK = 2;

/**
 * The tracker's not-found streaks after this attempt: +1 for each KPI it
 * reported not found, reset for each it found (or that was rejected),
 * unchanged for KPIs it did not check. A state written before streaks
 * existed counts its last `notFound` list as one attempt.
 */
export function nextNotFoundStreak(prev: TrackerAttempt | undefined, results: Pick<KpiResult, 'id' | 'outcome'>[]): Record<string, number> {
  const out: Record<string, number> = prev?.notFoundStreak
    ? { ...prev.notFoundStreak }
    : Object.fromEntries((prev?.notFound ?? []).map((id) => [id, 1]));
  for (const r of results) {
    if (r.outcome === 'not_found') out[r.id] = (out[r.id] ?? 0) + 1;
    else delete out[r.id];
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export interface StaticCandidate {
  slug: string;
  id: string;
  label: string;
  streak: number;
}

/**
 * KPIs not found STATIC_CANDIDATE_STREAK attempts in a row and not yet
 * static: perhaps a fixed figure of a closed period that has nothing newer to
 * verify. A person decides (`"static": true` in kpis.json); the label helps.
 */
export function staticCandidates(state: KpiRefreshState, readKpis: (slug: string) => unknown): StaticCandidate[] {
  const out: StaticCandidate[] = [];
  for (const [slug, a] of Object.entries(state.trackers)) {
    const streaks = Object.entries(a.notFoundStreak ?? {}).filter(([, n]) => n >= STATIC_CANDIDATE_STREAK);
    if (!streaks.length) continue;
    const kpis = readKpis(slug);
    const byId = new Map(Array.isArray(kpis) ? (kpis as Array<{ id?: unknown }>).filter((k) => k && typeof k.id === 'string').map((k) => [k.id as string, k as { label?: unknown; static?: unknown; dayCounter?: unknown }]) : []);
    for (const [id, streak] of streaks) {
      const k = byId.get(id);
      if (!k || k.static === true || k.dayCounter) continue;
      out.push({ slug, id, label: typeof k.label === 'string' ? k.label : '', streak });
    }
  }
  return out.sort((a, b) => b.streak - a.streak || a.slug.localeCompare(b.slug) || a.id.localeCompare(b.id));
}

export function renderStaticCandidates(c: StaticCandidate[]): string {
  if (!c.length) return '';
  return [
    `### Candidates for \`static: true\` (${c.length})`,
    '',
    `Not found ${STATIC_CANDIDATE_STREAK}+ attempts in a row. If the figure belongs to a closed period or is a historical fact, add \`"static": true\` to it in kpis.json: it then leaves the stale share and this rotation. Nothing is marked automatically.`,
    '',
    '| Tracker | KPI | Label | Not found in a row |',
    '|---|---|---|---|',
    ...c.map((x) => `| ${x.slug} | ${x.id} | ${x.label.replace(/\|/g, '\\|')} | ${x.streak} |`),
    '',
  ].join('\n') + '\n';
}

export function renderApplySummary(outcomes: TrackerOutcome[]): string {
  const lines = [
    '## KPI refresh — results',
    '',
    '`changed`/`verified` = applied to main with a new `lastUpdated`; `rejected` = the agent edited the KPI and the check refused it; mismatches are report entries the diff does not bear out.',
    '',
    '| Tracker | Checked | Changed | Verified | Not found | Rejected | Mismatches | Searches | Fetches | Note |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const o of outcomes) {
    const note = o.missing ? 'no result: the refresh job did not finish' : [o.error, o.reportError, o.lostSession ? 'not counted as an attempt: no cooldown' : '', o.outOfScope.length ? `${o.outOfScope.length} edit(s) outside kpis.json reverted` : '', o.skipped.length ? `${o.skipped.length} kept main's newer copy` : ''].filter(Boolean).join('; ');
    lines.push(
      `| ${o.slug} | ${o.results.length} | ${count(o, 'changed')} | ${count(o, 'verified')} | ${count(o, 'not_found')} | ${count(o, 'rejected')} | ${o.mismatches.length} | ${o.searches ?? '—'} | ${o.fetches ?? '—'} | ${note || '—'} |`,
    );
  }
  const details: string[] = [];
  for (const o of outcomes) {
    const rows = [
      ...o.results.filter((r) => r.outcome === 'changed' || r.outcome === 'verified').map((r) => `- ${o.slug}/${r.id}: **${r.outcome}** — ${(r.sources ?? []).join(' ')}`),
      ...o.results.filter((r) => r.outcome === 'rejected').map((r) => `- ${o.slug}/${r.id}: **rejected** — ${r.reason}`),
      ...o.mismatches.map((m) => `- ${o.slug}/${m}`),
      ...o.skipped.map((s) => `- ${o.slug}/${s.id}: not applied — ${s.reason}`),
    ];
    details.push(...rows);
  }
  if (details.length) lines.push('', '<details><summary>Per KPI</summary>', '', ...details, '', '</details>');
  return lines.join('\n') + '\n\n';
}

function apply(args: { dir: string; planPath: string; statePath: string; filesOut?: string; now: Date }) {
  const plan: Plan = JSON.parse(readFileSync(args.planPath, 'utf8'));
  const state: KpiRefreshState = readState(args.statePath);
  const outcomes: TrackerOutcome[] = [];
  const files: string[] = [];

  for (const t of plan.trackers) {
    const dir = join(args.dir, `kpi-result-${t.slug}`);
    const o: TrackerOutcome = { slug: t.slug, missing: false, results: [], mismatches: [], applied: [], skipped: [], searches: null, fetches: null, outOfScope: [] };
    outcomes.push(o);
    if (!existsSync(join(dir, 'result.json'))) { o.missing = true; continue; }
    const r = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
    o.outOfScope = Array.isArray(r.outOfScope) ? r.outOfScope : [];
    o.searches = r.tools?.searches ?? null;
    o.fetches = r.tools?.fetches ?? null;
    const { report, error } = parseReport(r.structuredOutput);
    o.reportError = error;
    const baseText = readFileSync(join(dir, 'base.json'), 'utf8');
    const afterText = readFileSync(join(dir, 'after.json'), 'utf8');
    let before: unknown = [];
    let after: unknown = null;
    try { before = JSON.parse(baseText); } catch { /* base unreadable: nothing can be checked */ }
    try { after = JSON.parse(afterText); } catch { after = null; }
    const check = checkKpiEdits({ before, after, report, reportError: error, date: plan.date, now: args.now, seen: Array.isArray(r.seen) ? r.seen : null });
    o.results = check.results;
    o.mismatches = check.mismatches;
    if (check.accepted.size) {
      const path = kpiPath(t.slug);
      try {
        const merged = mergeOntoMain(readFileSync(path, 'utf8'), before, afterText, check.accepted);
        o.applied = merged.applied;
        o.skipped = merged.skipped;
        if (merged.applied.length) {
          writeFileSync(path, merged.text);
          files.push(path);
        }
      } catch (err) {
        o.error = (err as Error).message;
      }
      // A KPI that did not land on main is neither changed nor verified.
      const landed = new Set(o.applied);
      for (const res of o.results) {
        if ((res.outcome === 'changed' || res.outcome === 'verified') && !landed.has(res.id)) {
          res.outcome = 'rejected';
          res.reason = o.error ? `not applied: ${o.error}` : o.skipped.find((s) => s.id === res.id)?.reason ?? 'not applied';
        }
      }
    }
    // A session that ended without a structured report told us nothing about
    // the KPIs: every edit it made was refused above, and stamping
    // `lastAttempt` put the tracker in the cooldown as if it had been
    // checked. On 2026-12-16 five trackers lost their report (22 edits
    // refused) and sat out a week (round-3 data audit, finding 7). The
    // previous attempt, if any, stays as it was; MAX_LOST_SESSIONS in a row
    // and the next one counts, so a session that always dies does not hold
    // a slot of the rotation every day.
    const lost = state.lostSessions?.[t.slug] ?? 0;
    if (!report && lost < MAX_LOST_SESSIONS) {
      state.lostSessions = { ...(state.lostSessions ?? {}), [t.slug]: lost + 1 };
      o.lostSession = true;
      continue;
    }
    if (state.lostSessions) {
      delete state.lostSessions[t.slug];
      if (!Object.keys(state.lostSessions).length) delete state.lostSessions;
    }
    // The agent ran: the tracker waits out the cooldown whatever it found.
    // Its effort decides how long (kpi-refresh-pick.ts trackerCooldownDays): a
    // session with fewer searches than KPIs is retried after two days.
    const prevAttempt = state.trackers[t.slug];
    state.trackers[t.slug] = {
      lastAttempt: args.now.toISOString(),
      notFound: o.results.filter((x) => x.outcome === 'not_found').map((x) => x.id).sort(),
      checked: o.results.length,
      found: count(o, 'changed') + count(o, 'verified'),
      searches: o.searches,
      fetches: o.fetches,
      notFoundStreak: nextNotFoundStreak(prevAttempt, o.results),
    };
  }

  const sum = (f: (o: TrackerOutcome) => number) => outcomes.reduce((n, o) => n + f(o), 0);
  const ran = outcomes.filter((o) => !o.missing);
  state.updatedAt = args.now.toISOString();
  // The size the daily pick chose, so tomorrow's pick steps from it (a manual
  // one-tracker run carries none and leaves it alone).
  if (plan.adaptive) {
    state.adaptive = {
      count: plan.adaptive.count,
      changedAt: plan.adaptive.changedAt,
      reason: plan.adaptive.reason + (plan.adaptive.trimmed ? `; trimmed for quota: ${plan.adaptive.trimmed}` : ''),
      ran: ran.length,
    };
  }
  if (ran.length) {
    state.runs = [
      ...state.runs,
      {
        at: args.now.toISOString(),
        trackers: ran.length,
        checked: sum((o) => o.results.length),
        changed: sum((o) => count(o, 'changed')),
        verified: sum((o) => count(o, 'verified')),
        notFound: sum((o) => count(o, 'not_found')),
        rejected: sum((o) => count(o, 'rejected')),
        mismatches: sum((o) => o.mismatches.length),
      },
    ].slice(-MAX_RUNS);
  }
  mkdirSync(dirname(args.statePath), { recursive: true });
  writeFileSync(args.statePath, JSON.stringify(state, null, 2) + '\n');
  files.push(args.statePath);
  if (args.filesOut) writeFileSync(args.filesOut, files.join('\n') + '\n');

  const problems: string[] = [];
  const missing = outcomes.filter((o) => o.missing).map((o) => o.slug);
  if (missing.length) problems.push(`no result from ${missing.join(', ')}`);
  if (ran.length && ran.every((o) => o.reportError)) problems.push(`no agent returned a report (${ran[0].reportError})`);
  for (const o of outcomes) if (o.error) problems.push(`${o.slug}: ${o.error}`);

  const readKpis = (slug: string): unknown => {
    try { return JSON.parse(readFileSync(kpiPath(slug), 'utf8')); } catch { return null; }
  };
  const text = renderApplySummary(outcomes) + renderStaticCandidates(staticCandidates(state, readKpis));
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  const changed = sum((o) => count(o, 'changed'));
  const verified = sum((o) => count(o, 'verified'));
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `data_changed=${files.some((f) => f.endsWith('/kpis.json'))}\nchanged=${changed}\nverified=${verified}\nproblems=${problems.join('; ').replace(/\n/g, ' ')}\n`,
    );
  }
  for (const p of problems) console.log(`::error::kpi-refresh: ${p}`);
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  if (cmd === 'collect') {
    const slug = arg('--slug');
    const out = arg('--out');
    if (!slug || !out || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) { console.error('usage: kpi-refresh-check.ts collect --slug <slug> --out <dir>'); process.exit(2); }
    return collect(slug, out);
  }
  if (cmd === 'apply') {
    const dir = arg('--dir');
    const planPath = arg('--plan');
    if (!dir || !planPath) { console.error('usage: kpi-refresh-check.ts apply --dir <artifacts> --plan <plan.json> [--state f] [--files-out f] [--now ISO]'); process.exit(2); }
    return apply({ dir, planPath, statePath: arg('--state') ?? STATE_PATH, filesOut: arg('--files-out'), now: arg('--now') ? new Date(arg('--now')!) : new Date() });
  }
  console.error('usage: kpi-refresh-check.ts collect|apply …');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
