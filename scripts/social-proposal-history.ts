#!/usr/bin/env tsx
/**
 * social-proposal-history.ts — summarise what the social queue proposed for X
 * (owner decision D2: X is off, the proposals are kept as history).
 *
 * Usage:
 *   npx tsx scripts/social-proposal-history.ts                    # every queue file, markdown table
 *   npx tsx scripts/social-proposal-history.ts --from 2026-12-09  # since X was turned off
 *   npx tsx scripts/social-proposal-history.ts --json             # machine-readable
 *   npx tsx scripts/social-proposal-history.ts --dir <path>       # another copy of public/_social
 *
 * Read-only. See docs/runbooks/secrets-and-variables.md, "Reviewing the X
 * proposal history".
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PATHS } from './social-types.js';
import type { QueueEntry } from './social-types.js';
import { QUEUE_FILE_RE, renderHistoryTable, summarizeProposalHistory, type QueueFileData } from './lib/social-history.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dir = arg('--dir') ?? PATHS.socialDir;
const files: QueueFileData[] = [];
for (const name of readdirSync(dir)) {
  const m = name.match(QUEUE_FILE_RE);
  if (!m) continue;
  try {
    const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown;
    files.push({ date: m[1], entries: Array.isArray(parsed) ? (parsed as QueueEntry[]) : [] });
  } catch {
    console.error(`::warning::${name} is not readable JSON — skipped`);
  }
}

const buckets = summarizeProposalHistory(files, { from: arg('--from'), to: arg('--to') });
if (process.argv.includes('--json')) console.log(JSON.stringify(buckets, null, 2));
else console.log(renderHistoryTable(buckets));
