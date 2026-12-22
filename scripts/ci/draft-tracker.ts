/**
 * Usage:
 *   npx tsx scripts/ci/draft-tracker.ts mark     <slug>
 *   npx tsx scripts/ci/draft-tracker.ts approve  <slug>
 *
 * The deterministic half of the draft gate (E7-04):
 *
 *   mark      forces trackers/<slug>/tracker.json to `status: "draft"`, adds
 *             an `ai.updatePolicy` when the model left it out, validates the
 *             result against TrackerConfigSchema and, for a scaffolded
 *             tracker, refuses one that still holds template placeholders.
 *             Exits 1 on an invalid config. Run by init-tracker.yml with
 *             `draft=true` (the story-queue board).
 *   approve   draft -> active, validated like `mark`, and drops the
 *             update-log's `lastRun` so the next nightly takes the tracker
 *             instead of skipping it as updated less than a day ago. Run by
 *             approve-tracker.yml, which commits, deploys and dispatches the
 *             first update.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isValidTrackerSlug } from '../lib/triage-plan.js';
import { markAsDraft } from '../lib/draft-tracker.js';
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';
import { assertTemplateFilled } from '../lib/tracker-templates.js';

export interface Deps {
  root: string;
  log: (msg: string) => void;
  /** Where src/data/tracker-templates/ lives; defaults to `root`. */
  templateRoot?: string;
}

/**
 * The light scan routes news to a tracker through its `tags` (with `name` and
 * `ai.searchContext`, src/lib/keyword-match.ts); tests/tracker-routability.test.ts
 * requires them on every active tracker. serbia-explosives-factory-blast was
 * approved on 2026-12-15 without any, so no alert could reach it and every
 * PR's vitest job failed. A draft is refused until it has some.
 */
export function assertHasTags(config: Record<string, unknown>): void {
  const tags = config.tags;
  if (!Array.isArray(tags) || tags.filter((t) => typeof t === 'string' && t.trim()).length === 0) {
    throw new Error('tracker.json has no tags: add 3-10 (places, actors, the event) so the light scan can route news to it');
  }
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
    assertTemplateFilled(config, deps.templateRoot ?? deps.root);
    assertHasTags(config);
    writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
    deps.log(changes.length ? `Marked ${slug} as draft: ${changes.join('; ')}` : `${slug} was already a valid draft`);
    return 0;
  } catch (e) {
    deps.log(`::error::${slug}: ${(e as Error).message}`);
    return 1;
  }
}

export function approve(slug: string, deps: Deps): number {
  const path = configPath(deps.root, slug);
  let config: Record<string, unknown>;
  try {
    config = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    deps.log(`::error::cannot read ${path}: ${(e as Error).message}`);
    return 1;
  }
  if (config.status === 'active') {
    deps.log(`${slug} is already active; nothing to approve`);
    return 0;
  }
  if (config.status !== 'draft') {
    deps.log(`::error::${slug} has status ${JSON.stringify(config.status)}; only a draft can be approved`);
    return 1;
  }
  config.status = 'active';
  const parsed = TrackerConfigSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 8).map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    deps.log(`::error::${slug}: tracker.json fails TrackerConfigSchema: ${issues}`);
    return 1;
  }
  try {
    assertTemplateFilled(config, deps.templateRoot ?? deps.root);
    assertHasTags(config);
  } catch (e) {
    deps.log(`::error::${slug}: ${(e as Error).message}`);
    return 1;
  }
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n');

  // The run that creates a draft stamps lastRun, and the
  // nightly resolve skips a tracker updated less than a day ago: without this
  // an approved shock tracker waited for the second nightly after approval.
  const logPath = join(deps.root, 'trackers', slug, 'data', 'update-log.json');
  if (existsSync(logPath)) {
    try {
      const log = JSON.parse(readFileSync(logPath, 'utf8')) as Record<string, unknown>;
      delete log.lastRun;
      delete log.lastNightlyRun;
      log.consecutiveQuietRuns = 0;
      writeFileSync(logPath, JSON.stringify(log, null, 2) + '\n');
    } catch (e) {
      deps.log(`::warning::could not reset ${logPath}: ${(e as Error).message}`);
    }
  }
  deps.log(`Approved ${slug}: status "active"; the next nightly and hourly scan pick it up`);
  return 0;
}

const COMMANDS = ['mark', 'approve'] as const;

export function main(argv: string[], deps: Deps): number {
  const [cmd, slug] = argv;
  if (!isValidTrackerSlug(slug) || !(COMMANDS as readonly string[]).includes(cmd)) {
    deps.log(`usage: draft-tracker.ts ${COMMANDS.join('|')} <slug>`);
    return 2;
  }
  return cmd === 'mark' ? mark(slug, deps) : approve(slug, deps);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2), { root: process.cwd(), log: (msg) => console.log(msg) }));
}
