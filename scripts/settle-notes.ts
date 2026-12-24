#!/usr/bin/env tsx
/**
 * settle-notes.ts — the notes under figures, victims and disputed questions
 * say how things are, not how they were going to be (plan 2.6, 2.7). No model.
 *
 *   - a sentence that announces something for a day two weeks gone leaves the
 *     note, when the note says something else too (src/lib/past-plans.ts);
 *   - the answer to a disputed question longer than RESOLUTION_MAX is the
 *     run's log: it keeps the two sentences a reader is shown
 *     (claimStanding, src/lib/claim-status.ts). The longest had 17,090
 *     characters, and nobody could translate it.
 *
 * Nightly finalize and hourly act job, before Zod.
 *
 * Usage: npx tsx scripts/settle-notes.ts [--tracker <slug>] [--now ISO] [--dry-run]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claimStanding, resolveClaimStatus } from '../src/lib/claim-status';
import { pastPlans } from '../src/lib/past-plans';

type Row = Record<string, unknown>;
export const RESOLUTION_MAX = 600;
const FIELDS: Record<string, readonly string[]> = {
  'kpis.json': ['deltaNote', 'contestNote'], 'econ.json': ['note', 'contestNote'], 'casualties.json': ['note'], 'claims.json': ['resolution'],
};

/** Settle one row in place; what changed, field by field. */
export function settleNote(row: Row, file: string, today: string): { field: string; before: string; after: string }[] {
  const out: { field: string; before: string; after: string }[] = [];
  for (const field of FIELDS[file] ?? []) {
    const before = row[field];
    if (typeof before !== 'string') continue;
    let after = before;
    if (field === 'resolution' && before.length > RESOLUTION_MAX) {
      // The status is read from the opening words, which the cut may drop.
      const status = resolveClaimStatus(row as { resolution?: string });
      const standing = claimStanding(before);
      if (standing) {
        after = standing;
        if (!row.status && status !== 'contested') row.status = status;
      }
    }
    const written = typeof row.lastUpdated === 'string' ? row.lastUpdated.slice(0, 10) : today;
    for (const s of pastPlans(after, written, today)) {
      const left = after.replace(s, '').replace(/\s{2,}/g, ' ').trim();
      if (field === 'resolution' ? claimStanding(left) : /\p{L}{3}/u.test(left)) after = left;
    }
    if (after === before) continue;
    row[field] = after;
    out.push({ field, before, after });
  }
  return out;
}

export function main(argv: string[], root = process.cwd()): { tracker: string; file: string; id: string; field: string; before: string; after: string }[] {
  const arg = (f: string): string | undefined => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const today = (arg('--now') ? new Date(arg('--now')!) : new Date()).toISOString().slice(0, 10);
  const all: ReturnType<typeof main> = [];
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    if (arg('--tracker') && slug !== arg('--tracker')) continue;
    for (const file of Object.keys(FIELDS)) {
      const path = join(root, 'trackers', slug, 'data', file);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      let rows: unknown;
      try { rows = JSON.parse(text); } catch { continue; } // validation reports it
      if (!Array.isArray(rows)) continue;
      const changes = rows.flatMap((r) => (r && typeof r === 'object' ? settleNote(r as Row, file, today).map((c) => ({ tracker: slug, file, id: String((r as Row).id), ...c })) : []));
      if (!changes.length) continue;
      all.push(...changes);
      if (!argv.includes('--dry-run')) writeFileSync(path, JSON.stringify(rows, null, 2) + (text.endsWith('\n') ? '\n' : ''));
    }
  }
  for (const c of all) console.log(`[settle-notes] ${c.tracker}/${c.file} ${c.id} ${c.field}: ${c.before.length} → ${c.after.length} characters`);
  console.log(`[settle-notes] ${argv.includes('--dry-run') ? 'dry run: ' : ''}${all.length} note(s) settled`);
  return all;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2));
