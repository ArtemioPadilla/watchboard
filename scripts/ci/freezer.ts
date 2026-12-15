/**
 * The freezer's light-scan half (rules in scripts/lib/freezer.ts).
 *
 *   npx tsx scripts/ci/freezer.ts thaw       # after the light scan, before its commit
 *   npx tsx scripts/ci/freezer.ts dispatch   # after the commit: nightly for $DISPATCH_SLUGS
 *
 * `thaw` reads every tracker.json, the triage log the scan just wrote and
 * public/_hourly/freezer-log.json; records freezes it has not logged yet;
 * thaws the frozen trackers whose recent coverage meets the rule (removes the
 * marker, writes `thawed`); and appends to GITHUB_OUTPUT:
 *   changed=<tracker.json paths it rewrote, space-separated>
 *   dispatch=<slugs whose nightly to ask for, comma-separated>
 * It asks GitHub whether a nightly is queued or running only when a nightly
 * would be dispatched, and dispatches nothing while one is (a new dispatch
 * would replace a pending run, which may be the scheduled nightly); such a
 * thaw is retried by later scans for DISPATCH_RETRY_HOURS.
 *
 * public/_hourly/freezer-log.json has one writer, light-scan.yml (ADR-0004).
 * Prune (tracker-lifecycle.yml) only writes the marker in tracker.json; this
 * step records the freeze the next time it runs.
 *
 * Options (thaw): --trackers-dir, --triage-log, --log, --now <ISO>.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';
import {
  emptyLog,
  freezerPass,
  parseFreezerLog,
  thawConfigText,
  type FreezerConfig,
  type ThawLogEntry,
  type TrackerState,
} from '../lib/freezer.js';
import { isValidTrackerSlug } from '../lib/triage-plan.js';

export const NIGHTLY_WORKFLOW = 'update-data.yml';

export interface Deps {
  gh: (args: string[]) => string;
  log: (msg: string) => void;
  output: (line: string) => void;
  env: NodeJS.ProcessEnv;
}

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
};

export function loadTrackers(dir: string): TrackerState[] {
  const out: TrackerState[] = [];
  if (!existsSync(dir)) return out;
  for (const slug of readdirSync(dir).sort()) {
    const config = readJson(join(dir, slug, 'tracker.json'));
    if (config && typeof config === 'object') out.push({ slug, config: config as FreezerConfig });
  }
  return out;
}

/** true/false from the run list; null when it cannot be read (then nothing is dispatched). */
export function nightlyInFlight(gh: Deps['gh'], log: Deps['log']): boolean | null {
  try {
    const runs = JSON.parse(gh(['run', 'list', '--workflow', NIGHTLY_WORKFLOW, '--limit', '20', '--json', 'status'])) as { status: string }[];
    return runs.some((r) => r.status !== 'completed');
  } catch (e) {
    log(`::warning::could not list ${NIGHTLY_WORKFLOW} runs (${(e as Error).message}); the thaw's nightly is deferred`);
    return null;
  }
}

