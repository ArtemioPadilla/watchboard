/**
 * Usage:
 *   npx tsx scripts/ci/prune-candidates.ts --dry-run          # list, freeze nothing
 *   npx tsx scripts/ci/prune-candidates.ts                    # freeze the candidates
 *
 * Options:
 *   --trackers-dir <dir>   default: trackers
 *   --now <YYYY-MM-DD>     evaluate as of this date (default: today, UTC)
 *   --include-archived     also judge archived trackers; implies --dry-run.
 *                          For audits: shows whether the rule would have
 *                          caught trackers a human already archived.
 *
 * Rules live in scripts/lib/prune.ts; the freezer in scripts/lib/freezer.ts.
 * A candidate gets `"frozen": {"since", "reason"}` in its tracker.json (layout
 * kept, validated against TrackerConfigSchema before writing); nothing is
 * filed. The paths it rewrote go to GITHUB_OUTPUT as `frozen=<paths>` for the
 * workflow's commit. Exits 1 when any freeze could not be written.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';
import { freezeConfigText } from '../lib/freezer.js';
import {
  evaluateTracker,
  pruneFreezeMarker,
  rankCandidates,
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
    if (!config || typeof config !== 'object' || config.catchAll) continue;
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
      frozenSince: typeof config.frozen?.since === 'string' ? config.frozen.since : undefined,
      thawedAt: typeof config.thawed?.at === 'string' ? config.thawed.at : undefined,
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
}

function parseArgs(argv: string[]): Args {
  const args: Args = { dryRun: false, trackersDir: 'trackers', now: new Date(), includeArchived: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--include-archived') args.includeArchived = args.dryRun = true;
    else if (a === '--trackers-dir') args.trackersDir = argv[++i];
    else if (a === '--now') args.now = new Date(`${argv[++i]}T12:00:00Z`);
    else throw new Error(`unknown argument ${a}`);
  }
  if (Number.isNaN(args.now.getTime())) throw new Error('--now must be YYYY-MM-DD');
  return args;
}

export interface Deps {
  log: (msg: string) => void;
  summary: (md: string) => void;
  output?: (line: string) => void;
}

export function run(argv: string[], deps: Deps): number {
  const { log, summary } = deps;
  const output = deps.output ?? (() => {});
  const args = parseArgs(argv);
  const verdicts = loadInputs(args.trackersDir).map(t =>
    evaluateTracker(t, args.now, { includeArchived: args.includeArchived }),
  );
  for (const v of verdicts) {
    if (v.skipped) {
      if (/^(frozen|thawed)/.test(v.skipped)) log(`skipped   ${v.slug}: ${v.skipped}`);
      continue;
    }
    log(
      `${v.candidate ? 'CANDIDATE' : 'ok       '} ${v.slug}: lastEvent=${v.lastEvent.date ?? 'none'}` +
        ` days=${v.daysSinceEvent ?? '-'} quietRuns=${v.quietRuns}${v.candidate ? ` — ${v.reasons.join('; ')}` : ''}`,
    );
  }
  const candidates = rankCandidates(verdicts);
  const judged = verdicts.filter(v => !v.skipped).length;
  const frozenAlready = verdicts.filter(v => v.skipped?.startsWith('frozen')).length;
  const inGrace = verdicts.filter(v => v.skipped?.startsWith('thawed')).length;
  log(`Prune: ${candidates.length} candidate(s) among ${judged} judged trackers (${frozenAlready} already frozen, ${inGrace} in post-thaw grace)`);

  if (args.dryRun) {
    summary(`## Prune — ${candidates.length} freeze candidate(s) (dry run)\n\n${candidates.length ? table(candidates) : '_None._'}\n`);
    log('Dry run: nothing frozen');
    output('frozen=');
    return 0;
  }

  const written: string[] = [];
  let failed = 0;
  for (const v of candidates) {
    const path = join(args.trackersDir, v.slug, 'tracker.json');
    try {
      const text = freezeConfigText(readFileSync(path, 'utf8'), pruneFreezeMarker(v, args.now));
      const parsed = TrackerConfigSchema.safeParse(JSON.parse(text));
      if (!parsed.success) throw new Error(parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
      writeFileSync(path, text);
      written.push(path);
      log(`Froze ${v.slug}: ${v.reasons.join('; ')}`);
    } catch (e) {
      failed++;
      log(`::error::could not freeze ${v.slug}: ${(e as Error).message}`);
    }
  }
  // One line in the weekly summary: freezing is reversible and needs nobody.
  summary(
    `## Prune — froze ${written.length} tracker(s)${failed ? `, ${failed} failed` : ''}; ${frozenAlready} were already frozen, ${inGrace} in post-thaw grace\n\n` +
      (candidates.length ? table(candidates) + '\n' : ''),
  );
  output(`frozen=${written.join(' ')}`);
  log(`Prune complete: froze ${written.length}, failed ${failed}`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(
    run(process.argv.slice(2), {
      log: m => console.log(m),
      summary: md => {
        if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
      },
      output: line => {
        if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line + '\n');
      },
    }),
  );
}
