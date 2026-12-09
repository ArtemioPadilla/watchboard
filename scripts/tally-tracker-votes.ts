#!/usr/bin/env tsx
/**
 * tally-tracker-votes.ts — recount the /vote votes into
 * public/_tracker-votes/tally.json. Run by .github/workflows/tally-tracker-votes.yml.
 * See scripts/lib/vote-tally.ts for what counts as a vote and why.
 *
 * Writes the file only when a count changed (T-d), labels vote issues a
 * visitor opened without the label (best effort), and always writes the
 * graduates list for the workflow's next step.
 *
 * Usage: npx tsx scripts/tally-tracker-votes.ts [--dry-run]
 * Env:   GITHUB_TOKEN (or GH_TOKEN), GITHUB_REPOSITORY, GRADUATES_OUT
 */
import fs from 'node:fs';
import path from 'node:path';
import { VOTE_LABEL, VOTE_REPO } from '../src/lib/vote.js';
import { addVoteLabel, graduates, runTally, type GhClient } from './lib/vote-tally.js';

const TALLY_PATH = path.join('public', '_tracker-votes', 'tally.json');
const dryRun = process.argv.includes('--dry-run');

async function main(): Promise<void> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || undefined;
  if (!token) console.warn('::warning::No GITHUB_TOKEN: unauthenticated API (60 requests/hour) and no labelling.');
  const client: GhClient = {
    repo: process.env.GITHUB_REPOSITORY || VOTE_REPO,
    token,
    fetch: (url, init) => fetch(url, init),
  };

  const r = await runTally(client, { tallyPath: TALLY_PATH, now: new Date(), write: !dryRun });
  const { tally } = r;
  console.log(`Scanned ${r.scanned} issues/PRs: ${r.votes.length} vote issue(s).`);
  for (const u of r.unknown) console.log(`  ignored #${u.number}: vote-slug "${u.slug}" is not a /vote candidate`);
  console.log(`${tally.totalVotes} vote(s) across ${tally.candidates.length} candidate(s) (threshold ${tally.threshold}).`);
  for (const c of tally.candidates) {
    console.log(`  ${c.slug}: ${c.votes}${c.votes >= tally.threshold ? ' [READY]' : ''} (issues ${c.issues.map((n) => `#${n}`).join(', ')})`);
  }

  if (dryRun) {
    console.log(`--dry-run: ${r.changed ? 'would write' : 'would leave'} ${TALLY_PATH}`);
    return;
  }
  console.log(r.changed ? `Wrote ${TALLY_PATH}.` : `Counts unchanged; ${TALLY_PATH} left as is (nothing to commit).`);

  fs.writeFileSync(process.env.GRADUATES_OUT || '/tmp/graduates.json', JSON.stringify(graduates(tally)));

  // The label the URL could not set. Counting does not depend on it, so a
  // failure here is a warning, not a failed run.
  if (token) {
    for (const v of r.votes.filter((x) => !x.hasLabel)) {
      try {
        await addVoteLabel(client, v.number);
        console.log(`Labelled #${v.number} ${VOTE_LABEL}.`);
      } catch (err) {
        console.warn(`::warning::Could not label #${v.number}: ${(err as Error).message}`);
      }
    }
  }
}

main().catch((err) => {
  console.error(`::error::Vote tally failed, nothing written: ${(err as Error).message}`);
  process.exit(1);
});
