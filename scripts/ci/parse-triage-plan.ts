/**
 * Usage: npx tsx scripts/ci/parse-triage-plan.ts <action-plan.json> <matrix-out.json>
 *          [--state <heavy-state.json> --candidates <hourly-candidates.json> --queue <pending-candidates.json>]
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
 *
 * With --state, in savings mode, updates for topics few people read wait there
 * up to a day and go together (scripts/lib/quiet-topics.ts).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { actMatrix, parseTriagePlan } from '../lib/triage-plan.js';
import { holdQuiet, type QuietState } from '../lib/quiet-topics.js';
import { topicReaders } from '../lib/topic-readers.js';
import { HIGH_THRESHOLD } from '../../src/lib/keyword-match.js';
import { loadPending } from '../hourly-types.js';
import { savingsMode } from './savings-mode.js';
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

const { matrix, queued } = actMatrix(kept);
const flag = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const statePath = flag('--state');
let entries = matrix;
if (statePath && existsSync(statePath) && savingsMode()) {
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as { quiet?: QuietState };
  const candidatesPath = flag('--candidates');
  const candidates: { url?: string; relevance?: number }[] = candidatesPath && existsSync(candidatesPath) ? JSON.parse(readFileSync(candidatesPath, 'utf8')) : [];
  // What the light scan queued carries its score on the queue entry; what this scan polled, on the candidate.
  const queuePath = flag('--queue');
  const alerts = new Set([
    ...candidates.flatMap((c) => (c.url && (c.relevance ?? 0) >= HIGH_THRESHOLD ? [c.url] : [])),
    ...(queuePath ? loadPending(queuePath).entries.flatMap((e) => (e.score >= HIGH_THRESHOLD ? [e.candidate.url] : [])) : []),
  ]);
  const q = holdQuiet({
    matrix,
    state: state.quiet,
    readers: topicReaders(process.cwd()),
    exempt: (slug) => readConfig(slug)?.catchAll === true,
    urgent: (data) => ((JSON.parse(data) as { events?: { sources?: unknown }[] }).events ?? []).some((e) => Array.isArray(e.sources) && e.sources.some((u) => alerts.has(u as string))),
    open: (slug) => readConfig(slug)?.status === 'active' && !isFrozen(readConfig(slug) as FreezerConfig | undefined),
    now: new Date(),
  });
  entries = q.run;
  writeFileSync(statePath, JSON.stringify({ ...state, quiet: q.state }, null, 2) + '\n');
  if (q.heldNow.length) console.error(`::notice::few readers, one session a day: ${q.heldNow.join(', ')} wait(s)`);
  if (q.released.length) console.error(`::notice::goes now with what waited: ${q.released.join(', ')}`);
}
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
