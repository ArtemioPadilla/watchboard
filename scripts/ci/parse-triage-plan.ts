/**
 * Usage: npx tsx scripts/ci/parse-triage-plan.ts <action-plan.json> <matrix-out.json>
 *
 * Reads the hourly triage agent's plan, drops entries whose tracker slug is
 * invalid or unusable (scripts/lib/triage-plan.ts), writes the matrix entries
 * to <matrix-out.json> and appends `has_actions` / `plan_json` to
 * $GITHUB_OUTPUT. Logs go to stderr: the inline version of this step
 * redirected stdout into $GITHUB_OUTPUT, so a "Dropping ..." log line landed
 * in the output file as a malformed entry.
 *
 * New-tracker decisions never reach the matrix: they go to the story queue
 * through the audit file (see actMatrix in scripts/lib/triage-plan.ts).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { actMatrix, parseTriagePlan } from '../lib/triage-plan.js';
import { isFrozen, type FreezerConfig } from '../lib/freezer.js';

const [planPath, outPath] = process.argv.slice(2);
if (!planPath || !outPath) {
  console.error('usage: parse-triage-plan.ts <action-plan.json> <matrix-out.json>');
  process.exit(2);
}

const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const configPath = (slug: string) => join('trackers', slug, 'tracker.json');
const readConfig = (slug: string): Record<string, unknown> | undefined => {
  try {
    return JSON.parse(readFileSync(configPath(slug), 'utf8'));
  } catch {
    return undefined;
  }
};
const { entries: kept, dropped } = parseTriagePlan(
  plan,
  slug => existsSync(configPath(slug)),
  slug => {
    const status = readConfig(slug)?.status;
    return typeof status === 'string' ? status : undefined;
  },
  // Frozen trackers (scripts/lib/freezer.ts) take no update until the light
  // scan thaws them; the thaw runs before the light scan dispatches this scan.
  slug => isFrozen(readConfig(slug) as FreezerConfig | undefined),
);

const { matrix: entries, queued } = actMatrix(kept);
for (const q of queued) {
  console.error(`::notice::new tracker ${q.tracker} goes to the story queue, not to the act matrix (docs/proposals/trackers-scout-raiz.md)`);
}

for (const d of dropped) {
  console.error(`::warning::Dropping ${d.type} entry for tracker slug ${d.slug}: ${d.reason}`);
}

const hasActions = entries.length > 0;
writeFileSync(outPath, JSON.stringify(entries));
const lines = `has_actions=${hasActions}\nplan_json=${JSON.stringify(entries)}\n`;
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
console.error(`has_actions=${hasActions} (${entries.length} entries, ${dropped.length} dropped)`);
