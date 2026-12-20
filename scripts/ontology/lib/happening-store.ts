/**
 * happening-store.ts — the one place that reads and writes
 * ontology/happenings/{YYYY-MM}.json (ON-06), and the membership that used to
 * live in the event files.
 *
 * Since the graph-ingest work of 2026-12-20 an event file carries no
 * `happening` field: the happening a local event belongs to is derived data,
 * kept only here, and joined by readers (src/lib/ontology/graph.ts,
 * arcs-node.ts, the ontology scripts through lib/corpus.ts). The event files
 * are rewritten every day by the nightly, the hourly act jobs and the
 * translator; a derived id inside them changed their hashes (and the
 * translations' freshness) for a fact the ontology already held.
 *
 * Two writers share this format: build-happenings.ts (the weekly full
 * rebuild) and ingest-graph.ts (at write time, the happenings that touch the
 * events a run added or changed). Both go through `writeMonthFiles`, so the
 * bytes are the same whoever wrote them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { HappeningFileSchema, type Happening } from '../../../src/lib/ontology/schemas';

export const MONTH_FILE_RE = /^\d{4}-\d{2}\.json$/;

export const keyOfMember = (m: { tracker: string; event: string }): string => `${m.tracker}/${m.event}`;

/** One happening per line, so a diff of the file reads as a list. */
export function serialiseMonth(month: string, happenings: Happening[]): string {
  const sorted = [...happenings].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  HappeningFileSchema.parse({ version: 1, month, happenings: sorted });
  const lines = sorted.map((h) => `    ${JSON.stringify(h)}`);
  return `{\n  "version": 1,\n  "month": ${JSON.stringify(month)},\n  "happenings": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

/** Every happening of the month files under `dir` (other files ignored). */
export function readHappenings(dir: string): Happening[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => MONTH_FILE_RE.test(f))
    .sort()
    .flatMap((f) => HappeningFileSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).happenings);
}

/** Month files' texts (path → text) parsed into happenings, for readers that do not use the filesystem. */
export function happeningsOfTexts(texts: Iterable<[string, string]>): Happening[] {
  const out: Happening[] = [];
  for (const [file, text] of [...texts].sort(([a], [b]) => a.localeCompare(b))) {
    if (!MONTH_FILE_RE.test(path.basename(file))) continue;
    try {
      out.push(...(JSON.parse(text) as { happenings?: Happening[] }).happenings ?? []);
    } catch {
      /* the integrity test reports an unreadable file */
    }
  }
  return out;
}

/** `tracker/event` → happening id. */
export function membershipOf(happenings: Iterable<Happening>): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of happenings) for (const m of h.members) out.set(keyOfMember(m), h.id);
  return out;
}

/**
 * Write the month files for `happenings`, removing month files no happening
 * needs any more when `prune` is set (the full rebuild; the incremental path
 * never deletes a month). Returns the files written.
 */
export function writeMonthFiles(dir: string, happenings: Happening[], opts: { prune?: boolean; dryRun?: boolean } = {}): string[] {
  const byMonth = new Map<string, Happening[]>();
  for (const h of happenings) byMonth.set(h.date.slice(0, 7), [...(byMonth.get(h.date.slice(0, 7)) ?? []), h]);
  const written: string[] = [];
  const keep = new Set<string>();
  for (const [month, list] of [...byMonth].sort(([a], [b]) => a.localeCompare(b))) {
    const file = path.join(dir, `${month}.json`);
    keep.add(`${month}.json`);
    const text = serialiseMonth(month, list);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
    written.push(file);
    if (!opts.dryRun) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, text);
    }
  }
  if (opts.prune && fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!MONTH_FILE_RE.test(f) || keep.has(f)) continue;
      written.push(path.join(dir, f));
      if (!opts.dryRun) fs.rmSync(path.join(dir, f));
    }
  }
  return written;
}

/**
 * The incremental update (ingest-graph.ts): the planned happenings that hold
 * an event the run touched replace every stored happening that shares an id
 * or a member with them; a stored happening that held a touched event the
 * plan no longer groups loses that member (and goes when fewer than two
 * trackers remain), as does one whose member no longer exists (`exists`).
 * Everything else stays byte for byte: the weekly full rebuild is what
 * reconsiders old pairs.
 */
export function mergeIncremental(existing: Happening[], planned: Happening[], touched: Set<string>, exists: (key: string) => boolean): Happening[] {
  const take = planned.filter((h) => h.members.some((m) => touched.has(keyOfMember(m))));
  const takeIds = new Set(take.map((h) => h.id));
  const takeKeys = new Set(take.flatMap((h) => h.members.map(keyOfMember)));
  const out: Happening[] = [];
  for (const h of existing) {
    if (takeIds.has(h.id) || h.members.some((m) => takeKeys.has(keyOfMember(m)))) continue;
    const members = h.members.filter((m) => !touched.has(keyOfMember(m)) && exists(keyOfMember(m)));
    if (members.length === h.members.length) { out.push(h); continue; }
    // Kept only when it still spans two trackers and still starts on its
    // date (the id carries it); otherwise the weekly rebuild regroups it.
    const first = members.map((m) => m.date).sort()[0];
    if (new Set(members.map((m) => m.tracker)).size >= 2 && first === h.date) out.push({ ...h, members });
  }
  return [...out, ...take].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
