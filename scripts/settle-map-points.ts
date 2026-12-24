#!/usr/bin/env tsx
/**
 * settle-map-points.ts — a map point or line that a run added or changed
 * stays only if it stands where its label says (scripts/lib/place-check.ts;
 * no network, no model). A new one that does not is left out: its event keeps
 * its page, and event-places.ts may still place it by its title. A changed
 * one goes back to what it was. Rows the run did not touch are never read as
 * its fault: `npm run validate-data` answers for the whole corpus.
 *
 * Usage: npx tsx scripts/settle-map-points.ts [--base HEAD] [--tracker <slug>] [--dry-run]
 * Exit 0 whatever it finds: a misplaced point must not cost the run its data.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseLocated, prop } from './lib/json-splice';
import type { PlaceIssue } from './lib/place-check';
import { trackerPlaceIssues } from './lib/place-check-node';

type Row = { id?: unknown };
export interface Outcome { tracker: string; id: string; action: 'left out' | 'put back'; reason: string }

/** The file without the rows at `bad`, or with their base text where they had one; every other byte stays. */
export function settleText(text: string, base: string | null, bad: ReadonlySet<string>): { text: string; done: Map<string, Outcome['action']> } {
  const done = new Map<string, Outcome['action']>();
  const items = (json: string) => {
    const root = parseLocated(json);
    return (root.kind === 'array' ? root.items : []).map((node) => {
      const id = prop(node, 'id')?.value;
      return { id: id?.kind === 'scalar' ? String(id.value) : '', start: node.start, end: node.end };
    });
  };
  const before = new Map(base === null ? [] : items(base).map((i) => [i.id, base.slice(i.start, i.end)]));
  const rows = items(text);
  const same = (a: string, b: string) => JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  const kept: string[] = [];
  for (const r of rows) {
    const now = text.slice(r.start, r.end);
    const was = before.get(r.id);
    if (!bad.has(r.id) || (was !== undefined && same(was, now))) kept.push(now);
    else if (was !== undefined) { kept.push(was); done.set(r.id, 'put back'); }
    else done.set(r.id, 'left out');
  }
  if (!done.size) return { text, done };
  const gap = rows.length > 1 ? text.slice(rows[0].end, rows[1].start) : ',\n  ';
  const out = kept.length ? text.slice(0, rows[0].start) + kept.join(gap) + text.slice(rows[rows.length - 1].end) : '[]\n';
  JSON.parse(out);
  return { text: out, done };
}

export function settle(root: string, opts: { base: string; tracker?: string; dryRun?: boolean; issuesOf?: (slug: string) => PlaceIssue[] }): Outcome[] {
  const issuesOf = opts.issuesOf ?? ((slug) => trackerPlaceIssues(slug, root));
  const out: Outcome[] = [];
  for (const slug of opts.tracker ? [opts.tracker] : readdirSync(join(root, 'trackers')).sort()) {
    const files = ['map-points.json', 'map-lines.json'].map((f) => `trackers/${slug}/data/${f}`).filter((f) => existsSync(join(root, f)));
    if (!files.length) continue;
    try {
      const reasons = new Map(issuesOf(slug).map((i) => [i.id, i.message]));
      if (!reasons.size) continue;
      for (const f of files) {
        const text = readFileSync(join(root, f), 'utf8');
        const rows = JSON.parse(text) as Row[];
        if (!rows.some((r) => reasons.has(String(r.id)))) continue;
        let base: string | null = null;
        try { base = execFileSync('git', ['show', `${opts.base}:${f}`], { cwd: root, encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* a new file */ }
        const r = settleText(text, base, new Set(reasons.keys()));
        for (const [id, action] of r.done) out.push({ tracker: slug, id, action, reason: reasons.get(id) ?? '' });
        if (r.done.size && !opts.dryRun) writeFileSync(join(root, f), r.text);
      }
    } catch (e) {
      console.log(`[map] ${slug}: not checked (${(e as Error).message.slice(0, 120)})`);
    }
  }
  return out;
}

export function main(argv: string[], root = process.cwd()): number {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker)) {
    console.error('[map] invalid --tracker');
    return 2;
  }
  const out = settle(root, { base: arg('--base') ?? 'HEAD', tracker, dryRun: argv.includes('--dry-run') });
  // One line, no control characters: ids and labels come from an agent.
  const cell = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 200);
  for (const o of out) console.log(`[map] ${o.action} ${o.tracker}/${cell(o.id)}: ${cell(o.reason)}`);
  console.log(`[map] ${out.length} misplaced point(s) or line(s)`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Map points away from the place they name\n\n| tracker | id | what | why |\n|---|---|---|---|\n${out.map((o) => `| ${o.tracker} | ${cell(o.id)} | ${o.action} | ${cell(o.reason)} |`).join('\n')}\n\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
