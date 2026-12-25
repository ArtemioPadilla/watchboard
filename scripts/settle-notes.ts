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
 *     characters, and nobody could translate it;
 *   - a note longer than its limit (src/lib/note-text.ts) goes back to what it
 *     said before the run, if its figure did not move; else it keeps the
 *     sentences it opens with that fit, or leaves (plan 6.4). `**` and ` -- `
 *     go from every note.
 *
 * A note never holds a topic back: each case has an answer here. Nightly
 * finalize, hourly act job, KPI refresh, seed and init, before Zod.
 *
 * Usage: npx tsx scripts/settle-notes.ts [--base HEAD] [--tracker <slug>] [--now ISO] [--files-out <file>] [--dry-run]
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claimStanding, resolveClaimStatus } from '../src/lib/claim-status';
import { limitOf, NOTE_FIELDS, noteProblem, shortNote } from '../src/lib/note-text';
import { plainMarks } from '../src/lib/paragraphs';
import { pastPlans } from '../src/lib/past-plans';
import { appendProp, parseLocated, removeProp, replaceValue, spliceOrStringify, type TextEdit } from './lib/json-splice';
import { readAtRef } from './lib/new-events';
import { stripInternalSentences } from './lib/internal-text';

type Row = Record<string, unknown>;
export const RESOLUTION_MAX = 600;
const FIELDS: Record<string, readonly string[]> = { ...NOTE_FIELDS, 'claims.json': ['resolution'] };
/** Zod wants these even when there is nothing to say. */
const REQUIRED = new Set(['change', 'note', 'footerNote']);
/** What a note is about: when one of these moved, the earlier note speaks of another figure. */
const FIGURE = ['value', 'killed', 'injured'] as const;

/** A note over its limit, settled: the earlier one, the sentences that fit, or nothing. */
function withinLimit(note: string, field: string, row: Row, earlier: Row | undefined): string {
  const limit = limitOf(field);
  // A note about the run itself has no reason field to go to: it leaves.
  const text = field === 'footerNote' ? plainMarks(note) : stripInternalSentences(plainMarks(note)).text;
  if (!noteProblem(text, limit)) return text;
  const was = earlier?.[field];
  if (typeof was === 'string' && !noteProblem(was, limit) && FIGURE.every((k) => earlier![k] === row[k])) return was;
  return shortNote(text, limit);
}

/** Settle one row in place; what changed, field by field. `earlier` is the row before the run. */
export function settleNote(row: Row, file: string, today: string, earlier?: Row): { field: string; before: string; after: string }[] {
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
    for (const s of field === 'footerNote' ? [] : pastPlans(after, written, today)) {
      const left = after.replace(s, '').replace(/\s{2,}/g, ' ').trim();
      if (field === 'resolution' ? claimStanding(left) : /\p{L}{3}/u.test(left)) after = left;
    }
    if (field !== 'resolution') after = withinLimit(after, field, row, earlier);
    if (after === before) continue;
    if (after || REQUIRED.has(field)) row[field] = after;
    else delete row[field];
    out.push({ field, before, after });
  }
  return out;
}

const parse = (text: string | null): unknown => { try { return JSON.parse(text ?? ''); } catch { return null; } };
const rowsOf = (doc: unknown): Row[] => (Array.isArray(doc) ? doc : [doc]).filter((r): r is Row => !!r && typeof r === 'object');

export function main(argv: string[], root = process.cwd()): { tracker: string; file: string; id: string; field: string; before: string; after: string }[] {
  const arg = (f: string): string | undefined => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const today = (arg('--now') ? new Date(arg('--now')!) : new Date()).toISOString().slice(0, 10);
  const base = arg('--base');
  const all: ReturnType<typeof main> = [];
  const files: string[] = [];
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    if (arg('--tracker') && slug !== arg('--tracker')) continue;
    for (const file of Object.keys(FIELDS)) {
      const rel = `trackers/${slug}/data/${file}`;
      if (!existsSync(join(root, rel))) continue;
      const text = readFileSync(join(root, rel), 'utf8');
      const doc = parse(text); // validation reports one that does not parse
      if (!doc || typeof doc !== 'object') continue;
      let earlier: Map<unknown, Row> | undefined;
      const before = (r: Row) => (earlier ??= new Map(base ? rowsOf(parse(readAtRef(root, base, rel))).map((x) => [x.id, x]) : [])).get(r.id);
      const tree = parseLocated(text);
      const nodes = (tree.kind === 'array' ? tree.items : [tree]).filter((n) => n.kind === 'object');
      const edits: TextEdit[] = [];
      let settled = false;
      rowsOf(doc).forEach((row, i) => {
        const long = (FIELDS[file] ?? []).some((f) => typeof row[f] === 'string' && !!noteProblem(row[f] as string, limitOf(f)));
        const hadStatus = 'status' in row;
        for (const c of settleNote(row, file, today, long && file !== 'claims.json' ? before(row) : undefined)) {
          settled = true;
          all.push({ tracker: slug, file, id: String(row.id ?? ''), ...c });
          const e = nodes[i] && (c.field in row ? replaceValue(nodes[i], c.field, row[c.field]) : removeProp(text, nodes[i], c.field));
          if (e) edits.push(e);
        }
        if (nodes[i] && !hadStatus && 'status' in row) edits.push(appendProp(text, nodes[i], 'status', row.status));
      });
      if (!settled) continue;
      files.push(rel);
      if (!argv.includes('--dry-run')) writeFileSync(join(root, rel), spliceOrStringify(text, edits, doc).text);
    }
  }
  if (arg('--files-out')) appendFileSync(arg('--files-out')!, files.map((f) => `${f}\n`).join(''));
  for (const c of all) console.log(`[settle-notes] ${c.tracker}/${c.file} ${c.id} ${c.field}: ${c.before.length} → ${c.after.length} characters`);
  console.log(`[settle-notes] ${argv.includes('--dry-run') ? 'dry run: ' : ''}${all.length} note(s) settled`);
  return all;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2));
