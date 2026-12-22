#!/usr/bin/env tsx
/**
 * statements-seed.ts — first dated statements from the events already filed
 * (plan phase 6; owner decision 2026-12-20: offices and interest rates first).
 * Deterministic, offline, no model.
 *
 * Reads every tracker's daily partitions and proposes, from event titles:
 *   - policyRate: "<bank> cuts|raises|holds|… <…> rate(s) <…> to|at X%"
 *     ("Banxico unexpectedly cuts policy rate 25bp to 6.25%", "Fed Raises
 *     Interest Rates to 3.75%–4.00%"); the bank is a subjects.json name, or a
 *     bare "central bank" in a tracker of that bank's country. Titles about
 *     expectations ("signals", "odds", "expected", "could"…) or with two
 *     rates ("19%/20%") are skipped.
 *   - headOfState / headOfGovernment: "<Name> … sworn in | inaugurated |
 *     takes office | becomes … as [<Country>'s] [new|17th|first…] President |
 *     Prime Minister | Premier | Chancellor [of <Country>]"; the country is the
 *     one the title names, else the tracker's own `country`; a name the title
 *     shortens ("De la Espriella") is completed from the person catalog.
 * Each proposal then goes through the same validation as an agent's
 * (statements-write.ts validateProposals): event not unverified, sources
 * meeting the bar, figure or surname and office word in the event's text.
 *
 * `REVIEWED_EXCLUSIONS` lists what a person rejected after reading the event
 * (with why); everything else that validates is written with
 * `recordedBy: "seed"`.
 *
 * Usage:
 *   npx tsx scripts/ontology/statements-seed.ts            # dry run: candidates, decisions, needs-human list
 *   npx tsx scripts/ontology/statements-seed.ts --write    # append the valid ones (idempotent)
 *   npx tsx scripts/ontology/statements-seed.ts --json out.json
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatValue, surnameOf } from '../../src/lib/ontology/statements';
import { resolveEventDate } from '../../src/lib/timeline-utils';
import { loadStatementIndex, type StatementIndex } from '../../src/lib/ontology/statements-node';
import { appendStatements, trackerEvents, validateProposals, type EventRecord, type Proposal } from './statements-write';

/** Candidates a person read and rejected: `<tracker>/<eventId>` → why. */
export const REVIEWED_EXCLUSIONS: Record<string, string> = {};

/**
 * Offices a person read out of an event whose title no pattern reads, or that
 * sits in the timeline instead of a daily file. They pass the same checks as
 * everything else: this list only says where to look.
 */
export const REVIEWED_OFFICES: Array<{ tracker: string; eventId: string; proposal: Omit<Proposal, 'eventId'> }> = [
  { tracker: 'sheinbaum-presidency', eventId: 'sheinbaum-inauguration', proposal: { subject: 'Mexico', property: 'headOfState', value: 'Claudia Sheinbaum', validFrom: '2024-10-01' } },
  { tracker: 'nato-us-tensions', eventId: 'trump-inauguration-2025', proposal: { subject: 'United States', property: 'headOfState', value: 'Donald Trump', validFrom: '2025-01-20' } },
  { tracker: 'iraq', eventId: 'zaidi-formally-assumes-pm-duties-may16', proposal: { subject: 'Iraq', property: 'headOfGovernment', value: 'Ali al-Zaidi', validFrom: '2026-05-16' } },
  { tracker: 'paraguay-pena-impeachment', eventId: 'alliana-assumes-presidency-nov-6', proposal: { subject: 'Paraguay', property: 'headOfState', value: 'Pedro Alliana', validFrom: '2026-11-06' } },
];

export interface Candidate {
  tracker: string;
  event: EventRecord;
  proposal: Proposal;
  rule: 'rate' | 'office' | 'reviewed';
}

export interface Unparsed {
  tracker: string;
  event: EventRecord;
  why: string;
}

