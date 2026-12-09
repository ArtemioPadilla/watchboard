/**
 * Usage:
 *   npx tsx scripts/ci/tracker-template.ts scaffold <slug> <kind>
 *   npx tsx scripts/ci/tracker-template.ts check    <slug>
 *
 * The shock templates (D-03) for init-tracker.yml's `template` input:
 *
 *   scaffold  writes trackers/<slug>/ from src/data/tracker-templates/<kind>.json
 *             with `status: "active"` (init-tracker publishes on success) and
 *             the start date in START_DATE, then writes the agent's brief to
 *             BRIEF_FILE (default /tmp/tracker-template-brief.md). <kind> is
 *             war | disaster | election | political-crisis. Exits 1 when the
 *             scaffold cannot be written: the operator asked for a template.
 *   check     validates trackers/<slug>/tracker.json against
 *             TrackerConfigSchema and, if it was scaffolded, refuses one that
 *             still holds template placeholders. Exits 1 on either.
 *
 * The hourly scan's draft path uses scripts/ci/draft-tracker.ts instead,
 * which picks the kind from the triage entry.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';
import { isValidTrackerSlug } from '../lib/triage-plan.js';
import {
  TRACKER_TEMPLATE_KINDS,
  assertTemplateFilled,
  isTemplateKind,
  loadTemplate,
  renderTemplateBrief,
  writeScaffold,
} from '../lib/tracker-templates.js';

export interface Deps {
  env: NodeJS.ProcessEnv;
  root: string;
  log: (msg: string) => void;
  templateRoot?: string;
  now?: () => Date;
}

export function main(argv: string[], deps: Deps): number {
  const [cmd, slug, kind] = argv;
  const usage = () => {
    deps.log(`usage: tracker-template.ts scaffold <slug> <${TRACKER_TEMPLATE_KINDS.join('|')}> | check <slug>`);
    return 2;
  };
  if (!isValidTrackerSlug(slug)) return usage();

  if (cmd === 'scaffold') {
    if (!isTemplateKind(kind)) return usage();
    const startDate = deps.env.START_DATE || (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
    try {
      const t = loadTemplate(kind, deps.templateRoot ?? deps.root);
      const written = writeScaffold(deps.root, t, { slug, startDate, status: 'active' }, deps.now?.());
      writeFileSync(deps.env.BRIEF_FILE || '/tmp/tracker-template-brief.md', renderTemplateBrief(t, slug));
      deps.log(`Scaffolded ${slug} from the ${kind} template v${t.version}: ${written.join(', ')}`);
      return 0;
    } catch (e) {
      deps.log(`::error::could not scaffold ${slug} from the ${kind} template: ${(e as Error).message}`);
      return 1;
    }
  }

  if (cmd === 'check') {
    const path = join(deps.root, 'trackers', slug, 'tracker.json');
    let config: Record<string, unknown>;
    try {
      config = JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
      deps.log(`::error::cannot read ${path}: ${(e as Error).message}`);
      return 1;
    }
    const parsed = TrackerConfigSchema.safeParse(config);
    if (!parsed.success) {
      for (const i of parsed.error.issues) deps.log(`::error::tracker.json ${i.path.join('.') || '(root)'}: ${i.message}`);
      return 1;
    }
    try {
      assertTemplateFilled(config, deps.templateRoot ?? deps.root);
    } catch (e) {
      deps.log(`::error::${slug}: ${(e as Error).message}`);
      return 1;
    }
    deps.log(`✓ trackers/${slug}/tracker.json passes TrackerConfigSchema${config.template ? ' and has no template placeholders left' : ''}`);
    return 0;
  }

  return usage();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2), { env: process.env, root: process.cwd(), log: msg => console.log(msg) }));
}
