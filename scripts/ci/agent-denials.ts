#!/usr/bin/env tsx
/**
 * agent-denials.ts — which tool calls a claude-code-action session was refused.
 *
 * The action's log prints only `permission_denials_count` (show_full_output is
 * false everywhere, tests/ci/workflow-exposure.test.ts): the heavy scan's
 * triage reported one denial in 3 of 11 runs on 2026-12-20 and nothing said
 * which tool or path. The final `result` message of the execution file lists
 * them (`permission_denials: [{tool_name, tool_input}]`); this prints each as
 * a `::warning::` and a summary line, with the input cut short and any value
 * that is not a path, pattern or tool parameter left out, so feed text the
 * agent was reading never reaches the log.
 *
 *   env: EXECUTION_FILE: ${{ steps.<id>.outputs.execution_file }}
 *   run: npx tsx scripts/ci/agent-denials.ts --label <step>
 *
 * Always exits 0: a denial is a finding, not a failure of the step.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { executionMessages } from './structured-output';

export interface Denial { tool: string; detail: string }

/** Input fields worth naming: where the agent tried to go, never what it wrote. */
const SAFE_KEYS = ['file_path', 'path', 'pattern', 'glob', 'url', 'command', 'subagent_type', 'description'];

export function denialsOf(messages: unknown[]): Denial[] {
  const out: Denial[] = [];
  for (const m of messages) {
    const list = (m as { type?: string; permission_denials?: unknown }).type === 'result'
      ? (m as { permission_denials?: unknown }).permission_denials
      : undefined;
    if (!Array.isArray(list)) continue;
    for (const d of list) {
      const tool = String((d as { tool_name?: unknown }).tool_name ?? 'unknown');
      const input = ((d as { tool_input?: unknown }).tool_input ?? {}) as Record<string, unknown>;
      const parts = SAFE_KEYS.filter((k) => typeof input[k] === 'string').map((k) => `${k}=${String(input[k]).replace(/\s+/g, ' ').slice(0, 120)}`);
      out.push({ tool, detail: parts.join(' ') });
    }
  }
  return out;
}

function main(argv: string[]): void {
  const label = argv[argv.indexOf('--label') + 1] && argv.includes('--label') ? argv[argv.indexOf('--label') + 1] : 'agent';
  const file = process.env.EXECUTION_FILE;
  if (!file || !fs.existsSync(file)) {
    console.log(`[agent-denials] ${label}: no execution file`);
    return;
  }
  const denials = denialsOf(executionMessages(fs.readFileSync(file, 'utf8')));
  if (!denials.length) {
    console.log(`[agent-denials] ${label}: no tool call was refused`);
    return;
  }
  const lines = denials.map((d) => `${d.tool}${d.detail ? ` (${d.detail})` : ''}`);
  for (const l of lines) console.log(`::warning title=${label}: tool call refused::${l}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### ${label}: ${denials.length} refused tool call(s)`, '', ...lines.map((l) => `- \`${l.replace(/`/g, "'")}\``), ''].join('\n') + '\n');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
