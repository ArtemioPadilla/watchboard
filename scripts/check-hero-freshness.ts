#!/usr/bin/env tsx
/**
 * check-hero-freshness.ts — is what the reader sees first as recent as the
 * events below it? (2026-12-19 data audit, step 6 item 1). Deterministic,
 * offline, no model.
 *
 * The audit found events arriving almost daily while the hero above them
 * stood still: in 52 of 79 live trackers `meta.provenance.generatedAt` was
 * 14+ days behind the newest event; israel-palestine's headline said Dec 10
 * and its subtitle Sep 7; its political panel still listed Netanyahu as
 * "Prime Minister (2022–present)" after the Eisenkot government was sworn in.
 *
 * Hero: for each active tracker — live ones, and historical or country ones
 * whose newest event is less than RECENT_EVENT_DAYS (365) old (round-2 audit:
 * 22 of them had a hero 7+ days behind their 2026 events, european-union 91
 * days, nigeria and japan over 60, and nobody looked) — the newest event
 * (daily partitions up to today) against the hero's own dates — `meta.provenance.generatedAt`
 * (when the hero was written) and the latest date the subtitle mentions. A
 * tracker is stale when either is more than `--max-lag` days (3) behind the
 * newest event, or neither is known and the newest event is of the last 30, or when its headline states a count that one of its KPIs,
 * verified after the hero was written, contradicts
 * (check-kpi-contradictions.ts heroContradictions), or when headline and
 * subtitle give two counts of killed or injured (`ownContradiction`). What
 * stays behind is rewritten the same night by scripts/settle-heroes.ts. A hero with no provenance and no dated subtitle is listed as
 * undated, not stale.
 *
 * Political: an entry whose role says the person holds an office now
 * ("Prime Minister of Israel (2022–present)") is contradicted by an event of
 * the last `--political-days` days (30) whose title says the person was
 * ousted, resigned or lost the office ("…, Ending Netanyahu's Tenure"), or
 * that someone else was sworn in / took office / was elected to that office
 * (same country when the title names one). Rule-based and title-only; an
 * entry updated on or after the event is left alone.
 *
 * Output: `public/_metrics/hero-freshness.json`; with `--list <file>` the
 * stale slugs one per line, most behind first (what the nightly uses to
 * force its hero step);
 * `GITHUB_OUTPUT` `hero_stale` (comma-separated), `hero_stale_count`,
 * `political_flags`; a step-summary table. Never fails: it is a monitor.
 *
 * Usage:
 *   npx tsx scripts/check-hero-freshness.ts [--now ISO] [--max-lag 3] [--political-days 30] [--out path] [--list file] [--print]
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { heroContradictions, type KpiLike } from './check-kpi-contradictions';
import { formatValue } from '../src/lib/ontology/statements';
import { loadStatementIndex, politicalStatuses } from '../src/lib/ontology/statements-node';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_PATH = 'public/_metrics/hero-freshness.json';
/** A topic with news opens with news: 7 until 2026-12-24, when Brazil opened with a headline 33 days old under "updated 4 h ago". */
export const MAX_LAG_DAYS = 3;
/** An opening text without any date is behind while its topic has an event this recent. */
export const UNDATED_NEWS_DAYS = 30;
export const POLITICAL_DAYS = 30;
/** A historical tracker is checked while its newest event is younger than this. */
export const RECENT_EVENT_DAYS = 365;
const DAY = 86_400_000;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export interface HeroStatus {
  slug: string;
  newestEvent: string | null;
  heroGeneratedAt: string | null;
  subtitleDate: string | null;
  headlineDate: string | null;
  /** Days the hero's write date is behind the newest event. */
  heroLagDays: number | null;
  /** Days the subtitle's latest date is behind the newest event. */
  subtitleLagDays: number | null;
  stale: boolean;
  undated: boolean;
  reasons: string[];
}

export interface PoliticalFlag {
  slug: string;
  entryId: string;
  name: string;
  office: string;
  /**
   * ousted / successor: an event title of the window (rule-based). statement:
   * the dated statement for the office (ontology/statements) names someone
   * else since after the entry was written — PoliticalGrid already shows the
   * entry as no longer in office. statement-conflict: the entry was written
   * after the statement, or says the term began later: a person must look.
   */
  rule: 'ousted' | 'successor' | 'statement' | 'statement-conflict';
  event: { id: string; date: string; title: string };
  statement?: { subject: string; property: string; holder: string; validFrom: string; sources: string[]; reason?: string };
}