const FORECAST = /\b(?:signals?|signalled|signaled|expected|expects?|probability|odds|bets?|could|would|may|might|possible|forecasts?|seen|projected|likely|weighs?|debate|pressure|calls? for|urges?|demands?)\b/i;
const RATE_VERB = /\b(?:cuts?|lowers?|raises?|lifts?|hikes?|holds?|keeps?|leaves?|maintains?|trims?|slashes|reduces?|increases?|delivers?)\b/i;
const FIGURE = String.raw`(\d+(?:\.\d+)?)\s*%?(?:\s*[–-]\s*(\d+(?:\.\d+)?))?\s*%`;
/** "… rate(s) … to|at X%", or a hold with the rate implied: "Fed Holds at 3.75-4.00%", "keeps rates steady at 4%". */
const RATE_FIGURE = new RegExp(String.raw`\b(?:rates?|bank rate|selic)\b[^.;]{0,50}?\b(?:to|at)\s+(?:a\s+[\w-]+\s+)?${FIGURE}|\b(?:holds?|keeps?|leaves?|maintains?)\s+(?:(?:interest\s+|key\s+|policy\s+|benchmark\s+)?rates?\s+)?(?:steady\s+|unchanged\s+)?at\s+${FIGURE}`, 'i');
/** A probability, not a rate: "Rate Hike at 99% Market Probability". */
const ODDS_AFTER = /^\s*(?:market\s+)?(?:probability|odds|chance|likelihood|of\s+(?:economists|analysts|traders))/i;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Which bank a title names: an alias (all-caps aliases case-sensitively), else "central bank" in the tracker's country. */
export function bankOf(title: string, idx: StatementIndex, trackerCountry: string | null): string | null {
  const hits = new Set<string>();
  for (const s of idx.subjects) {
    for (const a of [s.labels.en, ...s.aliases]) {
      const re = a === a.toUpperCase() ? new RegExp(`\\b${escapeRe(a)}\\b`) : new RegExp(`\\b${escapeRe(a)}\\b`, 'i');
      if (re.test(title)) hits.add(s.id);
    }
  }
  if (hits.size === 1) return [...hits][0];
  if (hits.size > 1) return null;
  if (/\bcentral bank\b/i.test(title) && trackerCountry) {
    const own = idx.subjects.filter((s) => s.country === trackerCountry);
    if (own.length === 1) return own[0].id;
  }
  return null;
}

export function rateCandidate(ev: EventRecord, idx: StatementIndex, trackerCountry: string | null): Proposal | string | null {
  const t = ev.title;
  if (!RATE_VERB.test(t)) return null;
  const fig = t.match(RATE_FIGURE);
  if (!fig || fig.index === undefined) return null;
  const lo = fig[1] ?? fig[3];
  const hi = fig[1] !== undefined ? fig[2] : fig[4];
  const bank = bankOf(t, idx, trackerCountry);
  if (!bank) return /\bcentral bank|\bbank\b|\bfed\b|\becb\b|\bboj\b|\bboe\b/i.test(t) ? 'rate decision, bank not resolved' : null;
  // The decision clause is what leads up to the figure; what follows it ("…, signals end of easing") is context.
  const before = t.slice(0, fig.index + fig[0].length);
  if (FORECAST.test(before)) return 'rate title about expectations, not a decision';
  if (ODDS_AFTER.test(t.slice(fig.index + fig[0].length))) return 'a market probability, not a rate';
  if (!RATE_VERB.test(before)) return null;
  if (/\d\s*%\s*\/\s*\d/.test(t)) return 'two rates in one title';
  const value = hi ? `${lo}-${hi}%` : `${lo}%`;
  return { property: 'policyRate', subject: bank, value, validFrom: ev.date, eventId: ev.id };
}

