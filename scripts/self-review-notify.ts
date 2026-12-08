#!/usr/bin/env tsx
/**
 * self-review-notify.ts — the weekly self-review summary for the PRIVATE ops
 * chat (TELEGRAM_ALERT_CHAT_ID via scripts/ci/ops-alert.sh, never the public
 * channel).
 *
 * The self-review's only output used to be issues under a label nobody
 * watched: six of them sat open for weeks, none commented or closed, three of
 * them the same bug. Filing is not the same as someone reading. This sends
 * what ran, what was filed or closed, whether the rotation advanced, and the
 * open backlog with ages — every week, including weeks where nothing was due.
 *
 * Usage (all optional):
 *   tsx scripts/self-review-notify.ts --dimension silent-failure \
 *     --agent-result success --state-committed true \
 *     --file-result /tmp/self-review-result.json \
 *     --retire-result /tmp/self-review-retired.json [--dry-run]
 *
 * Inputs are CLI arguments, not env vars, for the same reason as
 * self-review-file.ts: env reads end up in the self-hosting table.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { nextDue, opsSummary, type OpenIssue, type Registry, type ReviewState } from './lib/self-review.js';

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : '';
}

function readJson<T>(path: string, fallback: T): T {
  if (!path || !existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
}

function listOpen(): OpenIssue[] | null {
  try {
    return JSON.parse(execFileSync('gh',
      ['issue', 'list', '--label', 'self-review', '--state', 'open', '--limit', '200',
       '--json', 'number,title,body,createdAt'], { encoding: 'utf8' }));
  } catch (err) {
    console.log(`::warning::could not list open self-review issues: ${String(err).slice(0, 160)}`);
    return null;
  }
}

function main(): void {
  const dry = process.argv.includes('--dry-run');
  const dimension = arg('dimension') || undefined;
  const committed = arg('state-committed');
  const fileResult = readJson<{ filed?: Array<{ title: string; url?: string }>; dropped?: number; notes?: string[] }>(
    arg('file-result'), {});
  const retireResult = readJson<{ closed?: Array<{ number: number; reason: string }> }>(arg('retire-result'), {});

  const reg: Registry = JSON.parse(readFileSync('self-review/dimensions.json', 'utf8'));
  const state: ReviewState = readJson('self-review/state.json', {});
  const now = new Date();
  const next = nextDue(reg, state, now);

  const open = listOpen();
  let text = opsSummary({
    dimension,
    agentOutcome: arg('agent-result') || undefined,
    filed: fileResult.filed ?? [],
    dropped: fileResult.dropped ?? 0,
    closed: retireResult.closed ?? [],
    open,
    stateCommitted: committed === 'true' ? true : committed === 'false' ? false : undefined,
    next: next ? `${next.id} (${next.title})` : 'nothing due',
    now,
  });
  const notes = fileResult.notes ?? [];
  if (notes.length) text += '\n' + notes.map((n) => `NOTE: ${n}`).join('\n');

  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      execFileSync('bash', ['-c', 'cat >> "$GITHUB_STEP_SUMMARY"'], { input: `\n## Ops summary\n\n\`\`\`\n${text}\n\`\`\`\n` });
    } catch { /* summary is best-effort */ }
  }
  if (dry) return;
  // ops-alert.sh owns the private-chat guard and the missing-secret warning.
  execFileSync('bash', ['scripts/ci/ops-alert.sh', text], { stdio: 'inherit' });
}

main();
