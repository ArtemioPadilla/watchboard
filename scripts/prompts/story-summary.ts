#!/usr/bin/env tsx
/**
 * prompts/story-summary.ts — the STORY SUMMARY block of the nightly and
 * hourly-scan act prompts (W10). Rendered per tracker into a step output
 * (scripts/ci/set-output-file.sh), never inlined in a workflow:
 *
 *   1. the rules for adding bullets to trackers/<slug>/data/coverage/summary.json,
 *      which scripts/coverage/check-bullets.ts enforces right after the agent;
 *   2. the current bullets of the tracker's last 7 days of events, with their
 *      ids, so a correction can name the bullet it supersedes.
 *
 * Usage: npx tsx scripts/prompts/story-summary.ts --slug <slug> --out <file>
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readSummary, summaryPath } from '../../src/lib/coverage/coverage-node';
import { BULLET_MAX_CHARS, MAX_NEW_PER_EVENT } from '../../src/lib/coverage/bullets';

export const MAX_EVENTS_LISTED = 12;

export function storySummaryInstructions(slug: string): string {
  return `STORY SUMMARY (optional, after your event work): for an event of this tracker that new reporting moved forward today, you may add up to ${MAX_NEW_PER_EVENT} bullets to ${summaryPath(slug)} — a JSON object {"version": 1, "events": {"<event id>": {"bullets": [...]}}}. Append each new bullet as {"text": "<one plain sentence, at most ${BULLET_MAX_CHARS} characters>", "sources": ["<URL that is already in that event's sources>"]}. A bullet states one reported fact (who said or did what, a figure, a reaction) and attributes it ("Reuters reports…", "the ministry said…"); every figure in it must appear in the event or in the cited page. Never edit or delete a bullet that has an "id": to correct one, append a new bullet with "supersedes": "<that id>". Do not add "id", "addedAt" or "pipeline" (a check stamps them and drops any bullet that breaks these rules). Do not repeat a bullet that is already there. Skip this step when nothing new was reported.`;
}

export function buildStorySummaryPrompt(slug: string, root = process.cwd(), today = new Date()): string {
  const lines = [storySummaryInstructions(slug)];
  const since = new Date(today.getTime() - 7 * 864e5).toISOString().slice(0, 10);
  const recent = new Set<string>();
  const dir = path.join(root, 'trackers', slug, 'data/events');
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(0, 10) >= since)) {
      try { for (const e of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { id?: string }[]) if (e?.id) recent.add(e.id); } catch { /* skip */ }
    }
  }
  const file = readSummary(slug, root, { fresh: true });
  const listed = Object.entries(file.events).filter(([id]) => recent.has(id)).slice(0, MAX_EVENTS_LISTED);
  if (listed.length) {
    lines.push('Current bullets (id: text):');
    for (const [id, e] of listed) {
      lines.push(`- ${id}`);
      for (const b of e.bullets.filter((x) => !x.supersededBy)) lines.push(`  ${b.id}: ${b.text}`);
    }
  }
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const slug = args[args.indexOf('--slug') + 1];
  const out = args[args.indexOf('--out') + 1];
  if (!slug || !out || !args.includes('--slug') || !args.includes('--out')) {
    console.error('usage: story-summary.ts --slug <slug> --out <file>');
    process.exit(2);
  }
  fs.writeFileSync(out, buildStorySummaryPrompt(slug) + '\n');
}