const NAME_WORD = "(?:[\\p{Lu}][\\p{L}'’.-]+|de|la|del|da|dos|das|van|von|al|bin|el)";
const STOP_WORDS = new Set(['inaugurated', 'sworn', 'officially', 'becomes', 'became', 'takes', 'took', 'wins', 'is', 'was', 'elected', 'named', 'appointed', 'confirmed', 'formally', 'assumes']);
const OFFICE_TITLE = new RegExp(
  `\\b(?:is\\s+|was\\s+)?(?:officially\\s+|formally\\s+)?(?:elected\\s+and\\s+)?(?:(?:sworn\\s+in|inaugurated|takes\\s+office|took\\s+office|becomes|became|assumes\\s+office)\\s+as|becomes|became)\\s+` +
    `(?:(?<poss>[\\p{Lu}][\\p{L}'’. -]*?)['’]s\\s+)?(?:the\\s+)?(?:new\\s+)?(?:\\d+(?:st|nd|rd|th)\\s+)?(?:(?:first|youngest|oldest)[\\p{L}\\s-]{0,30}?\\s+)?` +
    `(?<office>president|prime\\s+minister|premier|chancellor)\\b(?!\\s+to\\b)(?:\\s+of\\s+(?:the\\s+)?(?<of>[\\p{Lu}][\\p{L}'’ -]+?))?(?=$|[\\s,;:—–(]|\\.)`,
  'iu',
);

/** Leading person name of a title: capitalised words (and particles) up to a verb. */
export function leadingName(title: string): string | null {
  const words = title.split(/\s+/);
  const out: string[] = [];
  for (const w of words) {
    const bare = w.replace(/[,:;]$/, '');
    if (STOP_WORDS.has(bare.toLowerCase())) break;
    if (!new RegExp(`^${NAME_WORD}$`, 'u').test(bare)) break;
    out.push(bare);
    if (bare !== w) break;
  }
  while (out.length && /^(?:de|la|del|da|dos|das|van|von|al|bin|el)$/.test(out[out.length - 1])) out.pop();
  if (out.length < 2 && !(out.length === 1 && out[0].length >= 4)) return null;
  // Titles that start with a role or place, not a name.
  if (/^(?:The|New|Iraq|Israel|President|Prime|Former|Acting)$/i.test(out[0])) return null;
  return out.join(' ');
}

export function officeCandidate(ev: EventRecord, idx: StatementIndex, trackerCountry: string | null): Proposal | string | null {
  const t = ev.title;
  const m = t.match(OFFICE_TITLE);
  if (!m || m.index === undefined || !m.groups) return null;
  if (/\b(?:vice|deputy)\s*$/i.test(t.slice(0, m.index + m[0].length - m.groups.office.length))) return null;
  // The name leads the title and nothing but a short clause ("wins a confidence vote and") stands between it and the verb.
  const prefix = t.slice(0, m.index);
  if (/[:;—–]/.test(prefix) || prefix.length > 80) return null;
  const name = leadingName(prefix);
  if (!name) return 'office change without a leading name';
  const office = m.groups.office.toLowerCase().replace(/\s+/g, ' ');
  const property = office === 'president' ? 'headOfState' : 'headOfGovernment';
  const named = m.groups.poss ?? m.groups.of;
  let country: string | null = null;
  if (named) {
    country = idx.resolveCountry(named.trim());
    if (!country) return `office of "${named.trim()}", not a state in the catalog`;
  } else {
    country = trackerCountry;
    if (!country) return 'office change in a tracker without a country';
  }
  // Complete a shortened name from the catalog ("De la Espriella" → "Abelardo de la Espriella").
  let full = name;
  if (!idx.person(name)) {
    const sn = surnameOf(name);
    const cands = personsBySurname(idx.root, sn, country);
    if (cands.length === 1) full = cands[0];
  }
  return { property, subject: country, value: full, validFrom: ev.date, eventId: ev.id };
}

function personsBySurname(root: string, surname: string, country: string): string[] {
  const out: string[] = [];
  const file = join(root, 'ontology', 'entities', 'persons.json');
  if (!existsSync(file)) return out;
  const persons = (JSON.parse(readFileSync(file, 'utf8')) as { entities: Array<{ labels: { en: string }; countries?: string[] }> }).entities;
  for (const p of persons) if ((p.countries ?? []).includes(country) && surnameOf(p.labels.en) === surname) out.push(p.labels.en);
  return out;
}

