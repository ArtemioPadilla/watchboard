#!/usr/bin/env tsx
/**
 * self-review-retire.ts — closes self-review findings that stopped being true,
 * and findings that repeat an older open one.
 *
 * This is the step that keeps the system from becoming the problem it is
 * meant to catch. #237 and #238 both asserted things that were true when
 * written and quietly stopped being true; nobody re-checked, and acting on
 * either would have burned roughly sixteen agent runs to add nothing.
 *
 * Conservative on purpose: only retires a finding whose cited file no longer
 * exists, which is the one signal that cannot mean "still broken". A file
 * that still exists says nothing about whether the problem was fixed, so
 * those are left for a human.
 *
 * Duplicates are the other thing it closes. While the fingerprint included
 * the title, the same bug was filed three times in three weeks (#374, #380,
 * #394) under three wordings. `duplicateIssues` applies the same rule the
 * filer now uses, so a pile that formed before the fix collapses onto its
 * oldest issue.
 *
 * Usage: tsx scripts/self-review-retire.ts [--result-file <path>] [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { retirableIssues, duplicateIssues, openFindingRef, type OpenIssue } from './lib/self-review.js';

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : '';
}
const RESULT_FILE = arg('result-file');
const DRY = process.argv.includes('--dry-run');

function listOpen(): OpenIssue[] {
  const raw = execFileSync('gh',
    ['issue', 'list', '--label', 'self-review', '--state', 'open', '--limit', '200',
     '--json', 'number,title,body'], { encoding: 'utf8' });
  return JSON.parse(raw);
}

const closed: Array<{ number: number; reason: string }> = [];

function close(issue: OpenIssue, note: string, reason: string): void {
  if (DRY) {
    console.log(`[retire] dry-run: would close #${issue.number} — ${reason}`);
    return;
  }
  try {
    execFileSync('gh', ['issue', 'comment', String(issue.number), '--body', note], { stdio: 'inherit' });
    execFileSync('gh', ['issue', 'close', String(issue.number), '--reason', 'not planned'], { stdio: 'inherit' });
    closed.push({ number: issue.number, reason });
    console.log(`[retire] closed #${issue.number} (${reason})`);
  } catch (err) {
    // Never fail the run over one issue: the analysis below is the point.
    console.log(`::warning::could not close #${issue.number}: ${String(err).slice(0, 120)}`);
  }
}

function main(): void {
  const open = listOpen();
  console.log(`[retire] ${open.length} open self-review findings`);

  const gone = retirableIssues(open, (p) => existsSync(p));
  for (const issue of gone) {
    const file = openFindingRef(issue)?.fingerprint.split('|')[1] ?? '';
    close(issue, `Retiring automatically: the file this finding cites, \`${file}\`, no longer exists in the repository, so the finding cannot still be describing the code.

If the problem moved rather than went away, reopen and the next run will pick it up again under a new location.`, `${file} gone`);
  }

  const goneNumbers = new Set(gone.map((i) => i.number));
  const dupes = duplicateIssues(open.filter((i) => !goneNumbers.has(i.number)));
  for (const { issue, of } of dupes) {
    // "Duplicate of #N" on its own line is what GitHub reads to link the two.
    close(issue, `Duplicate of #${of}

Closed automatically by the weekly self-review: same dimension, same file and the same place in it (or the same claim) as #${of}, which stays open. Follow that one.`, `duplicate of #${of}`);
  }

  if (!gone.length && !dupes.length) console.log('[retire] none to retire');
  if (RESULT_FILE) writeFileSync(RESULT_FILE, JSON.stringify({ closed }, null, 2) + '\n');
}

main();
