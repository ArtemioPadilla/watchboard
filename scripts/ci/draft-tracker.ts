/**
 * Usage:
 *   npx tsx scripts/ci/draft-tracker.ts scaffold <slug>
 *   npx tsx scripts/ci/draft-tracker.ts mark     <slug>
 *   npx tsx scripts/ci/draft-tracker.ts issue    <slug>
 *   npx tsx scripts/ci/draft-tracker.ts approve  <slug>
 *
 * The deterministic halves of the hourly scan's new_tracker gate (E7-04) and
 * of the shock templates (D-03):
 *
 *   scaffold  picks a shock template (war, disaster, election,
 *             political-crisis) for the triage entry in ENTRY_DATA and
 *             writes trackers/<slug>/ from it as a draft, so the create agent
 *             only fills the topic-specific fields. Always writes the agent's
 *             brief to BRIEF_FILE (default /tmp/tracker-template-brief.md);
 *             when no template fits, or the scaffold fails, the brief says to
 *             build the tracker from scratch and the step still succeeds.
 *   mark      forces trackers/<slug>/tracker.json to `status: "draft"`, adds
 *             an `ai.updatePolicy` when the model left it out, validates the
 *             result against TrackerConfigSchema and, for a scaffolded
 *             tracker, refuses one that still holds template placeholders.
 *             Exits 1 on an invalid config.
 *   issue     opens the "[Draft] New tracker awaiting approval" issue. Exits 1
 *             when the issue could not be opened, because a draft nobody is
 *             told about is a tracker that never ships and never alerts.
 *   approve   draft -> active, validated like `mark`, and drops the
 *             update-log's `lastRun` so the next nightly takes the tracker
 *             instead of skipping it as updated less than a day ago. Run by
 *             approve-tracker.yml, which commits, deploys and dispatches the
 *             first update.
 *
 * `issue` reads ENTRY_DATA (the untrusted plan entry), SHOULD_SEED,
 * GITHUB_REPOSITORY and RUN_URL from the environment, and needs `gh` with a
 * token that has issues:write. `scaffold` reads ENTRY_DATA and BRIEF_FILE.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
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
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';
import {
  assertTemplateFilled,
  loadTemplate,
  pickTemplateKind,
  renderTemplateBrief,
  writeScaffold,
} from '../lib/tracker-templates.js';

export type Gh = (args: string[]) => string;

export interface Deps {
  gh: Gh;
  env: NodeJS.ProcessEnv;
  root: string;
  log: (msg: string) => void;
  /** Where src/data/tracker-templates/ lives; defaults to `root`. */
  templateRoot?: string;
  /** Clock for the scaffold's start date; defaults to now. */
  now?: () => Date;
}

export const DEFAULT_BRIEF_FILE = '/tmp/tracker-template-brief.md';

const FROM_SCRATCH_BRIEF = (why: string) =>
  `TEMPLATE: none (${why}). trackers/<slug>/ does not exist yet: build tracker.json and the data files from scratch as described below.\n`;

export function scaffold(slug: string, deps: Deps): number {
  const briefFile = deps.env.BRIEF_FILE || DEFAULT_BRIEF_FILE;
  let entry: unknown = {};
  try {
    entry = JSON.parse(deps.env.ENTRY_DATA || '{}');
  } catch {
    deps.log('::warning::ENTRY_DATA is not JSON; no template can be picked');
  }
  const kind = pickTemplateKind(entry);
  if (!kind) {
    deps.log(`No shock template fits ${slug}; the agent builds it from scratch`);
    writeFileSync(briefFile, FROM_SCRATCH_BRIEF('no shock template fits this story'));
    return 0;
  }
  try {
    const t = loadTemplate(kind, deps.templateRoot ?? deps.root);
    const startDate = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
    const written = writeScaffold(deps.root, t, { slug, startDate, status: 'draft' }, deps.now?.());
    writeFileSync(briefFile, renderTemplateBrief(t, slug));
    deps.log(`Scaffolded ${slug} from the ${kind} template v${t.version} (${written.length} files)`);
  } catch (e) {
    // Fail open: the from-scratch path still produces a draft for a human to
    // review, and a lost shock tracker is the outcome this exists to prevent.
    deps.log(`::warning::could not scaffold ${slug} from the ${kind} template: ${(e as Error).message}`);
    writeFileSync(briefFile, FROM_SCRATCH_BRIEF(`the ${kind} template could not be applied`));
  }
  return 0;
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

  // The hourly act job stamps lastRun when it creates the draft, and the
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

const COMMANDS = ['scaffold', 'mark', 'issue', 'approve'] as const;

export function main(argv: string[], deps: Deps): number {
  const [cmd, slug] = argv;
  if (!isValidTrackerSlug(slug) || !(COMMANDS as readonly string[]).includes(cmd)) {
    deps.log(`usage: draft-tracker.ts ${COMMANDS.join('|')} <slug>`);
    return 2;
  }
  if (cmd === 'scaffold') return scaffold(slug, deps);
  if (cmd === 'mark') return mark(slug, deps);
  if (cmd === 'approve') return approve(slug, deps);
  return openIssue(slug, deps);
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
