/**
 * ontology/offices.ts — who holds which office, written once per person
 * (`ontology/statements/offices.json`) and read by every topic (plan 2.5).
 *
 * Why: each topic's political.json said it in its own words and nobody
 * corrected them together. On 2026-12-24 Khamenei was Supreme Leader on
 * /lebanon/ ten months after his death, Netanyahu was Prime Minister on one
 * page and former on the next, and `role` had become a news log: 661 of 3,177
 * were over 120 characters, the longest 3,892; Trump had 16 rows on one page.
 *
 * So `role` is an office and its years (≤ ROLE_MAX), what matters of the
 * person in the topic goes in `note` (≤ NOTE_MAX), and for a person in the
 * register the role of every open topic is the register's own line. An office
 * with a `seat` follows the dated statements (statements.ts): when they name
 * somebody else, the term ends that day and the new holder gets an entry. A
 * closed topic keeps the office people had in it and is never touched here.
 *
 * Pure. Files: `offices-node.ts`; the pass over a run's rows:
 * scripts/settle-political.ts.
 */
import { z } from 'zod';
import { foldText, samePerson, SUBJECT_RE, type Period, type StatementProperty } from './statements';

export const ROLE_MAX = 80;
export const NOTE_MAX = 240;

const partialDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'YYYY, YYYY-MM or YYYY-MM-DD');

