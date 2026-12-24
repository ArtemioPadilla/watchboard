#!/usr/bin/env tsx
/**
 * statements-write.ts — the only writer of `ontology/statements/` (dated
 * statements, src/lib/ontology/statements.ts) and of the KPIs mapped to them.
 *
 * Commands:
 *
 *   ingest  --pipeline nightly|hourly-scan --tracker <slug> [--from <file>…] [--inbox <name>] [--apply-kpis]
 *     Proposals from an agent's structured report (`statements` array, see
 *     scripts/prompts/statements.ts) → validated statements, appended. The
 *     report is read from `--from` files (the nightly's matrix jobs write
 *     them), or from STRUCTURED_OUTPUT / EXECUTION_FILE (the hourly act job).
 *     A proposal is kept only when:
 *       - its property is in the vocabulary and its subject resolves (a state
 *         of the catalog for offices, a subjects.json bank for rates);
 *       - it cites an event of the tracker, by id, that exists in its daily
 *         partitions and is not marked unverified;
 *       - the statement's sources are that event's sources (all, or the
 *         `sourceUrls` subset the agent named) and meet the bar: one tier
 *         ≤ 2 or two independent tier ≤ 3, tiers from the fixed table;
 *       - the event's own title/detail states it: the rate's figure and the
 *         word "rate", or the holder's surname and an office word;
 *       - validFrom is a real date ≤ today, at most a year before the event
 *         and two weeks after it (an "effective Sep 24" decision of Sep 18).
 *     Every rejection is printed with its reason (and to the step summary).
 *     `--inbox <name>` writes `ontology/statements/inbox/<name>.json` (one
 *     file per act job: parallel jobs never touch the same file); otherwise
 *     the month file of `recordedAt`.
 *   fold
 *     Move every inbox statement into its month file and delete the inbox
 *     files (nightly finalize: one job, so one writer of the month files).
 *   apply-kpis [--tracker <slug>] [--dry-run]
 *     For each KPI in ontology/statements/kpi-map.json: when the current
 *     statement was confirmed after the KPI's lastUpdated, write its value
 *     (kept as written when the figure already agrees), lastUpdated (the
 *     statement's date), source and, on a change, delta/deltaDetail/trend.
 *     A KPI newer than the statement that disagrees is left alone and
 *     reported (check-kpi-contradictions.ts lists it too).
 *
 * Appends are idempotent: a statement's id is a hash of subject, property,
 * value, validFrom and its event, so re-ingesting a report adds nothing.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  PROPERTIES,
  PropertySchema,
  QID_RE,
  StatementFileSchema,
  StatementSchema,
  foldText,
  formatQuantity,
  kpiAgrees,
  percentOf,
  sourcesQualify,
  statementId,
  surnameOf,
  type QuantityValue,
  type Statement,
  type StatementPipeline,
  type StatementSource,
  type StatementValue,
} from '../../src/lib/ontology/statements';
import { INBOX_DIR, STATEMENTS_DIR, loadStatementIndex, readStatementFiles, type StatementIndex } from '../../src/lib/ontology/statements-node';
import { resolveStructuredOutput } from '../ci/structured-output';
import { appendProp, parseLocated, prop, spliceOrStringify, type TextEdit } from '../lib/json-splice';

const DAY = 86_400_000;

// ── Proposals ──

/** What an agent may emit (scripts/prompts/statements.ts). */
export const ProposalSchema = z.object({
  property: PropertySchema,
  /** Country name or QID for offices; central bank name, id or QID for rates. */
  subject: z.string().min(2).max(120),
  /** Person's full name, or the rate: "6.25%", "3.75-4.00%". */
  value: z.string().min(1).max(120),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  eventId: z.string().min(1),
  sourceUrls: z.array(z.string()).optional(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export interface EventRecord {
  id: string;
  date: string;
  title: string;
  detail: string;
  status?: string;
  sources: Array<{ name?: string; url?: string; tier?: number }>;
}

/** Every event of a tracker's daily partitions, by id (newest partition wins). */
export function trackerEvents(root: string, slug: string): Map<string, EventRecord> {
  const out = new Map<string, EventRecord>();
  const dir = join(root, 'trackers', slug, 'data', 'events');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort()) {
    let arr: unknown;
    try {
      arr = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    if (!Array.isArray(arr)) continue;
    for (const e of arr as Array<Record<string, unknown>>) {
      if (typeof e?.id !== 'string') continue;
      out.set(e.id, {
        id: e.id,
        date: f.slice(0, 10),
        title: typeof e.title === 'string' ? e.title : '',
        detail: typeof e.detail === 'string' ? e.detail : '',
        status: typeof e.status === 'string' ? e.status : undefined,
        sources: Array.isArray(e.sources) ? (e.sources as EventRecord['sources']) : [],
      });
    }
  }
  return out;
}

/** "6.25%", "6.25", "3.75-4.00%", "3.75–4.00 %", "3.75% to 4.00%" → a quantity. */
export function parseRate(text: string): QuantityValue | null {
  const t = text.trim();
  const range = t.match(/^(\d+(?:\.\d+)?)\s*%?\s*(?:[–—-]|to)\s*(\d+(?:\.\d+)?)\s*%?$/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return b > a ? { type: 'quantity', amount: a, upper: b, unit: 'percent' } : null;
  }
  const one = t.match(/^(\d+(?:\.\d+)?)\s*%?$/);
  return one ? { type: 'quantity', amount: Number(one[1]), unit: 'percent' } : null;
}

const OFFICE_WORDS: Record<string, RegExp> = {
  headOfState: /\b(?:president|presidency|head of state|king|queen|monarch|emir)\b/i,
  headOfGovernment: /\b(?:prime minister|premier|chancellor|pm|premiership|head of government)\b/i,
};

/** Spellings of a figure an event may use: 6.25 → "6.25", 1 → "1", "1.0", "1.00". */
function figureSpellings(n: number): string[] {
  const out = new Set([String(n), n.toFixed(2), n.toFixed(1)]);
  if (Number.isInteger(n)) out.add(n.toFixed(0));
  return [...out];
}

export function textStates(ev: EventRecord, property: string, value: StatementValue, subjectNames: string[]): string | null {
  const text = `${ev.title} ${ev.detail}`;
  if (value.type === 'quantity') {
    if (!/\brates?\b/i.test(text)) return 'the event does not mention a rate';
    for (const n of [value.amount, ...(value.upper !== undefined ? [value.upper] : [])]) {
      const ok = figureSpellings(n).some((s) => new RegExp(`(?<![\\d.])${s.replace('.', '\\.')}(?![\\d])\\s*(?:%|percent|per cent|pc\\b)`, 'i').test(text) || new RegExp(`(?<![\\d.])${s.replace('.', '\\.')}\\s*[–—-]\\s*\\d`, 'i').test(text));
      if (!ok) return `the event text does not state ${n}%`;
    }
    const folded = ` ${foldText(text)} `;
    if (!subjectNames.some((n) => n.length >= 2 && (folded.includes(` ${foldText(n)} `) || new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)))) {
      return 'the event does not name the central bank';
    }
    return null;
  }
  const sn = surnameOf(value.label);
  if (sn.length < 3 || !` ${foldText(text)} `.includes(` ${sn} `)) return `the event text does not name ${value.label}`;
  if (!OFFICE_WORDS[property].test(text)) return `the event text does not name the office (${property})`;
  return null;
}

export interface IngestResult {
  accepted: Statement[];
  rejected: Array<{ proposal: unknown; reason: string }>;
}

/** Resolve a proposal's subject: a state for offices, a subjects.json bank for rates. */
export function resolveSubject(idx: StatementIndex, property: string, subject: string): { id: string; names: string[] } | null {
  const want = (PROPERTIES as Record<string, { subject: string }>)[property]?.subject;
  if (want === 'state') {
    if (QID_RE.test(subject) && idx.stateById.has(subject)) return { id: subject, names: [] };
    const id = idx.resolveCountry(subject);
    return id ? { id, names: [] } : null;
  }
  const f = foldText(subject);
  for (const s of idx.subjects) {
    const names = [s.labels.en, ...(Object.values(s.labels).filter(Boolean) as string[]), ...s.aliases];
    if (s.id === subject || names.some((n) => foldText(n) === f)) return { id: s.id, names };
  }
  // A bank named by its country in another wording ("Central Bank of the
  // Republic of Türkiye" for the CBRT, 2026-12-20): what is left once the bank
  // words go must name a country, and exactly one bank of that country.
  const rest = subject.replace(/['’]s\b/g, '').replace(BANK_WORDS, ' ').replace(/\s+/g, ' ').trim();
  const country = rest ? idx.resolveCountry(rest) : null;
  if (country) {
    const banks = idx.subjects.filter((s) => s.kind === 'centralBank' && s.country === country);
    if (banks.length === 1) {
      const s = banks[0];
      return { id: s.id, names: [s.labels.en, ...(Object.values(s.labels).filter(Boolean) as string[]), ...s.aliases] };
    }
  }
  return null;
}

/** Words of a central bank's name that are not its country. */
const BANK_WORDS = /\b(?:the|of|central|reserve|national|bank|banco|banque|banca|republic|federal|state|monetary|authority|people's)\b/gi;

export function validateProposals(
  raw: unknown[],
  opts: { idx: StatementIndex; events: Map<string, EventRecord>; tracker: string; pipeline: StatementPipeline; now: Date },
): IngestResult {
  const res: IngestResult = { accepted: [], rejected: [] };
  const today = opts.now.toISOString().slice(0, 10);
  const recordedAt = opts.now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (const r of raw) {
    const reject = (reason: string) => res.rejected.push({ proposal: r, reason });
    const p = ProposalSchema.safeParse(r);
    if (!p.success) {
      reject(`not a proposal: ${p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    const pr = p.data;
    const subject = resolveSubject(opts.idx, pr.property, pr.subject);
    if (!subject) {
      reject(`unknown subject "${pr.subject}" for ${pr.property}`);
      continue;
    }
    const ev = opts.events.get(pr.eventId);
    if (!ev) {
      reject(`event ${pr.eventId} is not in ${opts.tracker}'s daily files`);
      continue;
    }
    if (ev.status === 'unverified') {
      reject(`event ${pr.eventId} is marked unverified`);
      continue;
    }
    let value: StatementValue;
    if (PROPERTIES[pr.property].value === 'quantity') {
      const q = parseRate(pr.value);
      if (!q || q.amount < -5 || q.amount > 200) {
        reject(`"${pr.value}" is not a rate`);
        continue;
      }
      value = q;
    } else {
      const name = pr.value.replace(/\s+/g, ' ').trim();
      if (!/^\p{Lu}/u.test(name) || name.split(' ').length < 2 || /\d/.test(name)) {
        reject(`"${pr.value}" is not a person's full name`);
        continue;
      }
      const person = opts.idx.person(name);
      value = person ? { type: 'item', id: person.id, label: person.label } : { type: 'item', label: name };
    }
    const from = Date.parse(`${pr.validFrom}T00:00:00Z`);
    const evAt = Date.parse(`${ev.date}T00:00:00Z`);
    if (Number.isNaN(from) || new Date(from).toISOString().slice(0, 10) !== pr.validFrom) {
      reject(`validFrom ${pr.validFrom} is not a date`);
      continue;
    }
    if (pr.validFrom > today) {
      reject(`validFrom ${pr.validFrom} is in the future`);
      continue;
    }
    if (from < evAt - 366 * DAY || from > evAt + 14 * DAY) {
      reject(`validFrom ${pr.validFrom} is too far from the event's day ${ev.date}`);
      continue;
    }
    let srcs = ev.sources.filter((s) => typeof s?.url === 'string' && /^https?:\/\//.test(s.url!));
    if (pr.sourceUrls?.length) {
      const want = new Set(pr.sourceUrls);
      const missing = pr.sourceUrls.filter((u) => !srcs.some((s) => s.url === u));
      if (missing.length) {
        reject(`source ${missing[0]} is not one of event ${pr.eventId}'s sources`);
        continue;
      }
      srcs = srcs.filter((s) => want.has(s.url!));
    }
    const q = sourcesQualify(srcs);
    if (!q.ok) {
      reject(`sources too weak: ${q.reason}`);
      continue;
    }
    const why = textStates(ev, pr.property, value, subject.names);
    if (why) {
      reject(why);
      continue;
    }
    const sources: StatementSource[] = srcs.map((s) => ({
      url: s.url!,
      name: (typeof s.name === 'string' && s.name.trim()) || new URL(s.url!).hostname,
      tier: typeof s.tier === 'number' && s.tier >= 1 && s.tier <= 4 ? Math.trunc(s.tier) : 4,
      tracker: opts.tracker,
      eventId: ev.id,
    }));
    const st = StatementSchema.safeParse({
      id: statementId({ subject: subject.id, property: pr.property, value, validFrom: pr.validFrom, eventKey: `${opts.tracker}/${ev.id}` }),
      subject: subject.id,
      property: pr.property,
      value,
      validFrom: pr.validFrom,
      sources,
      recordedAt,
      recordedBy: opts.pipeline,
    });
    if (!st.success) {
      reject(`schema: ${st.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      continue;
    }
    res.accepted.push(st.data);
  }
  return res;
}

// ── Storage ──

function writeFile(root: string, rel: string, statements: Statement[]): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  const file = StatementFileSchema.parse({ version: 1, statements });
  writeFileSync(abs, JSON.stringify(file, null, 2) + '\n');
}

const byRecorded = (a: Statement, b: Statement) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id);

/**
 * Append statements not already on disk (by id). Month files by recordedAt,
 * or one inbox file. Returns what was written.
 */
export function appendStatements(root: string, statements: Statement[], opts: { inbox?: string } = {}): Statement[] {
  const existing = new Set(readStatementFiles(root).flatMap((f) => f.statements.map((s) => s.id)));
  const fresh: Statement[] = [];
  for (const s of statements) {
    if (existing.has(s.id)) continue;
    existing.add(s.id);
    fresh.push(StatementSchema.parse(s));
  }
  if (!fresh.length) return fresh;
  if (opts.inbox) {
    if (!/^[A-Za-z0-9._-]+$/.test(opts.inbox)) throw new Error(`bad inbox name ${opts.inbox}`);
    const rel = join(INBOX_DIR, `${opts.inbox}.json`);
    const prev = existsSync(join(root, rel)) ? StatementFileSchema.parse(JSON.parse(readFileSync(join(root, rel), 'utf8'))).statements : [];
    writeFile(root, rel, [...prev, ...fresh].sort(byRecorded));
    return fresh;
  }
  const byMonth = new Map<string, Statement[]>();
  for (const s of fresh) {
    const m = s.recordedAt.slice(0, 7);
    (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(s);
  }
  for (const [m, list] of byMonth) {
    const rel = join(STATEMENTS_DIR, `${m}.json`);
    const prev = existsSync(join(root, rel)) ? StatementFileSchema.parse(JSON.parse(readFileSync(join(root, rel), 'utf8'))).statements : [];
    // Append-only: earlier entries keep their order; the new ones go after, oldest recorded first.
    writeFile(root, rel, [...prev, ...list.sort(byRecorded)]);
  }
  return fresh;
}

/** Inbox → month files; the inbox files are deleted once their statements are in a month file. */
export function foldInbox(root: string): { moved: number; files: string[] } {
  const inboxDir = join(root, INBOX_DIR);
  if (!existsSync(inboxDir)) return { moved: 0, files: [] };
  const files = readdirSync(inboxDir).filter((f) => f.endsWith('.json')).sort();
  const all: Statement[] = [];
  for (const f of files) all.push(...StatementFileSchema.parse(JSON.parse(readFileSync(join(inboxDir, f), 'utf8'))).statements);
  // Ids already in month files are dropped, not duplicated.
  const monthIds = new Set(
    readStatementFiles(root)
      .filter((x) => !x.file.startsWith(INBOX_DIR))
      .flatMap((x) => x.statements.map((s) => s.id)),
  );
  const byMonth = new Map<string, Statement[]>();
  let moved = 0;
  for (const s of all.sort(byRecorded)) {
    if (monthIds.has(s.id)) continue;
    monthIds.add(s.id);
    const m = s.recordedAt.slice(0, 7);
    (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(s);
    moved++;
  }
  for (const [m, list] of byMonth) {
    const rel = join(STATEMENTS_DIR, `${m}.json`);
    const prev = existsSync(join(root, rel)) ? StatementFileSchema.parse(JSON.parse(readFileSync(join(root, rel), 'utf8'))).statements : [];
    writeFile(root, rel, [...prev, ...list]);
  }
  for (const f of files) rmSync(join(inboxDir, f));
  return { moved, files };
}

// ── KPIs ──

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const human = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

export interface KpiChange {
  tracker: string;
  kpiId: string;
  action: 'updated' | 'reverified' | 'conflict' | 'missing';
  before?: string;
  after?: string;
  asOf?: string;
  reason?: string;
}

/** The sources of the statements that last confirmed a period (the decision the KPI should cite). */
function latestSources(idx: StatementIndex, statementIds: string[], confirmedAt: string): StatementSource[] {
  const ids = new Set(statementIds);
  const out: StatementSource[] = [];
  for (const s of idx.statements) {
    if (!ids.has(s.id) || s.validFrom !== confirmedAt) continue;
    for (const src of s.sources) if (!out.some((x) => x.url === src.url)) out.push(src);
  }
  return out;
}

/**
 * The day a KPI's figure is for. `lastUpdated` is the day it was checked, and
 * a data feed stamps today on a series that ends days earlier; its source line
 * ends with the series' own date ("…(BIS policy-rate series), 2026-12-15").
 */
export function kpiFigureDate(k: Record<string, unknown>): string {
  const checked = typeof k.lastUpdated === 'string' ? k.lastUpdated.slice(0, 10) : '';
  const series = / series\), (\d{4}-\d{2}-\d{2})$/.exec(typeof k.source === 'string' ? k.source : '')?.[1];
  return series && series < checked ? series : checked;
}

export function applyKpis(root: string, opts: { tracker?: string; dryRun?: boolean; idx?: StatementIndex } = {}): KpiChange[] {
  const idx = opts.idx ?? loadStatementIndex(root, { fresh: true });
  const changes: KpiChange[] = [];
  const byTracker = new Map<string, typeof idx.kpiMap>();
  for (const m of idx.kpiMap) if (!opts.tracker || m.tracker === opts.tracker) (byTracker.get(m.tracker) ?? byTracker.set(m.tracker, []).get(m.tracker)!).push(m);
  for (const [tracker, maps] of byTracker) {
    const file = join(root, 'trackers', tracker, 'data', 'kpis.json');
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    const kpis = JSON.parse(text) as Array<Record<string, unknown>>;
    const tree = parseLocated(text);
    if (tree.kind !== 'array' || !Array.isArray(kpis)) continue;
    const edits: TextEdit[] = [];
    // Files written with "\u2013" escapes and no raw non-ASCII keep that style.
    const ascii = /\\u[0-9a-fA-F]{4}/.test(text) && !/[^\x00-\x7f]/.test(text);
    const encode = (v: unknown) => {
      const j = JSON.stringify(v);
      return ascii ? j.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : j;
    };
    for (const m of maps) {
      const i = kpis.findIndex((k) => k?.id === m.kpiId);
      if (i < 0) {
        changes.push({ tracker, kpiId: m.kpiId, action: 'missing', reason: 'KPI id not in kpis.json' });
        continue;
      }
      const period = idx.current(m.subject, m.property);
      if (!period || period.value.type !== 'quantity') continue;
      const k = kpis[i];
      const node = tree.items[i];
      const value = typeof k.value === 'string' ? k.value : '';
      const kpiDate = kpiFigureDate(k);
      const agrees = kpiAgrees(value, period.value);
      const asOf = period.confirmedAt;
      if (asOf <= kpiDate) {
        if (!agrees) changes.push({ tracker, kpiId: m.kpiId, action: 'conflict', before: value, asOf, reason: `KPI (${kpiDate}) is newer than the statement (${asOf}) and disagrees: a person must check` });
        continue;
      }
      if (k.static === true) continue;
      const srcs = latestSources(idx, period.statementIds, asOf);
      const newValue = agrees ? value : formatQuantity(period.value);
      const source = `${srcs.map((s) => s.name).join('; ')}, ${human(asOf)}`;
      const set = (key: string, v: unknown) => {
        if (JSON.stringify(k[key]) === JSON.stringify(v)) return;
        k[key] = v;
        const p = prop(node, key);
        if (p) edits.push({ start: p.value.start, end: p.value.end, text: encode(v) });
        else {
          // appendProp's layout, with this file's escaping.
          const e = appendProp(text, node, key, v);
          edits.push({ ...e, text: e.text.replace(JSON.stringify(v), encode(v)) });
        }
      };
      set('value', newValue);
      set('source', source);
      if (srcs[0]?.url) set('sourceUrl', srcs[0].url);
      set('lastUpdated', `${asOf}T00:00:00Z`);
      if (!agrees) {
        const prev = percentOf(value);
        if (prev) {
          const diff = Math.round((period.value.amount - prev.amount) * 100) / 100;
          const bp = Math.round(diff * 100);
          const dir = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
          set('delta', `${bp > 0 ? '+' : bp < 0 ? '−' : '±'}${Math.abs(bp)} bp (${human(asOf)})`);
          set('deltaDetail', { value: diff, direction: dir, period: kpiDate ? `since ${human(kpiDate)}` : 'since last value' });
          if (dir !== 'flat') set('trend', dir);
        }
      }
      changes.push({ tracker, kpiId: m.kpiId, action: agrees ? 'reverified' : 'updated', before: value, after: newValue, asOf });
    }
    if (edits.length && !opts.dryRun) {
      const out = spliceOrStringify(text, edits, kpis);
      writeFileSync(file, out.text);
    }
  }
  return changes;
}

// ── CLI ──

function argAll(argv: string[], name: string): string[] {
  const out: string[] = [];
  argv.forEach((a, i) => {
    if (a === name && argv[i + 1]) out.push(argv[i + 1]);
  });
  return out;
}
const arg = (argv: string[], name: string) => argAll(argv, name)[0];

/** The `statements` array of a structured report (JSON text); [] when absent. */
export function proposalsOf(json: string): unknown[] {
  if (!json || !json.trim()) return [];
  try {
    const r = JSON.parse(json) as { statements?: unknown };
    return Array.isArray(r?.statements) ? r.statements : [];
  } catch {
    return [];
  }
}

function summary(lines: string[]): void {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

export function main(argv: string[], root = process.cwd(), now = new Date()): number {
  const cmd = argv[0];
  if (cmd === 'ingest') {
    const tracker = arg(argv, '--tracker') ?? '';
    const pipeline = (arg(argv, '--pipeline') ?? '') as StatementPipeline;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tracker) || !['nightly', 'hourly-scan', 'human'].includes(pipeline)) {
      console.error('usage: statements-write.ts ingest --pipeline nightly|hourly-scan --tracker <slug> [--from file…] [--inbox name] [--apply-kpis]');
      return 2;
    }
    let raw: unknown[] = [];
    const from = argAll(argv, '--from');
    if (from.length) {
      for (const f of from) if (existsSync(f)) raw.push(...proposalsOf(readFileSync(f, 'utf8')));
    } else {
      const exec = process.env.EXECUTION_FILE && existsSync(process.env.EXECUTION_FILE) ? readFileSync(process.env.EXECUTION_FILE, 'utf8') : null;
      raw = proposalsOf(resolveStructuredOutput(process.env.STRUCTURED_OUTPUT, exec).json);
    }
    if (!raw.length) {
      console.log(`[statements] ${tracker}: no statements proposed`);
      return 0;
    }
    const idx = loadStatementIndex(root, { fresh: true });
    const res = validateProposals(raw, { idx, events: trackerEvents(root, tracker), tracker, pipeline, now });
    const written = appendStatements(root, res.accepted, { inbox: arg(argv, '--inbox') });
    console.log(`[statements] ${tracker}: ${raw.length} proposed, ${res.accepted.length} valid, ${written.length} new`);
    for (const s of written) console.log(`  + ${s.subject} ${s.property} = ${s.value.type === 'item' ? s.value.label : formatQuantity(s.value)} from ${s.validFrom} (${s.sources[0].eventId})`);
    for (const r of res.rejected) console.log(`::warning::statements ${tracker}: rejected ${JSON.stringify(r.proposal).slice(0, 200)} — ${r.reason}`);
    summary([
      `### Dated statements — ${tracker}`,
      `${raw.length} proposed, ${written.length} recorded, ${res.rejected.length} rejected.`,
      ...res.rejected.map((r) => `- rejected: ${r.reason}`),
    ]);
    if (argv.includes('--apply-kpis') && written.length) {
      for (const c of applyKpis(root, { tracker })) console.log(`  kpi ${c.tracker}/${c.kpiId}: ${c.action}${c.after ? ` ${c.before} → ${c.after}` : ''}${c.reason ? ` (${c.reason})` : ''}`);
    }
    return 0;
  }
  if (cmd === 'fold') {
    const r = foldInbox(root);
    console.log(`[statements] folded ${r.moved} statement(s) from ${r.files.length} inbox file(s)`);
    return 0;
  }
  if (cmd === 'apply-kpis') {
    const changes = applyKpis(root, { tracker: arg(argv, '--tracker'), dryRun: argv.includes('--dry-run') });
    for (const c of changes) console.log(`[statements] kpi ${c.tracker}/${c.kpiId}: ${c.action}${c.after !== undefined ? ` "${c.before}" → "${c.after}" (as of ${c.asOf})` : ''}${c.reason ? ` — ${c.reason}` : ''}`);
    const conflicts = changes.filter((c) => c.action === 'conflict' || c.action === 'missing');
    for (const c of conflicts) console.log(`::warning::statements: ${c.tracker}/${c.kpiId} ${c.action}: ${c.reason}`);
    summary([`### KPIs from dated statements`, ...changes.map((c) => `- ${c.tracker}/${c.kpiId}: ${c.action}${c.after !== undefined ? ` ${c.before} → ${c.after} (as of ${c.asOf})` : ''}${c.reason ? ` — ${c.reason}` : ''}`)]);
    return 0;
  }
  console.error('usage: statements-write.ts ingest|fold|apply-kpis …');
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
