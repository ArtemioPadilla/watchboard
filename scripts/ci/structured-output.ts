#!/usr/bin/env tsx
/**
 * structured-output.ts — the structured report of a claude-code-action
 * session, even when the action dropped it.
 *
 * With `--json-schema`, claude-code-action validates the session's closing
 * report and exposes it as `steps.<id>.outputs.structured_output`. It only
 * sets that output when the step succeeds, and it fails a session that
 * finished normally but used more turns than `--max-turns` allows. The report
 * is still in the execution file (the final `result` message carries
 * `structured_output`), so a consumer that reads only the step output loses a
 * finished session's work: the KPI rotation lost 22 KPIs that way on
 * 2026-12-16 (#642), and the same class hit translations (#647) and the heavy
 * scan's triage (#652).
 *
 * Usage in a workflow step (the action step needs `continue-on-error: true`,
 * or this step `if: ${{ !cancelled() }}`, so it runs after an overrun):
 *
 *   env:
 *     STRUCTURED_OUTPUT: ${{ steps.<id>.outputs.structured_output }}
 *     EXECUTION_FILE: ${{ steps.<id>.outputs.execution_file }}
 *   run: npx tsx scripts/ci/structured-output.ts --out /tmp/report.json --label <step>
 *
 * Writes the report (or nothing, when there is none) to `--out`, prints where
 * it came from, and sets the step outputs `source` (output | execution |
 * none) and `found` (true | false) when GITHUB_OUTPUT is set. A report read
 * from the execution file is a `::warning::` (the session overran its
 * turns); no report at all is a `::warning::` too, and the exit code stays 0:
 * the consumer decides whether an empty report is an error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Messages of an execution file: a JSON array, one JSON value, or JSON lines. */
export function executionMessages(raw: string): unknown[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    const messages: unknown[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        messages.push(JSON.parse(line));
      } catch {
        /* not a message */
      }
    }
    return messages;
  }
}

/**
 * The structured report in the last `result` message of an execution file,
 * as JSON text, or '' when there is none (no file, a session that hit the
 * turn limit before reporting, a result without `structured_output`).
 */
export function structuredOutputFromExecution(raw: string | null | undefined): string {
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

export type ReportSource = 'output' | 'execution' | 'none';

/**
 * The step output when it holds a JSON object or array, else the execution
 * file's report. A step output that is not JSON is ignored rather than
 * trusted: the consumer would fail on it anyway.
 */
export function resolveStructuredOutput(stepOutput: string | undefined, executionRaw: string | null): { json: string; source: ReportSource } {
  const direct = stepOutput?.trim() ?? '';
  if (direct) {
    try {
      const parsed = JSON.parse(direct);
      if (parsed && typeof parsed === 'object') return { json: direct, source: 'output' };
    } catch {
      /* fall through to the execution file */
    }
  }
  const recovered = structuredOutputFromExecution(executionRaw);
  if (recovered) return { json: recovered, source: 'execution' };
  return { json: '', source: 'none' };
}

function readIfExists(file: string | undefined): string | null {
  if (!file) return null;
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function main(argv: string[]): void {
  const i = argv.indexOf('--out');
  const out = i >= 0 ? argv[i + 1] : undefined;
  if (!out) {
    console.error('usage: structured-output.ts --out <file> [--label <step>]  (reads STRUCTURED_OUTPUT and EXECUTION_FILE)');
    process.exit(2);
  }
  const j = argv.indexOf('--label');
  const label = (j >= 0 && argv[j + 1]) || 'claude-code-action';
  const { json, source } = resolveStructuredOutput(process.env.STRUCTURED_OUTPUT, readIfExists(process.env.EXECUTION_FILE));
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, json);
  if (source === 'execution') {
    console.log(`::warning::${label}: no structured_output on the step (the session probably used more turns than --max-turns); the report was recovered from the execution file`);
  } else if (source === 'none') {
    console.log(`::warning::${label}: no structured report in the step output or the execution file`);
  } else {
    console.log(`${label}: structured report read from the step output`);
  }
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `source=${source}\nfound=${source === 'none' ? 'false' : 'true'}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