function arg(argv: string[], name: string, fallback: string): string {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

export function runThaw(argv: string[], deps: Deps): number {
  const trackersDir = arg(argv, '--trackers-dir', 'trackers');
  const triagePath = arg(argv, '--triage-log', 'public/_hourly/triage-log.json');
  const logPath = arg(argv, '--log', 'public/_hourly/freezer-log.json');
  const now = new Date(arg(argv, '--now', new Date().toISOString()));
  if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date');

  const trackers = loadTrackers(trackersDir);
  const frozen = trackers.filter((t) => t.config.frozen && t.config.status === 'active');
  const prevLog = existsSync(logPath) ? parseFreezerLog(readJson(logPath)) : emptyLog();
  if (!frozen.length && !prevLog.entries.some((e) => e.type === 'thaw' && e.nightly === 'deferred')) {
    deps.log('freezer: no frozen tracker');
    deps.output('changed=');
    deps.output('dispatch=');
    return 0;
  }

  const triage = readJson(triagePath) as { entries?: ThawLogEntry[] } | undefined;
  const entries = Array.isArray(triage?.entries) ? triage!.entries : [];
  if (!entries.length) deps.log(`::warning::freezer: ${triagePath} has no entries; nothing can thaw this run`);

  const result = freezerPass({
    trackers,
    entries,
    log: prevLog,
    now,
    nightlyInFlight: () => nightlyInFlight(deps.gh, deps.log),
  });
  for (const n of result.notes) deps.log(`freezer: ${n}`);

  const changed: string[] = [];
  let failed = 0;
  const thawedSlugs = new Set<string>();
  for (const t of result.thaws) {
    const path = join(trackersDir, t.slug, 'tracker.json');
    try {
      const text = thawConfigText(readFileSync(path, 'utf8'), t.thawed);
      const parsed = TrackerConfigSchema.safeParse(JSON.parse(text));
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      writeFileSync(path, text);
      changed.push(path);
      thawedSlugs.add(t.slug);
      deps.log(`::notice::Thawed ${t.slug} (frozen since ${t.frozen.since}): ${t.decision.reason}`);
    } catch (e) {
      failed++;
      deps.log(`::error::could not thaw ${t.slug}: ${(e as Error).message}`);
    }
  }
  // A thaw that could not be written must not stay in the log as done.
  const log = {
    ...result.log,
    entries: result.log.entries.filter((e) => e.type !== 'thaw' || e.at !== now.toISOString() || thawedSlugs.has(e.slug)),
  };
  const dispatch = result.dispatch.filter((s) => isValidTrackerSlug(s) && (thawedSlugs.has(s) || !result.thaws.some((t) => t.slug === s)));

  const before = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  const text = JSON.stringify(log, null, 2) + '\n';
  if (text !== before) writeFileSync(logPath, text);

  deps.output(`changed=${changed.join(' ')}`);
  deps.output(`dispatch=${dispatch.join(',')}`);
  deps.log(`freezer: ${frozen.length} frozen, ${thawedSlugs.size} thawed, nightly to dispatch: ${dispatch.join(', ') || 'none'}`);
  return failed ? 1 : 0;
}

export function runDispatch(deps: Deps): number {
  const raw = (deps.env.DISPATCH_SLUGS ?? '').trim();
  if (!raw) {
    deps.log('freezer: no nightly to dispatch');
    return 0;
  }
  const slugs = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = slugs.filter((s) => !isValidTrackerSlug(s));
  if (bad.length) {
    deps.log(`::error::refusing to dispatch: invalid slug(s) ${JSON.stringify(bad).slice(0, 120)}`);
    return 1;
  }
  try {
    deps.gh(['workflow', 'run', NIGHTLY_WORKFLOW, '--ref', 'main', '-f', `tracker_slug=${slugs.join(',')}`]);
    deps.log(`Dispatched ${NIGHTLY_WORKFLOW} for ${slugs.join(', ')} (thawed)`);
    return 0;
  } catch (e) {
    deps.log(`::error::could not dispatch ${NIGHTLY_WORKFLOW} for ${slugs.join(', ')}: ${(e as Error).message}. The trackers are thawed; the scheduled nightly takes them when due.`);
    return 1;
  }
}

export function main(argv: string[], deps: Deps): number {
  const [cmd, ...rest] = argv;
  if (cmd === 'thaw') return runThaw(rest, deps);
  if (cmd === 'dispatch') return runDispatch(deps);
  deps.log('usage: freezer.ts thaw [--trackers-dir d] [--triage-log f] [--log f] [--now ISO] | dispatch');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(
    main(process.argv.slice(2), {
      gh: (a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
      log: (m) => console.log(m),
      output: (line) => {
        if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line + '\n');
      },
      env: process.env,
    }),
  );
}