export const OfficeEntrySchema = z.object({
  name: z.string().min(2),
  /** Other ways the topics write the name. */
  aliases: z.array(z.string().min(2)).optional(),
  /** "Prime Minister of Israel": the office alone, no years and no "former". */
  office: z.string().min(2),
  officeEs: z.string().min(2).optional(),
  /** Oldest first; only the last one may be open. */
  terms: z.array(z.object({ from: partialDate, to: partialDate.optional() })).min(1),
  /** The person died in office. */
  end: z.enum(['died', 'killed']).optional(),
  /** The office the dated statements decide. */
  seat: z.object({ subject: z.string().regex(SUBJECT_RE), property: z.enum(['headOfState', 'headOfGovernment']) }).optional(),
  source: z.object({ name: z.string().min(1), url: z.string().url() }),
  /** Day somebody last looked. */
  checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).superRefine((e, ctx) => {
  e.terms.forEach((t, i) => {
    if (!t.to && i < e.terms.length - 1) ctx.addIssue({ code: 'custom', path: ['terms', i], message: 'only the last term may be open' });
    if (t.to && t.to < t.from.slice(0, t.to.length)) ctx.addIssue({ code: 'custom', path: ['terms', i], message: 'ends before it starts' });
  });
  if (e.end && !e.terms[e.terms.length - 1].to) ctx.addIssue({ code: 'custom', path: ['end'], message: 'a person who died has no open term' });
});
export type OfficeEntry = z.infer<typeof OfficeEntrySchema>;
export const OfficeFileSchema = z.object({ version: z.literal(1), people: z.array(OfficeEntrySchema) });

// ── People ──

const TITLES = /^(?:dr|prof|gen|general|lt gen|lieutenant general|maj gen|brig gen|col|lt col|capt|adm|admiral|rear admiral|field marshal|marshal|president|prime minister|vice president|rep|sen|gov|governor|judge|justice|chief justice|bishop|archbishop|cardinal|king|queen|sheikh|prince|sir|rabbi|barrister|ambassador|mullah|grand ayatollah|ayatollah|mk|rev)\s+/;

/** What makes two rows the same person: the name without parentheses, titles, nicknames, accents and "Jr.". */
export function personKey(name: string): string {
  let k = foldText(name.replace(/\(.*?\)/g, ' ').replace(/(^|\s)['"‘“][^'"’”]+['"’”](?=\s|$)/g, ' ').split(' — ')[0]);
  for (let next = k.replace(TITLES, ''); next !== k; next = k.replace(TITLES, '')) k = next;
  // A name in another script folds to nothing: the text as written tells it apart.
  // "(1925–1968)" is a person of the past: not the son of the same name who holds an office today.
  const lived = /\((\d{4})\s*[–-]\s*(\d{4})\)/.exec(name);
  return `${k.replace(/\s(?:jr|sr)$/, '') || name.trim().toLowerCase()}${lived ? ` ${lived[1]} ${lived[2]}` : ''}`;
}

export type OfficeRegister = ReadonlyMap<string, OfficeEntry>;

export function officeRegister(people: readonly OfficeEntry[]): OfficeRegister {
  const out = new Map<string, OfficeEntry>();
  for (const p of people) for (const n of [p.name, ...(p.aliases ?? [])]) out.set(personKey(n), p);
  return out;
}

// ── The line a page shows ──

type Lang = 'en' | 'es';
const MONTHS: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
};
const when = (d: string, l: Lang): string => (d.length > 4 ? `${MONTHS[l][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : d);

export const holdsOffice = (e: OfficeEntry): boolean => !e.terms[e.terms.length - 1].to;

/** "2022–Dec 2026", "Jul–Aug 2026", "2017–2021". */
function span(t: { from: string; to?: string }, l: Lang): string {
  const to = t.to!;
  if (t.from.slice(0, 4) !== to.slice(0, 4)) return `${t.from.slice(0, 4)}–${when(to, l)}`;
  return t.from.length > 4 && to.length > 4 && t.from.slice(0, 7) !== to.slice(0, 7) ? `${MONTHS[l][Number(t.from.slice(5, 7)) - 1]}–${when(to, l)}` : when(to, l);
}

/**
 * "President of the United States (2017–2021 and since Jan 2025)",
 * "Former Prime Minister of Israel (2022–Dec 2026)". The Spanish puts the
 * dates where "ex" would go, so it needs no gendered prefix.
 */
export function officeRole(e: OfficeEntry, locale: Lang = 'en'): string {
  const office = (locale === 'es' && e.officeEs) || e.office;
  const last = e.terms[e.terms.length - 1];
  const past = e.terms.slice(0, -1).map((t) => (t.to!.slice(0, 4) === t.from.slice(0, 4) ? t.from.slice(0, 4) : `${t.from.slice(0, 4)}–${t.to!.slice(0, 4)}`));
  if (!last.to) {
    const since = `${locale === 'es' ? 'desde' : 'since'} ${when(last.from, locale)}`;
    return `${office} (${past.length ? `${past.join(', ')} ${locale === 'es' ? 'y' : 'and'} ${since}` : since})`;
  }
  const spans = [...past, span(last, locale)].join(', ');
  if (e.end) return `${office} (${spans}, ${locale === 'es' ? 'hasta su muerte' : e.end})`;
  return locale === 'es' ? `${office} (${spans})` : `Former ${office} (${spans})`;
}

// ── Following the statements ──

/**
 * The register after the dated statements: a term whose seat went to somebody
 * else ends that day, and the new holder gets an entry with the same office.
 */
export function followStatements(
  people: readonly OfficeEntry[],
  current: (subject: string, property: StatementProperty) => Period | null,
  today: string,
): { people: OfficeEntry[]; changed: string[] } {
  const out = people.map((p) => ({ ...p, terms: p.terms.map((t) => ({ ...t })) }));
  const changed: string[] = [];
  for (const p of people) {
    if (!p.seat || !holdsOffice(p)) continue;
    const period = current(p.seat.subject, p.seat.property);
    const last = p.terms[p.terms.length - 1];
    if (!period || period.value.type !== 'item' || period.validFrom > today || period.validFrom <= last.from) continue;
    const holder = period.value.label;
    if (samePerson({ label: p.name }, { label: holder }) || (p.aliases ?? []).some((a) => samePerson({ label: a }, { label: holder }))) continue;
    const best = [...period.sources].sort((a, b) => a.tier - b.tier)[0];
    const source = { name: best.name, url: best.url };
    const mine = out.find((x) => x.name === p.name)!;
    mine.terms[mine.terms.length - 1].to = period.validFrom;
    Object.assign(mine, { source, checked: today });
    changed.push(p.name);
    // Somebody the register already knows by another office keeps the entry a person wrote.
    if (out.some((x) => [x.name, ...(x.aliases ?? [])].some((n) => personKey(n) === personKey(holder)))) continue;
    out.push({ name: holder, office: p.office, terms: [{ from: period.validFrom }], seat: p.seat, source, checked: today });
    changed.push(holder);
  }
  return { people: out, changed };
}

/** The office and dates a role written as the register writes them states, or null. */
export function parseOfficeRole(role: string): { office: string; from?: string; to?: string } | null {
  const m = role.trim().match(/^(former\s+)?([^()]+?)\s*\(([^()]*)\)$/i);
  if (!m) return null;
  const date = (s: string): string | undefined => {
    const d = s.trim().match(/^(?:([A-Z][a-z]{2})[a-z]*\.?\s+)?(?:(\d{1,2}),?\s+)?(\d{4})$/);
    if (!d) return undefined;
    const month = d[1] ? MONTHS.en.indexOf(d[1]) + 1 : 0;
    if (!month) return d[3];
    return `${d[3]}-${String(month).padStart(2, '0')}${d[2] ? `-${d[2].padStart(2, '0')}` : ''}`;
  };
  const office = m[2].trim();
  const since = m[3].match(/since\s+(.+)$/i);
  if (since && !m[1]) return date(since[1]) ? { office, from: date(since[1]) } : null;
  const until = m[3].match(/until\s+(.+)$/i) ?? m[3].match(/[–-]\s*([^–-]+)$/);
  const to = until ? date(until[1]) : undefined;
  return m[1] && to ? { office, from: date(m[3].split(/[–-]/)[0]), to } : null;
}

// ── A role is not a news log ──

const CLAUSE = /\s*;\s+|\s+—\s+|(?<=[\p{Ll}\d\u0002\]'’"%]\.)(?<!\b(?:St|Sgt|Gen|Lt|Col|Maj|Brig|Adm|Dr|Mr|Mrs|Ms|Rep|Sen|Gov|Prof|Jr|Sr|No|vs)\.)\s+(?=[\p{Lu}'"])/gu;

/** The clauses of a text and where each begins and ends in it; nothing inside parentheses is split. */
function clauses(text: string): { text: string; start: number; end: number }[] {
  // Parentheses keep their length, so the places are those of the text itself.
  const masked = text.replace(/\([^()]*\)/g, (p) => '\u0002'.repeat(p.length));
  const out: { text: string; start: number; end: number }[] = [];
  let start = 0;
  for (const m of [...masked.matchAll(CLAUSE), { index: text.length, 0: '' }]) {
    if (m.index > start) out.push({ text: text.slice(start, m.index), start, end: m.index });
    start = m.index + m[0].length;
  }
  return out;
}

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
/** Dated news ("Sep 8, 2026: announced…", "on May 12, 2026 ordered"): it has its place in the events. */
const NEWS = new RegExp(`\\b${MONTH}\\s+\\d{1,2}\\b|\\bDay \\d+\\b`, 'i');
const STARTS_DATED = new RegExp(`^(?:${MONTH} \\d|Day \\d)`, 'i');

/**
 * A role that fits: the first clause, and what follows it as the note, whole
 * clauses until one is dated news or does not fit. `null` when the first
 * clause gives no role of ROLE_MAX.
 */
export function splitRole(role: string, noteMax = NOTE_MAX): { role: string; note?: string } | null {
  const text = role.replace(/\s+/g, ' ').trim();
  const [first, ...rest] = clauses(text);
  if (!first) return null;
  const trim = (s: string) => s.replace(/[\s.,;:]+$/, '');
  let short = trim(first.text);
  if (short.length > ROLE_MAX) short = trim(short.replace(/\s*\([^()]*\)/g, ''));
  while (short.length > ROLE_MAX && short.includes(', ')) short = short.slice(0, short.lastIndexOf(', '));
  if (!short || short.length > ROLE_MAX || STARTS_DATED.test(short)) return null;
  let note = '';
  for (const c of rest) {
    const upTo = trim(text.slice(rest[0].start, c.end));
    if (NEWS.test(c.text) || upTo.length > noteMax) break;
    note = upTo;
  }
  return note ? { role: short, note: note[0].toUpperCase() + note.slice(1) } : { role: short };
}

/** Whole clauses of a note, as many as fit. */
export function fitNote(text: string): string | undefined {
  if (text.trim().length <= NOTE_MAX) return text.trim() || undefined;
  let out = '';
  for (const s of text.trim().split(/(?<=[.;])\s+/)) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > NOTE_MAX) break;
    out = next;
  }
  return out.replace(/;$/, '') || undefined;
}

// ── A topic's rows ──

export interface WhoRow {
  id: string;
  name: string;
  role: string;
  note?: string;
  quote?: string;
  quoteSource?: { date?: string };
  lastUpdated?: string;
}

/** One row per person: the first keeps its place, the newest sourced quotation wins, a missing note is taken from the others. */
export function onePerPerson<T extends WhoRow>(rows: readonly T[], register: OfficeRegister = new Map()): { rows: T[]; merged: string[] } {
  const keyOf = (name: string) => { const k = personKey(name); const e = register.get(k); return e ? personKey(e.name) : k; };
  const out = new Map<string, T>();
  const merged: string[] = [];
  for (const row of rows) {
    const k = keyOf(row.name);
    const first = out.get(k);
    if (!first) { out.set(k, { ...row }); continue; }
    merged.push(row.id);
    if (row.quote?.trim() && row.quoteSource && (!first.quoteSource || (row.quoteSource.date ?? '') > (first.quoteSource.date ?? ''))) {
      first.quote = row.quote;
      first.quoteSource = row.quoteSource;
    }
    if (!first.note && row.note) first.note = row.note;
    if ((row.lastUpdated ?? '') > (first.lastUpdated ?? '')) first.lastUpdated = row.lastUpdated;
  }
  return { rows: [...out.values()], merged };
}

/** What is wrong with a topic's rows, for the validator: `error` a run's own pass fixes, `warning` is between topics. */
export function whoProblems(rows: readonly WhoRow[], opts: { open: boolean; register: OfficeRegister }): { id: string; level: 'error' | 'warning'; message: string }[] {
  const out: { id: string; level: 'error' | 'warning'; message: string }[] = [];
  for (const r of rows) {
    if (r.role.length > ROLE_MAX) out.push({ id: r.id, level: 'error', message: `role has ${r.role.length} characters (max ${ROLE_MAX}): an office and its years; the rest goes in note` });
    if ((r.note?.length ?? 0) > NOTE_MAX) out.push({ id: r.id, level: 'error', message: `note has ${r.note!.length} characters (max ${NOTE_MAX})` });
    const e = opts.open ? opts.register.get(personKey(r.name)) : undefined;
    if (e && r.role !== officeRole(e)) out.push({ id: r.id, level: 'warning', message: `${r.name}: "${r.role}", and ontology/statements/offices.json says "${officeRole(e)}"` });
  }
  for (const id of onePerPerson(rows, opts.register).merged) out.push({ id, level: 'error', message: `a second row for ${rows.find((r) => r.id === id)?.name}` });
  return out;
}

/** People outside the register who hold an office on one open topic and have lately left one on another. */
export function disagreements(rows: readonly { topic: string; name: string; role: string }[], register: OfficeRegister): { name: string; roles: { topic: string; role: string }[] }[] {
  const by = new Map<string, { name: string; roles: { topic: string; role: string }[] }>();
  for (const r of rows) {
    const k = personKey(r.name);
    if (register.has(k)) continue;
    const e = by.get(k) ?? { name: r.name, roles: [] };
    e.roles.push({ topic: r.topic, role: r.role });
    by.set(k, e);
  }
  const years = (role: string) => (role.match(/\b(?:1[0-9]|20)\d{2}\b/g) ?? []).map(Number);
  const left = (role: string) => /\b(?:former|until|resigned|removed|ousted)\b/i.test(role) || /[–-]\s*(?:[A-Z][a-z]{2} )?20[2-9]\d\b/.test(role);
  // "Emperor (1804–1815)" and "French General" are the same life told twice, not an office out of date.
  const now = (role: string) => !left(role) && !(years(role).length && !/present|since|[–-]\s*\)/i.test(role));
  return [...by.values()].filter((e) => e.roles.some((x) => left(x.role)) && e.roles.some((x) => now(x.role)));
}
