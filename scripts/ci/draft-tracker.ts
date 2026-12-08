/**
 * Usage:
 *   npx tsx scripts/ci/draft-tracker.ts mark  <slug>
 *   npx tsx scripts/ci/draft-tracker.ts issue <slug>
 *
 * The two deterministic halves of the hourly scan's new_tracker gate (E7-04):
 *
 *   mark   forces trackers/<slug>/tracker.json to `status: "draft"`, adds an
 *          `ai.updatePolicy` when the model left it out, and validates the
 *          result against TrackerConfigSchema. Exits 1 on an invalid config.
 *   issue  opens the "[Draft] New tracker awaiting approval" issue. Exits 1
 *          when the issue could not be opened, because a draft nobody is told
 *          about is a tracker that never ships and never alerts.
 *
 * `issue` reads ENTRY_DATA (the untrusted plan entry), SHOULD_SEED,
 * GITHUB_REPOSITORY and RUN_URL from the environment, and needs `gh` with a
 * token that has issues:write.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isValidTrackerSlug } from '../lib/triage-plan.js';
import {
  DRAFT_ISSUE_LABELS,
  approvalIssueTitle,
  buildApprovalIssueBody,
  markAsDraft,
} from '../lib/draft-tracker.js';

export type Gh = (args: string[]) => string;

export interface Deps {
  gh: Gh;
  env: NodeJS.ProcessEnv;
  root: string;
  log: (msg: string) => void;
}

const configPath = (root: string, slug: string) => join(root, 'trackers', slug, 'tracker.json');

export function mark(slug: string, deps: Deps): number {
  const path = configPath(deps.root, slug);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    deps.log(`::error::cannot read ${path}: ${(e as Error).message}`);
    return 1;
  }
  try {
    const { config, changes } = markAsDraft(raw);
    writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
    deps.log(changes.length ? `Marked ${slug} as draft: ${changes.join('; ')}` : `${slug} was already a valid draft`);
    return 0;
  } catch (e) {
    deps.log(`::error::${slug}: ${(e as Error).message}`);
    return 1;
  }
}

export function openIssue(slug: string, deps: Deps): number {
  const { gh, env, log } = deps;
  let config: Record<string, unknown>;
  try {
    config = JSON.parse(readFileSync(configPath(deps.root, slug), 'utf8'));
  } catch (e) {
    log(`::error::cannot read tracker.json for ${slug}: ${(e as Error).message}`);
    return 1;
  }
  if (config.status !== 'draft') {
    // `mark` runs before the commit; reaching here with anything else means
    // the gate was bypassed and the tracker may already be public.
    log(`::error::${slug} has status ${JSON.stringify(config.status)}, expected "draft"`);
    return 1;
  }

  let entry: unknown = {};
  try {
    entry = JSON.parse(env.ENTRY_DATA || '{}');
  } catch {
    log('::warning::ENTRY_DATA is not JSON; the issue will carry no trigger summary');
  }

  const title = approvalIssueTitle(slug);
  try {
    const open = JSON.parse(
      gh(['issue', 'list', '--state', 'open', '--search', `"${title}" in:title`, '--limit', '20', '--json', 'number,title']),
    ) as { number: number; title: string }[];
    const dup = open.find(i => i.title === title);
    if (dup) {
      log(`Approval issue already open for ${slug}: #${dup.number}`);
      return 0;
    }
  } catch (e) {
    // A failed lookup must not block the issue: a duplicate can be closed, a
    // missing one leaves the draft unseen.
    log(`::warning::could not check for an existing approval issue: ${(e as Error).message}`);
  }

  const body = buildApprovalIssueBody({
    slug,
    config,
    entry,
    seedRequested: env.SHOULD_SEED === 'true',
    repo: env.GITHUB_REPOSITORY || 'OWNER/REPO',
    runUrl: env.RUN_URL || undefined,
  });
  const bodyFile = join(mkdtempSync(join(tmpdir(), 'draft-issue-')), 'body.md');
  writeFileSync(bodyFile, body);
  const base = ['issue', 'create', '--title', title, '--body-file', bodyFile];

  for (const label of DRAFT_ISSUE_LABELS) {
    try {
      gh(['label', 'create', label, '--force']);
    } catch {
      /* the unlabelled fallback below still files the issue */
    }
  }
  try {
    log(gh([...base, '--label', DRAFT_ISSUE_LABELS.join(',')]).trim());
  } catch {
    log('::warning::label(s) rejected, creating the approval issue without labels');
    try {
      log(gh(base).trim());
    } catch (e) {
      log(`::error::could not open the approval issue for draft tracker ${slug}: ${(e as Error).message}`);
      return 1;
    }
  }
  log(`Opened approval issue for draft tracker ${slug}`);
  return 0;
}

export function main(argv: string[], deps: Deps): number {
  const [cmd, slug] = argv;
  if (!isValidTrackerSlug(slug) || (cmd !== 'mark' && cmd !== 'issue')) {
    deps.log('usage: draft-tracker.ts mark|issue <slug>');
    return 2;
  }
  return cmd === 'mark' ? mark(slug, deps) : openIssue(slug, deps);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(
    main(process.argv.slice(2), {
      gh: args => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
      env: process.env,
      root: process.cwd(),
      log: msg => console.log(msg),
    }),
  );
}
