/**
 * Usage:
 *   npx tsx scripts/ci/prune-candidates.ts --dry-run          # list, file nothing
 *   npx tsx scripts/ci/prune-candidates.ts                    # file "[Prune] Archive candidate" issues
 *
 * Options:
 *   --trackers-dir <dir>   default: trackers
 *   --now <YYYY-MM-DD>     evaluate as of this date (default: today, UTC)
 *   --include-archived     also judge archived trackers; implies --dry-run.
 *                          For audits: shows whether the rule would have
 *                          caught trackers a human already archived.
 *   --max-issues <n>       default PRUNE_MAX_ISSUES_PER_RUN
 *
 * Rules live in scripts/lib/prune.ts. Filing needs `gh` with issues:write.
 * Exits 1 when the existing-issue lookup fails (filing blind would duplicate
 * every open proposal) or when any issue could not be created.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ISSUE_FOOTER } from '../lib/draft-tracker.js';
import {
  PRUNE_MAX_ISSUES_PER_RUN,
  archiveIssueTitle,
  buildArchiveIssueBody,
  evaluateTracker,
  existingIssueBlock,
  rankCandidates,
  type ExistingIssue,
  type PruneInput,
  type PruneVerdict,
} from '../lib/prune.js';

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
};

export function loadInputs(trackersDir: string): PruneInput[] {
  const out: PruneInput[] = [];
  for (const slug of readdirSync(trackersDir).sort()) {
    const config = readJson(join(trackersDir, slug, 'tracker.json')) as Record<string, any> | undefined;
    if (!config || typeof config !== 'object') continue;
    const data = join(trackersDir, slug, 'data');
    const eventsDir = join(data, 'events');
    const log = (readJson(join(data, 'update-log.json')) ?? {}) as Record<string, unknown>;
    out.push({
      slug,
      name: typeof config.name === 'string' ? config.name : slug,
      status: String(config.status),
      temporal: config.temporal === 'historical' ? 'historical' : 'live',
      startDate: typeof config.startDate === 'string' ? config.startDate : undefined,
      hasUpdatePolicy: !!config.ai?.updatePolicy,
      eventFiles: existsSync(eventsDir) ? readdirSync(eventsDir) : [],
      digests: readJson(join(data, 'digests.json')),
      consecutiveQuietRuns: typeof log.consecutiveQuietRuns === 'number' ? log.consecutiveQuietRuns : 0,
      lastRun: typeof log.lastRun === 'string' ? log.lastRun : undefined,
    });
  }
  return out;
}

export function table(verdicts: PruneVerdict[]): string {
  const rows = verdicts.map(
    v =>
      `| \`${v.slug}\` | ${v.lastEvent.date ?? '—'} | ${v.daysSinceEvent ?? '—'} | ${v.quietRuns} | ${v.hasUpdatePolicy ? 'yes' : 'no'} | ${v.reasons.join('; ')} |`,
  );
  return ['| Tracker | Last event | Days | Quiet runs | Policy | Why |', '|---|---|---|---|---|---|', ...rows].join('\n');
}

interface Args {
  dryRun: boolean;
  trackersDir: string;
  now: Date;
  includeArchived: boolean;
  maxIssues: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    dryRun: false,
    trackersDir: 'trackers',
    now: new Date(),
    includeArchived: false,
    maxIssues: PRUNE_MAX_ISSUES_PER_RUN,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--include-archived') args.includeArchived = args.dryRun = true;
    else if (a === '--trackers-dir') args.trackersDir = argv[++i];
    else if (a === '--now') args.now = new Date(`${argv[++i]}T12:00:00Z`);
    else if (a === '--max-issues') args.maxIssues = Number(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (Number.isNaN(args.now.getTime())) throw new Error('--now must be YYYY-MM-DD');
  if (!Number.isInteger(args.maxIssues) || args.maxIssues < 0) throw new Error('--max-issues must be a non-negative integer');
  return args;
}

export interface Deps {
  gh: (args: string[]) => string;
  log: (msg: string) => void;
  summary: (md: string) => void;
}

export function run(argv: string[], deps: Deps): number {
  const { gh, log, summary } = deps;
  const args = parseArgs(argv);
  const verdicts = loadInputs(args.trackersDir).map(t =>
    evaluateTracker(t, args.now, { includeArchived: args.includeArchived }),
  );
  for (const v of verdicts) {
    if (v.skipped) continue;
    log(
      `${v.candidate ? 'CANDIDATE' : 'ok       '} ${v.slug}: lastEvent=${v.lastEvent.date ?? 'none'}` +
        ` days=${v.daysSinceEvent ?? '-'} quietRuns=${v.quietRuns}${v.candidate ? ` — ${v.reasons.join('; ')}` : ''}`,
    );
  }
  const candidates = rankCandidates(verdicts);
  const judged = verdicts.filter(v => !v.skipped).length;
  log(`Prune: ${candidates.length} candidate(s) among ${judged} judged trackers (${verdicts.length - judged} skipped: historical/inactive)`);
  summary(`## Prune — ${candidates.length} archive candidate(s)\n\n${candidates.length ? table(candidates) : '_None._'}\n`);

  if (args.dryRun) {
    log('Dry run: no issues filed');
    return 0;
  }

  let existing: ExistingIssue[];
  try {
    existing = JSON.parse(
      gh(['issue', 'list', '--state', 'all', '--search', '"[Prune] Archive candidate" in:title', '--limit', '500',
        '--json', 'number,title,state,closedAt']),
    );
  } catch (e) {
    log(`::error::could not list existing Prune issues, refusing to file blind: ${(e as Error).message}`);
    return 1;
  }

  for (const label of ['prune', 'auto-triage']) {
    try {
      gh(['label', 'create', label, '--force']);
    } catch {
      /* the unlabelled fallback below still files the issue */
    }
  }

  const dir = mkdtempSync(join(tmpdir(), 'prune-'));
  let filed = 0;
  let failed = 0;
  const deferred: string[] = [];
  for (const v of candidates) {
    const block = existingIssueBlock(existing, v.slug, args.now);
    if (block) {
      log(`Skipping ${v.slug}: ${block}`);
      continue;
    }
    if (filed >= args.maxIssues) {
      deferred.push(v.slug);
      continue;
    }
    const bodyFile = join(dir, `${v.slug}.md`);
    writeFileSync(bodyFile, buildArchiveIssueBody(v, ISSUE_FOOTER));
    const base = ['issue', 'create', '--title', archiveIssueTitle(v.slug), '--body-file', bodyFile];
    try {
      try {
        log(gh([...base, '--label', 'prune,auto-triage']).trim());
      } catch {
        log(`::warning::label(s) rejected for ${v.slug}, creating the issue without labels`);
        log(gh(base).trim());
      }
      filed++;
    } catch (e) {
      log(`::error::failed to file archive issue for ${v.slug}: ${(e as Error).message}`);
      failed++;
    }
  }
  if (deferred.length) log(`Deferred to next run (cap ${args.maxIssues}): ${deferred.join(', ')}`);
  summary(`Filed ${filed} issue(s); ${failed} failed; ${deferred.length} deferred.\n`);
  log(`Prune complete: filed ${filed}, failed ${failed}, deferred ${deferred.length}`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(
    run(process.argv.slice(2), {
      gh: a => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
      log: m => console.log(m),
      summary: md => {
        if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
      },
    }),
  );
}