export interface HeroReport {
  version: 1;
  generatedAt: string;
  maxLagDays: number;
  politicalDays: number;
  trackersChecked: number;
  staleCount: number;
  stale: string[];
  undated: string[];
  trackers: HeroStatus[];
  political: PoliticalFlag[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);

/**
 * Latest date a text mentions, not after `today`: "Sep 7", "September 7,
 * 2026", "7 September 2026", "2026-09-07". A date without a year takes
 * today's year, or the year before when that would be in the future.
 */
export function latestMentionedDate(text: string, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const found: string[] = [];
  const push = (y: number, m: number, d: number) => {
    if (m < 0 || d < 1 || d > 31) return;
    let s = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (Number.isNaN(Date.parse(s))) return;
    if (s > today && y === year) s = `${y - 1}${s.slice(4)}`;
    if (s <= today) found.push(s);
  };
  for (const m of text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?/gi)) {
    push(m[3] ? Number(m[3]) : year, MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), Number(m[2]));
  }
  for (const m of text.matchAll(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:,?\s+(\d{4}))?/gi)) {
    push(m[3] ? Number(m[3]) : year, MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), Number(m[1]));
  }
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) push(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return found.sort().pop() ?? null;
}

interface MetaLike {
  heroHeadline?: unknown;
  heroSubtitle?: unknown;
  provenance?: { generatedAt?: unknown } | null;
}

const HARM: Record<string, RegExp> = {
  killed: /\b(?:kill(?:s|ed|ing)?|dead|deaths?|died|die)\b/i,
  injured: /\b(?:injur(?:e[sd]?|ing)|wound(?:s|ed|ing)?|hurt)\b/i,
};
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const COUNT = `(\\d{1,3}(?:,\\d{3})+|\\d+|${WORDS.slice(1).join('|')})`;
const FEW = '(?:\\s+(?:at|least|about|nearly|more|than|over|another|people|civilians|persons|others)){0,3}';

/** "kill seven, injure at least 88" → { killed: [7], injured: [88] }. */
export function harmCounts(text: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [kind, verb] of Object.entries(HARM)) {
    const v = verb.source.replace(/^\\b|\\b$/g, '');
    for (const m of text.matchAll(new RegExp(`\\b${v}${FEW}\\s+${COUNT}\\b|(?<!\\b(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\\.? )\\b${COUNT}${FEW}\\s+(?:were\\s+)?${v}\\b`, 'gi'))) {
      const raw = (m[1] ?? m[2]).toLowerCase();
      const n = WORDS.includes(raw) ? WORDS.indexOf(raw) : Number(raw.replace(/,/g, ''));
      (out[kind] ??= []).push(n);
    }
  }
  for (const m of text.matchAll(/\b(?:death )?toll\b[^.;]{0,30}?\b(?:to|past|passes|reaches|of|at)\s+(?:at least\s+)?(\d[\d,]*)/gi)) (out.killed ??= []).push(Number(m[1].replace(/,/g, '')));
  return out;
}

/**
 * Headline and summary that count the same harm differently: seven killed in
 * both, 88 injured above and 71 below (audit h1b 19). One count alone is the
 * same fact only when the two are close ("passes 30", "33 by Dec 17"): a
 * summary also tells other events, each with its own.
 */
export function ownContradiction(headline: string, subtitle: string): string | null {
  const a = harmCounts(headline);
  const b = harmCounts(subtitle);
  const both = Object.keys(HARM).filter((k) => a[k]?.length && b[k]?.length);
  const agrees = (k: string): boolean => a[k].some((n) => b[k].includes(n));
  const close = (k: string): boolean => a[k].some((n) => b[k].some((m) => n > 5 && Math.max(n, m) <= 1.25 * Math.min(n, m)));
  const kind = both.find((k) => !agrees(k) && (both.some(agrees) || close(k)));
  return kind ? `the headline says ${a[kind].join(', ')} ${kind}; the summary says ${b[kind].join(', ')}` : null;
}

