/**
 * Usage: npx tsx scripts/ci/parse-triage-plan.ts <action-plan.json> <matrix-out.json>
 *
 * Reads the hourly triage agent's plan, drops entries whose tracker slug is
 * invalid or unusable (scripts/lib/triage-plan.ts), writes the matrix entries
 * to <matrix-out.json> and appends `has_actions` / `plan_json` to
 * $GITHUB_OUTPUT. Logs go to stderr: the inline version of this step
 * redirected stdout into $GITHUB_OUTPUT, so a "Dropping ..." log line landed
 * in the output file as a malformed entry.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTriagePlan } from '../lib/triage-plan.js';

const [planPath, outPath] = process.argv.slice(2);
if (!planPath || !outPath) {
  console.error('usage: parse-triage-plan.ts <action-plan.json> <matrix-out.json>');
  process.exit(2);
}

const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const { entries, dropped } = parseTriagePlan(plan, slug =>
  existsSync(join('trackers', slug, 'tracker.json')),
);

for (const d of dropped) {
  console.error(`::warning::Dropping ${d.type} entry for tracker slug ${d.slug}: ${d.reason}`);
}

const hasActions = entries.length > 0;
writeFileSync(outPath, JSON.stringify(entries));
const lines = `has_actions=${hasActions}\nplan_json=${JSON.stringify(entries)}\n`;
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
console.error(`has_actions=${hasActions} (${entries.length} entries, ${dropped.length} dropped)`);
