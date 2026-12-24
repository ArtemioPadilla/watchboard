#!/usr/bin/env tsx
/**
 * settle-political.ts — "Who is who" after a run (plan 2.5): one row per
 * person, `role` an office of at most ROLE_MAX characters and never a news
 * log, and for the people in ontology/statements/offices.json the same office
 * in every open topic (src/lib/ontology/offices.ts). No model.
 *
 * What does not fit is cut to its first clause, with the rest as `note`; what
 * cannot be cut goes back to what the base had, or a new row is left out.
 *
 * The office of a registered person changes in three ways: the dated
 * statements name somebody else for its seat; an agent wrote the new office
 * with `roleSource` and the page, of tier 1-2 and newer than the register's
 * last look, names the person and the office; or a person edits the register.
 * Any other wording goes back to the register's line.
 *
 * With --tracker (the heavy scan's parallel jobs, seed, init) the register is
 * only read: a role that brings a qualifying source waits in its row for the
 * nightly, which runs without it and is the register's only automatic writer.
 *
 * Usage: npx tsx scripts/settle-political.ts [--base HEAD] [--tracker <slug>] [--dry-run]
 * Exit 0 whatever it finds: a wrong role must not cost the run its data.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fitNote, followStatements, NOTE_MAX, officeRegister, officeRole, onePerPerson, OfficeFileSchema, parseOfficeRole, personKey, ROLE_MAX, splitRole, type OfficeEntry, type OfficeRegister, type WhoRow } from '../src/lib/ontology/offices';
import { OFFICES_FILE, readOffices } from '../src/lib/ontology/offices-node';
import { foldText } from '../src/lib/ontology/statements';
import { loadStatementIndex } from '../src/lib/ontology/statements-node';
import { topicOpen } from '../src/lib/page-frame';
import { classifySource } from '../src/lib/source-tiers';
import { plainWords } from './lib/evidence-check';
import { fetchPage, type Fetcher } from './settle-evidence';

type Row = WhoRow & { roleSource?: { name: string; url: string; date: string } };
export interface Change { tracker: string; id: string; what: string }

const readRows = (text: string): Row[] => {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((r) => r && typeof r === 'object' && typeof r.name === 'string' && typeof r.role === 'string') : [];
  } catch {
    return [];
  }
};

/** A new office for somebody in the register, or null when the row does not bring one that may be believed. */
export function officeClaimOf(row: Row, entry: OfficeEntry): { office: string; from?: string; to?: string } | null {
  const s = row.roleSource;
  // Heads of state and government are the statements' to decide.
  if (!s?.url || entry.seat || !/^\d{4}-\d{2}-\d{2}$/.test(s.date ?? '') || s.date <= entry.checked) return null;
  const c = classifySource({ name: s.name, url: s.url, tier: 1 });
  if (c.kind === 'aggregator' || c.bestTier > 2) return null;
  const claim = parseOfficeRole(row.role);
  if (!claim) return null;
  if (claim.to) return foldText(claim.office) === foldText(entry.office) && claim.to >= entry.terms[entry.terms.length - 1].from ? claim : null;
  return claim.from && claim.from >= entry.terms[entry.terms.length - 1].from ? claim : null;
}

/** Does the page name the person and the office? */
export function pageNames(page: string, name: string, office: string): boolean {
  const text = ` ${plainWords(page)} `;
  const has = (w: string) => text.includes(` ${w} `);
  const surname = personKey(name).split(' ').pop() ?? '';
  const words = plainWords(office).split(' ').filter((w) => w.length > 3);
  return !!surname && has(surname) && words.length > 0 && words.filter(has).length * 2 >= words.length;
}

function claimed(entry: OfficeEntry, claim: { office: string; from?: string; to?: string }, source: { name: string; url: string; date: string }): OfficeEntry {
  const head = { source: { name: source.name, url: source.url }, checked: source.date };
  if (claim.to) return { ...entry, ...head, terms: entry.terms.map((t, i) => (i === entry.terms.length - 1 ? { ...t, to: claim.to } : t)) };
  const same = foldText(claim.office) === foldText(entry.office);
  return { name: entry.name, ...(entry.aliases ? { aliases: entry.aliases } : {}), office: claim.office, ...(same && entry.officeEs ? { officeEs: entry.officeEs } : {}), terms: [{ from: claim.from! }], ...head };
}