export function heroStatus(slug: string, meta: MetaLike, newestEvent: string | null, today: string, maxLag = MAX_LAG_DAYS): HeroStatus {
  const gen = typeof meta.provenance?.generatedAt === 'string' ? meta.provenance.generatedAt.slice(0, 10) : null;
  const subtitleDate = typeof meta.heroSubtitle === 'string' ? latestMentionedDate(meta.heroSubtitle, today) : null;
  const headlineDate = typeof meta.heroHeadline === 'string' ? latestMentionedDate(meta.heroHeadline, today) : null;
  const heroLagDays = newestEvent && gen ? Math.max(0, days(newestEvent, gen)) : null;
  const subtitleLagDays = newestEvent && subtitleDate ? Math.max(0, days(newestEvent, subtitleDate)) : null;
  const reasons: string[] = [];
  if (heroLagDays !== null && heroLagDays > maxLag) reasons.push(`hero written ${gen}, ${heroLagDays} days before the newest event (${newestEvent})`);
  if (subtitleLagDays !== null && subtitleLagDays > maxLag) reasons.push(`subtitle's latest date ${subtitleDate} is ${subtitleLagDays} days before the newest event (${newestEvent})`);
  // Nothing says when it was written: with news this month, that is behind too (Pakistan opened with a bombing of May).
  const undated = newestEvent !== null && gen === null && subtitleDate === null;
  if (undated && days(today, newestEvent) <= UNDATED_NEWS_DAYS) reasons.push(`no date in the opening text; the newest event is of ${newestEvent}`);
  const own = ownContradiction(String(meta.heroHeadline ?? ''), String(meta.heroSubtitle ?? ''));
  if (own && newestEvent && days(today, newestEvent) <= RECENT_EVENT_DAYS) reasons.push(own);
  return {
    slug,
    newestEvent,
    heroGeneratedAt: gen,
    subtitleDate,
    headlineDate,
    heroLagDays,
    subtitleLagDays,
    stale: reasons.length > 0,
    undated,
    reasons,
  };
}

// ── Political ──

/** Offices an entry can hold "now", longest first so "deputy prime minister" is not read as "prime minister". */
export const OFFICES = [
  'deputy prime minister', 'prime minister', 'vice president', 'president', 'chancellor', 'premier', 'supreme leader',
  'foreign minister', 'defense minister', 'defence minister', 'finance minister', 'interior minister', 'governor', 'mayor',
  'speaker', 'secretary-general', 'secretary general', 'opposition leader', 'leader of the opposition', 'king', 'queen', 'emir', 'chief of staff',
];

