#!/usr/bin/env tsx
/**
 * self-review-file.ts — turns verified findings into GitHub issues.
 *
 * Filters before filing: a finding whose cited file does not exist is
 * dropped (hallucinated, or already fixed — either way it costs a human the
 * time to discover that), duplicates of still-open findings are dropped, and
 * the per-dimension cap is enforced here rather than trusted to the prompt.
 *
 * Every dropped finding is printed with its reason, so a run that files
 * nothing still explains itself instead of looking like it did nothing.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  filterFindings, fingerprint, fingerprintMarker,
  type Finding, type OpenIssue,
} from './lib/self-review.js';

/**
 * Inputs come as CLI arguments, not env vars, deliberately.
 * scripts/list-env-vars.ts discovers every `process.env.X` and embeds it in
 * docs/self-hosting.md — a table for people running their own copy. Reading
 * DIMENSION / FINDINGS / MAX_FINDINGS from the environment put five rows of
 * internal workflow plumbing into that guide, which is drift of exactly the
 * kind the `doc-drift` dimension here is meant to catch.
 */
function arg(name: string, fallback = ''): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const DIM = arg('dimension');
const DRY = process.argv.includes('--dry-run');
const MAX = Number(arg('max', '3'));
const AGENT_RESULT = arg('agent-result');
const FINDINGS_FILE = arg('findings-file');
/** Where the run's outcome is written for self-review-notify.ts. */
const RESULT_FILE = arg('result-file');

interface FileResult {
  returned: number;
  filed: Array<{ title: string; url?: string }>;
  dropped: number;
  notes: string[];
}
const result: FileResult = { returned: 0, filed: [], dropped: 0, notes: [] };

function writeResult(): void {
  if (RESULT_FILE) writeFileSync(RESULT_FILE, JSON.stringify(result, null, 2) + '\n');
}

function parseFindings(): Finding[] {
  // A file, not an argv value: the agent's structured output is JSON that can
  // run to kilobytes and contains quotes and newlines.
  const raw = FINDINGS_FILE && existsSync(FINDINGS_FILE)
    ? readFileSync(FINDINGS_FILE, 'utf8').trim()
    : '';
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.log('::warning::structured output was not JSON — filing nothing');
    return [];
  }
  const list = (parsed as { findings?: unknown[] })?.findings;
  if (!Array.isArray(list)) return [];
  return list
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object')
    .map((f) => ({
      dimension: DIM,
      title: String(f.title ?? '').trim(),
      file: String(f.file ?? '').trim(),
      line: typeof f.line === 'number' ? f.line : undefined,
      detail: String(f.detail ?? '').trim(),
    }))
    .filter((f) => f.title && f.detail);
}

/**
 * null when the list could not be read. This used to return [] on failure,
 * which made dedupe compare against nothing and refile every open finding —
 * so a failed lookup now files nothing and says so.
 */
function listOpen(): OpenIssue[] | null {
  try {
    return JSON.parse(execFileSync('gh',
      ['issue', 'list', '--label', 'self-review', '--state', 'open', '--limit', '200',
       '--json', 'number,title,body'], { encoding: 'utf8' }));
  } catch (err) {
    console.log(`::warning::could not list open self-review issues: ${String(err).slice(0, 160)}`);
    return null;
  }
}

/** gh prints the new issue's URL on stdout; keep it for the ops summary. */
function createIssue(args: string[]): string | undefined {
  const out = execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  process.stdout.write(out);
  return out.match(/https:\/\/\S+\/issues\/\d+/)?.[0];
}

function ensureLabels(names: string[]): void {
  for (const n of names) {
    try {
      execFileSync('gh', ['label', 'create', n, '--force'], { stdio: 'ignore' });
    } catch {
      // Non-fatal. gh refuses the whole issue-create call if a label is
      // missing, which once left four issues completely unlabelled; creating
      // each one first and tolerating failure is the safe order.
    }
  }
}

function main(): void {
  if (AGENT_RESULT && AGENT_RESULT !== 'success') {
    console.log(`::warning::analysis step reported ${AGENT_RESULT} — filing only what it returned`);
  }
  const findings = parseFindings();
  result.returned = findings.length;
  console.log(`[file] dimension=${DIM} findings returned=${findings.length}`);

  const open = findings.length ? listOpen() : [];
  if (open === null) {
    result.dropped = findings.length;
    result.notes.push(`open-issue list failed: filed none of ${findings.length} findings rather than risk duplicates`);
    writeSummary(findings.length, [], findings.length);
    return;
  }
  const { keep, dropped } = filterFindings(findings, open, (p) => existsSync(p), MAX);
  result.dropped = dropped.length;
  for (const d of dropped) console.log(`  dropped "${d.finding.title.slice(0, 60)}" — ${d.reason}`);

  if (!keep.length) {
    console.log('[file] nothing to file');
    writeSummary(findings.length, [], dropped.length);
    return;
  }

  const labels = ['self-review', `dimension:${DIM}`];
  if (!DRY) ensureLabels(labels);

  for (const f of keep) {
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    const body = [
      f.detail,
      '',
      `**Location:** \`${loc}\``,
      '',
      '---',
      `Filed by the \`${DIM}\` dimension of the weekly self-review (\`self-review/dimensions.json\`).`,
      'The cited file was confirmed to exist before filing. If it is later deleted, this issue is retired automatically.',
      '',
      fingerprintMarker(fingerprint(f)),
    ].join('\n');

    if (DRY) {
      console.log(`\n[dry-run] would file: ${f.title}\n  ${loc}\n  ${f.detail.slice(0, 160)}`);
      continue;
    }
    let url: string | undefined;
    try {
      url = createIssue(['issue', 'create', '--title', `[${DIM}] ${f.title}`,
        '--body', body, '--label', labels.join(',')]);
    } catch {
      // Last resort: losing a verified finding over a label is worse than an
      // unlabelled issue.
      url = createIssue(['issue', 'create', '--title', `[${DIM}] ${f.title}`, '--body', body]);
    }
    result.filed.push({ title: f.title, url });
  }
  writeSummary(findings.length, keep, dropped.length);
}

function writeSummary(returned: number, filed: Finding[], droppedCount: number): void {
  const lines = [
    `## Self review — \`${DIM}\``,
    '',
    `| | |`, `| --- | --- |`,
    `| returned by the agent | ${returned} |`,
    `| filed | ${filed.length} |`,
    `| dropped (unverifiable, duplicate or over cap) | ${droppedCount} |`,
    '',
    ...filed.map((f) => `- **${f.title}** — \`${f.file}${f.line ? ':' + f.line : ''}\``),
  ];
  if (!filed.length) lines.push('_Nothing filed. Zero findings is a valid result for a dimension._');
  const out = lines.join('\n') + '\n';
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { execFileSync('bash', ['-c', `cat >> "$GITHUB_STEP_SUMMARY"`], { input: out }); } catch { /* summary is best-effort */ }
  }
  mkdirSync('self-review/reports', { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  writeFileSync(`self-review/reports/${stamp}-${DIM}.md`, out);
  console.log(out);
  writeResult();
}

main();