export function collect(root: string, idx: StatementIndex): { candidates: Candidate[]; unparsed: Unparsed[] } {
  const candidates: Candidate[] = [];
  const unparsed: Unparsed[] = [];
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    const cfgPath = join(root, 'trackers', slug, 'tracker.json');
    if (!existsSync(cfgPath)) continue;
    let cfg: { status?: string; country?: string };
    try {
      cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    } catch {
      continue;
    }
    if (cfg.status === 'draft') continue;
    const trackerCountry = cfg.country ? (idx.stateByIso.get(cfg.country)?.id ?? null) : null;
    for (const ev of trackerEvents(root, slug).values()) {
      for (const [rule, fn] of [['rate', rateCandidate], ['office', officeCandidate]] as const) {
        const r = fn(ev, idx, trackerCountry);
        if (!r) continue;
        if (typeof r === 'string') unparsed.push({ tracker: slug, event: ev, why: r });
        else candidates.push({ tracker: slug, event: ev, proposal: r, rule });
      }
    }
  }
  for (const r of REVIEWED_OFFICES) {
    const event = trackerEvents(root, r.tracker).get(r.eventId) ?? timelineEvent(root, r.tracker, r.eventId);
    if (event) candidates.push({ tracker: r.tracker, event, proposal: { ...r.proposal, eventId: r.eventId }, rule: 'reviewed' });
  }
  return { candidates, unparsed };
}

/** A timeline event whose `year` names a day ("Oct 1, 2024"); the daily files hold the rest. */
export function timelineEvent(root: string, tracker: string, id: string): EventRecord | null {
  const file = join(root, 'trackers', tracker, 'data', 'timeline.json');
  if (!existsSync(file)) return null;
  const eras = JSON.parse(readFileSync(file, 'utf8')) as Array<{ events?: Array<EventRecord & { year?: string }> }>;
  const e = eras.flatMap((era) => era.events ?? []).find((ev) => ev.id === id);
  const date = e && /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(e.year ?? '') ? resolveEventDate(e.year!) : null;
  if (!e || !date) return null;
  return { id, date, title: e.title, detail: e.detail ?? '', status: e.status, sources: e.sources ?? [] };
}

export function main(argv: string[], root = process.cwd(), now = new Date()): number {
  const idx = loadStatementIndex(root, { fresh: true });
  const { candidates, unparsed } = collect(root, idx);
  const decisions: Array<{ tracker: string; eventId: string; date: string; title: string; proposal: Proposal; decision: string }> = [];
  const accepted = [];
  for (const c of candidates) {
    const key = `${c.tracker}/${c.event.id}`;
    const base = { tracker: c.tracker, eventId: c.event.id, date: c.event.date, title: c.event.title, proposal: c.proposal };
    if (REVIEWED_EXCLUSIONS[key]) {
      decisions.push({ ...base, decision: `excluded by review: ${REVIEWED_EXCLUSIONS[key]}` });
      continue;
    }
    const res = validateProposals([c.proposal], { idx, events: new Map([[c.event.id, c.event]]), tracker: c.tracker, pipeline: 'seed', now });
    if (res.accepted.length) {
      accepted.push(...res.accepted);
      decisions.push({ ...base, decision: `valid: ${res.accepted[0].subject} ${res.accepted[0].property} = ${formatValue(res.accepted[0].value)}` });
    } else decisions.push({ ...base, decision: `needs a human: ${res.rejected[0].reason}` });
  }
  for (const d of decisions) console.log(`${d.date} ${d.tracker}/${d.eventId}\n    ${d.title}\n    → ${d.proposal.property} ${d.proposal.subject} = ${d.proposal.value}: ${d.decision}`);
  console.log(`\n${candidates.length} candidates, ${accepted.length} valid; ${unparsed.length} titles matched a pattern but could not be read:`);
  for (const u of unparsed) console.log(`  ${u.event.date} ${u.tracker}/${u.event.id}: ${u.why} — ${u.event.title}`);
  const jsonOut = argv[argv.indexOf('--json') + 1];
  if (argv.includes('--json') && jsonOut) writeFileSync(jsonOut, JSON.stringify({ decisions, unparsed: unparsed.map((u) => ({ tracker: u.tracker, eventId: u.event.id, date: u.event.date, title: u.event.title, why: u.why })) }, null, 2) + '\n');
  if (argv.includes('--write')) {
    const written = appendStatements(root, accepted);
    console.log(`wrote ${written.length} new statement(s)`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