/** Offices the role text says the person holds now: "Prime Minister of Israel (2022–present…)". */
export function currentOffices(role: string): Array<{ office: string; country: string | null }> {
  const out: Array<{ office: string; country: string | null }> = [];
  for (const m of role.matchAll(/([A-Z][A-Za-z'’ .-]{2,80}?)\s*\(([^)]*?)\)/g)) {
    if (!/\b(?:present|incumbent|current|since \d{4})\b/i.test(m[2])) continue;
    const title = m[1].toLowerCase();
    const office = OFFICES.find((o) => new RegExp(`\\b${o}\\b`).test(title));
    if (!office) continue;
    const c = title.match(/\bof (?:the )?([a-z][a-z' -]{2,30})$/);
    out.push({ office, country: c ? c[1].trim() : null });
  }
  return out;
}

const OUSTED = /\b(?:ousted|oust(?:s|ing)?|resign(?:s|ed|ing|ation)?|steps? down|stepped down|toppled|impeached|removed from office|loses? (?:power|office|(?:a |the )?(?:no-)?confidence vote)|lost (?:power|office|(?:a |the )?(?:no-)?confidence vote)|end(?:s|ed|ing)? [^,;]{0,30}\b(?:tenure|rule|premiership|presidency))\b/i;
/** "Ramaphosa Rejects Resignation Calls": the person refuses to go, which is no ouster. */
const REFUSED = /\b(?:rejects?|rejected|refuses?|refused|dismiss(?:es|ed)?|defies|defied|denies|denied|rules? out|ruled out|survives?|survived|resists?|resisted)\b[^,;]{0,40}\b(?:resign|calls?|demands?|ouster|impeach|no-confidence|confidence)/i;
const SUCCESSOR_VERB = '(?:sworn in as|takes? office as|took office as|elected(?: as)?|named(?: as)?|appointed(?: as)?|becomes|became|confirmed as|installed as|new)';

/** Surname of an entry's name ("Benjamin Netanyahu" → "netanyahu"). */
export function surname(name: string): string {
  const parts = name.replace(/\(.*?\)/g, '').trim().split(/\s+/);
  return (parts[parts.length - 1] ?? '').toLowerCase().replace(/[^a-z\u00c0-\u024f'-]/g, '');
}

interface PolEntry {
  id?: unknown;
  name?: unknown;
  role?: unknown;
  lastUpdated?: unknown;
}

export function politicalFlags(
  slug: string,
  entries: PolEntry[],
  events: Array<{ date: string; id: string; title: string }>,
): PoliticalFlag[] {
  const out: PoliticalFlag[] = [];
  for (const e of entries) {
    if (typeof e.name !== 'string' || typeof e.role !== 'string') continue;
    const offices = currentOffices(e.role);
    if (!offices.length) continue;
    const sn = surname(e.name);
    if (sn.length < 3) continue;
    const updated = typeof e.lastUpdated === 'string' ? e.lastUpdated.slice(0, 10) : '';
    for (const ev of events) {
      if (updated && ev.date <= updated) continue;
      const t = ev.title;
      const lower = t.toLowerCase();
      const namesPerson = new RegExp(`\\b${sn}\\b`, 'i').test(t);
      let rule: PoliticalFlag['rule'] | null = null;
      let office = offices[0].office;
      if (namesPerson && OUSTED.test(t) && !REFUSED.test(t)) {
        rule = 'ousted';
      } else {
        for (const o of offices) {
          const m = lower.match(new RegExp(`${SUCCESSOR_VERB}\\s+(?:(?:the|its|their|a)\\s+)?(?:([a-z]+)(?:'s|’s)\\s+)?(?:new\\s+)?(?:[a-z]+\\s+){0,2}?${o.office}\\b(?:\\s+of\\s+([a-z]+))?`));
          if (!m) continue;
          // The deputy is not the office, nor the vice president the president.
          const lead = lower.slice(0, lower.indexOf(o.office, m.index));
          if (o.office !== 'deputy prime minister' && /deputy\s+$/.test(lead)) continue;
          if (o.office === 'president' && /\bvice[\s-]+$/.test(lead)) continue;
          const named = (m[1] ?? m[2] ?? '').replace(/'s$/, '');
          if (named && o.country && !o.country.startsWith(named.slice(0, 4))) continue;
          // "Netanyahu sworn in as prime minister" is the incumbent, not a successor.
          if (namesPerson && !/\b(?:ending|replacing|succeeding|after|ousting|unseating|defeating)\b/i.test(t)) continue;
          rule = 'successor';
          office = o.office;
          break;
        }
      }
      if (!rule) continue;
      out.push({ slug, entryId: String(e.id ?? '?'), name: e.name, office, rule, event: ev });
      break; // the newest evidence is enough
    }
  }
  return out;
}

// ── Dated statements ──

/**
 * Political flags from the dated statements (ontology/statements): every
 * active tracker's entries whose office the statement for that office gives
 * to someone else. A rule-based flag of the same entry is dropped: the
 * statement flag says the same with a checked source, or the statement says
 * the person holds the office — unless the flag's event is newer than the
 * statement, which may then be behind.
 */
export function withStatementFlags(root: string, flags: PoliticalFlag[], today: string): PoliticalFlag[] {
  const idx = loadStatementIndex(root, { fresh: true });
  if (!idx.statements.length) return flags;
  const out: PoliticalFlag[] = [];
  const decided = new Map<string, { kind: string; asOf: string }>();
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    const cfg = readJson<{ status?: string } | null>(join(root, 'trackers', slug, 'tracker.json'), null);
    if (!cfg || cfg.status !== 'active') continue;
    const entries = readJson<PolEntry[]>(join(root, 'trackers', slug, 'data', 'political.json'), []);
    const byId = new Map((Array.isArray(entries) ? entries : []).map((e) => [String(e.id ?? '?'), e]));
    for (const [entryId, st] of politicalStatuses(slug, root, today)) {
      if (st.kind === 'none') continue;
      decided.set(`${slug}/${entryId}`, { kind: st.kind, asOf: st.period.confirmedAt });
      if (st.kind === 'current') continue;
      const holder = formatValue(st.period.value);
      const src = st.period.sources[0];
      out.push({
        slug,
        entryId,
        name: String(byId.get(entryId)?.name ?? entryId),
        office: st.claim.office,
        rule: st.kind === 'former' ? 'statement' : 'statement-conflict',
        event: { id: src?.eventId ?? '?', date: st.period.validFrom, title: `${holder} holds ${st.claim.property} of ${idx.subjectLabel(st.country)} since ${st.period.validFrom}` },
        statement: {
          subject: st.country,
          property: st.claim.property,
          holder,
          validFrom: st.period.validFrom,
          sources: st.period.sources.map((s) => s.url),
          ...(st.kind === 'conflict' ? { reason: st.reason } : {}),
        },
      });
    }
  }
  for (const f of flags) {
    const d = decided.get(`${f.slug}/${f.entryId}`);
    // Already flagged from the statement, or the statement (checked, sourced) says the person holds the office.
    if (d && (d.kind !== 'current' || f.event.date <= d.asOf)) continue;
    out.push(f);
  }
  return out;
}

// ── Corpus ──

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function checkAll(opts: { root?: string; now: Date; maxLag?: number; politicalDays?: number }): HeroReport {
  const root = opts.root ?? ROOT;
  const today = iso(opts.now);
  const polFrom = iso(new Date(opts.now.getTime() - (opts.politicalDays ?? POLITICAL_DAYS) * DAY));
  const recentFrom = iso(new Date(opts.now.getTime() - RECENT_EVENT_DAYS * DAY));
  const report: HeroReport = {
    version: 1,
    generatedAt: opts.now.toISOString(),
    maxLagDays: opts.maxLag ?? MAX_LAG_DAYS,
    politicalDays: opts.politicalDays ?? POLITICAL_DAYS,
    trackersChecked: 0,
    staleCount: 0,
    stale: [],
    undated: [],
    trackers: [],
    political: [],
  };
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    const dir = join(root, 'trackers', slug);
    const cfg = readJson<{ status?: string; temporal?: string } | null>(join(dir, 'tracker.json'), null);
    if (!cfg || cfg.status !== 'active') continue;
    const evDir = join(dir, 'data', 'events');
    const parts = existsSync(evDir)
      ? readdirSync(evDir).map((f) => f.match(/^(\d{4}-\d{2}-\d{2})\.json$/)?.[1]).filter((d): d is string => !!d && d <= today).sort()
      : [];
    const newest = parts[parts.length - 1] ?? null;
    // A historical tracker whose newest event is old (a closed war, a past
    // era) has no present for its hero to fall behind.
    if (cfg.temporal === 'historical' && (!newest || newest < recentFrom)) continue;
    report.trackersChecked++;
    const meta = readJson<MetaLike>(join(dir, 'data', 'meta.json'), {});
    const st = heroStatus(slug, meta, newest, today, report.maxLagDays);
    // A headline count that a KPI verified later contradicts ("12,484 confirmed
    // cases" under a 13,210 KPI): the hero is behind its own KPIs.
    const kpis = readJson<KpiLike[]>(join(dir, 'data', 'kpis.json'), []);
    for (const h of Array.isArray(kpis) ? heroContradictions(slug, kpis, meta, opts.now.getUTCFullYear()) : []) {
      if (h.newer !== 'kpi') continue;
      st.reasons.push(`headline says ${h.eventFigures.join(', ')}; KPI "${h.label}" (${h.kpiLastUpdated}) says ${h.kpiFigures.join(', ')}`);
      st.stale = true;
    }
    report.trackers.push(st);
    if (st.stale) report.stale.push(slug);
    if (st.undated) report.undated.push(slug);

    const political = readJson<PolEntry[]>(join(dir, 'data', 'political.json'), []);
    if (Array.isArray(political) && political.length) {
      const events: Array<{ date: string; id: string; title: string }> = [];
      for (const d of [...parts].reverse()) {
        if (d < polFrom) break;
        const arr = readJson<Array<{ id?: unknown; title?: unknown }>>(join(evDir, `${d}.json`), []);
        if (Array.isArray(arr)) for (const ev of [...arr].reverse()) if (typeof ev?.title === 'string') events.push({ date: d, id: String(ev.id ?? '?'), title: ev.title });
      }
      report.political.push(...politicalFlags(slug, political, events));
    }
  }
  report.political = withStatementFlags(root, report.political, today);
  // Most behind first: the order the nightly should spend its hero steps in.
  const lag = (t: HeroStatus) => Math.max(t.heroLagDays ?? 0, t.subtitleLagDays ?? 0);
  const bySlug = new Map(report.trackers.map((t) => [t.slug, t]));
  report.stale.sort((a, b) => lag(bySlug.get(b)!) - lag(bySlug.get(a)!) || a.localeCompare(b));
  report.staleCount = report.stale.length;
  return report;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderSummary(r: HeroReport): string {
  const lines = [
    '### Hero freshness',
    '',
    `${r.staleCount} of ${r.trackersChecked} trackers (live, and historical ones with an event in the last ${RECENT_EVENT_DAYS} days) have a hero more than ${r.maxLagDays} days behind their newest event; ${r.political.length} political entries contradicted by an event of the last ${r.politicalDays} days.`,
    '',
  ];
  const stale = r.trackers.filter((t) => t.stale).sort((a, b) => Math.max(b.heroLagDays ?? 0, b.subtitleLagDays ?? 0) - Math.max(a.heroLagDays ?? 0, a.subtitleLagDays ?? 0));
  if (stale.length) {
    lines.push('| tracker | newest event | hero written | subtitle date | lag (days) |', '|---|---|---|---|---|');
    for (const t of stale) lines.push(`| ${t.slug} | ${t.newestEvent} | ${t.heroGeneratedAt ?? '—'} | ${t.subtitleDate ?? '—'} | ${Math.max(t.heroLagDays ?? 0, t.subtitleLagDays ?? 0)} |`);
    lines.push('');
  }
  if (r.political.length) {
    lines.push('| tracker | entry | office | rule | event |', '|---|---|---|---|---|');
    for (const p of r.political) lines.push(`| ${p.slug} | ${cell(p.name)} | ${p.office} | ${p.rule} | ${p.event.date} ${cell(p.event.title.slice(0, 90))}${p.statement?.reason ? ` — ${cell(p.statement.reason)}` : ''} |`);
  }
  return lines.join('\n') + '\n';
}

function main(argv: string[]): number {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const now = arg('--now') ? new Date(arg('--now')!) : new Date();
  const maxLag = arg('--max-lag') ? Number(arg('--max-lag')) : MAX_LAG_DAYS;
  const politicalDays = arg('--political-days') ? Number(arg('--political-days')) : POLITICAL_DAYS;
  if (Number.isNaN(now.getTime()) || !Number.isInteger(maxLag) || maxLag < 0 || !Number.isInteger(politicalDays) || politicalDays < 1) {
    console.error('[hero-freshness] ERROR: bad --now, --max-lag or --political-days');
    return 2;
  }
  const r = checkAll({ now, maxLag, politicalDays });
  // resolve, not join: an absolute --out ($RUNNER_TEMP/…) stays absolute.
  const out = resolve(ROOT, arg('--out') ?? OUT_PATH);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(r, null, 2) + '\n');
  const list = arg('--list');
  if (list) {
    mkdirSync(dirname(list), { recursive: true });
    writeFileSync(list, r.stale.map((s) => `${s}\n`).join(''));
  }
  console.log(
    `[hero-freshness] ${r.staleCount} of ${r.trackersChecked} trackers stale (> ${maxLag} d behind their newest event), ` +
      `${r.undated.length} undated, ${r.political.length} political entries contradicted → ${arg('--out') ?? OUT_PATH}`,
  );
  if (argv.includes('--print')) {
    for (const t of r.trackers.filter((x) => x.stale)) console.log(`  ${t.slug}: ${t.reasons.join('; ')}`);
    for (const p of r.political) console.log(`  political ${p.slug}/${p.entryId} (${p.name}, ${p.office}): ${p.rule} — ${p.event.date} ${p.event.title}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderSummary(r));
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `hero_stale=${r.stale.join(',')}\nhero_stale_count=${r.staleCount}\npolitical_flags=${r.political.length}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