export function settleRows(rows: readonly Row[], o: { base: ReadonlyMap<string, Row>; open: boolean; register: OfficeRegister; keepClaims: boolean }): { rows: Row[]; changes: Omit<Change, 'tracker'>[] } {
  const changes: Omit<Change, 'tracker'>[] = [];
  const out: Row[] = [];
  for (const raw of rows) {
    const row = { ...raw };
    const before = o.base.get(row.id);
    const say = (what: string) => changes.push({ id: row.id, what });
    const entry = o.open ? o.register.get(personKey(row.name)) : undefined;
    if (row.role.length > ROLE_MAX) {
      const cut = splitRole(row.role);
      if (cut) {
        row.role = cut.role;
        if (!row.note && cut.note) row.note = cut.note;
        say('role cut to its office');
      } else if (entry) row.role = officeRole(entry);
      else if (before && before.role.length <= ROLE_MAX) { row.role = before.role; say('role put back: it was a news log'); }
      else { say('left out: its role is a news log'); continue; }
    }
    if ((row.note?.length ?? 0) > NOTE_MAX) {
      const fit = fitNote(row.note!) ?? before?.note;
      if (fit && fit.length <= NOTE_MAX) row.note = fit;
      else delete row.note;
      say('note cut');
    }
    if (entry && row.role !== officeRole(entry)) {
      const waits = o.keepClaims && officeClaimOf(row, entry);
      if (!waits) {
        say(`"${row.role}" → "${officeRole(entry)}"`);
        row.role = officeRole(entry);
        delete row.roleSource;
      }
    } else if (row.roleSource) delete row.roleSource;
    out.push(row);
  }
  const one = onePerPerson(out, o.register);
  for (const id of one.merged) changes.push({ id, what: 'merged into the row this person already had' });
  return { rows: one.rows, changes };
}

export const writeOffices = (people: readonly OfficeEntry[]): string =>
  `{\n  "version": 1,\n  "people": [\n${[...people].sort((a, b) => a.name.localeCompare(b.name, 'en')).map((p) => `    ${JSON.stringify(p)}`).join(',\n')}\n  ]\n}\n`;

export async function settle(root: string, o: { base: string; tracker?: string; dryRun?: boolean; today: string; read?: Fetcher }): Promise<Change[]> {
  const changes: Change[] = [];
  let people = readOffices(root);
  const topics = (o.tracker ? [o.tracker] : readdirSync(join(root, 'trackers')).sort()).flatMap((slug) => {
    const path = join(root, 'trackers', slug, 'data', 'political.json');
    if (!existsSync(path)) return [];
    const text = readFileSync(path, 'utf8');
    let open = false;
    try { open = topicOpen(JSON.parse(readFileSync(join(root, 'trackers', slug, 'tracker.json'), 'utf8')), o.today); } catch { /* not a topic */ }
    return [{ slug, path, text, open, rows: readRows(text) }];
  });

  if (!o.tracker) {
    const followed = followStatements(people, loadStatementIndex(root, { fresh: true }).current, o.today);
    people = followed.people;
    for (const name of followed.changed) changes.push({ tracker: 'register', id: name, what: 'follows the dated statements' });
    const register = officeRegister(people);
    for (const t of topics) for (const row of t.open ? t.rows : []) {
      const entry = register.get(personKey(row.name));
      const claim = entry && officeClaimOf(row, entry);
      if (!entry || !claim || row.role === officeRole(entry)) continue;
      const page = await (o.read ?? fetchPage)(row.roleSource!.url).catch(() => null);
      const i = people.findIndex((p) => p.name === entry.name);
      if (!page || page.status !== 200 || !pageNames(page.text, row.name, claim.office) || row.roleSource!.date <= people[i].checked) continue;
      people = people.map((p, k) => (k === i ? claimed(p, claim, row.roleSource!) : p));
      changes.push({ tracker: 'register', id: entry.name, what: `${officeRole(people[i])} (${row.roleSource!.url})` });
    }
    const next = writeOffices(people);
    if (changes.length && !o.dryRun && OfficeFileSchema.safeParse(JSON.parse(next)).success) writeFileSync(join(root, OFFICES_FILE), next);
  }

  const register = officeRegister(people);
  for (const t of topics) {
    // A file with a row this script does not understand is the schema's to report.
    if (!t.rows.length || t.rows.length !== (JSON.parse(t.text) as unknown[]).length) continue;
    let baseText = '';
    try {
      baseText = execFileSync('git', ['show', `${o.base}:trackers/${t.slug}/data/political.json`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { /* a new file */ }
    const r = settleRows(t.rows, { base: new Map(readRows(baseText).map((x) => [x.id, x])), open: t.open, register, keepClaims: !!o.tracker });
    changes.push(...r.changes.map((c) => ({ tracker: t.slug, ...c })));
    if (!o.dryRun && JSON.stringify(r.rows) !== JSON.stringify(t.rows)) writeFileSync(t.path, JSON.stringify(r.rows, null, 2) + (t.text.endsWith('\n') ? '\n' : ''));
  }
  return changes;
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker)) {
    console.error('[political] invalid --tracker');
    return 2;
  }
  const out = await settle(root, { base: arg('--base') ?? 'HEAD', tracker, dryRun: argv.includes('--dry-run'), today: new Date().toISOString().slice(0, 10) });
  const cell = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 220);
  for (const c of out) console.log(`[political] ${c.tracker}/${cell(c.id)}: ${cell(c.what)}`);
  console.log(`[political] ${out.length} change(s)`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Who is who: rows settled\n\n| topic | row | what |\n|---|---|---|\n${out.map((c) => `| ${c.tracker} | ${cell(c.id)} | ${cell(c.what)} |`).join('\n')}\n\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
