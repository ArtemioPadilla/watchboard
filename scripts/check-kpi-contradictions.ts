#!/usr/bin/env tsx
/**
 * check-kpi-contradictions.ts — KPIs that the tracker's own events contradict
 * (2026-12-19 data audit, step 6 item 2). Deterministic, offline, no model.
 *
 * Old is not the problem the reader sees; wrong is. The audit found KPIs a
 * newer event of the same tracker disproves: Fed Funds 3.75–4.00 % against
 * the Dec 9 event's 4.00–4.25 % (global-recession-risk), Banxico 6.50 %
 * against the Nov 5 cut to 6.25 % (sheinbaum-presidency), Brent ~$102 (Sep)
 * against ~$83–88 in December (iran-conflict).
 *
 * For each KPI of an active live tracker (day counters aside) it reads the
 * tracker's events of the last `--days` days that are newer than the KPI's
 * `lastUpdated`, sentence by sentence. A sentence speaks of the KPI when it
 * names the KPI's subject: two of the label's significant words, or one
 * distinctive word (not a generic one like "rate" or "total") of a label of
 * at most three such words. It must also carry a figure of the KPI's kind:
 * a percentage, a money amount, or a count followed by the noun the label
 * counts (deaths, cases, killed...). The newest such sentence decides: when
 * none of its figures matches one of the KPI's (ranges compare as ranges,
 * 0.5 % tolerance), the KPI is contradicted and the sentence is the
 * evidence; when one matches, the KPI agrees with the latest word on it.
 *
 * Hero (round-2 audit: ebola-outbreak's hero said 12,484 confirmed cases,
 * its KPI 13,210): the same rule reads the heroHeadline (counts only, see
 * checkHero) as one more source, whatever its date, and records each disagreement under
 * `hero` with the side that is newer — `meta.provenance.generatedAt`
 * against the KPI's `lastUpdated`. A newer hero makes the KPI contradicted
 * (the rotation reads it like an event's); a newer KPI means the hero is
 * behind (the hero step's business).
 *
 * Output: `public/_metrics/kpi-contradictions.json` (read by the KPI
 * rotation, `loadContradictions()`), a table in the step summary, and
 * `GITHUB_OUTPUT` `kpi_contradictions` (count) and `kpi_contradiction_trackers`
 * (comma-separated slugs). Never fails the job: it is a monitor.
 *
 * Usage:
 *   npx tsx scripts/check-kpi-contradictions.ts [--days 45] [--now ISO] [--out path] [--tracker slug] [--print]
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatValue, kpiAgrees } from '../src/lib/ontology/statements';
import { loadStatementIndex } from '../src/lib/ontology/statements-node';
import { loadHappenings } from './ontology/sample-happenings';
import { twinTolls, type TwinToll } from './ontology/lib/twin-tolls';
import { rowProblem, type DeathRow, type RowProblem } from './lib/death-rows';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_PATH = 'public/_metrics/kpi-contradictions.json';
/**
 * Events this many days back are read. The audit's Banxico case (a Nov 5 cut
 * still contradicted by the KPI on Dec 19) is 44 days old: a 14-day window
 * misses exactly the contradictions that have stood longest.
 */
export const DEFAULT_DAYS = 45;
const DAY = 86_400_000;
const TOLERANCE = 0.005;

export type FigureKind = 'percent' | 'money' | 'count';

export interface Figure {
  kind: FigureKind;
  lo: number;
  hi: number;
  /** Count only: the noun after the number ("deaths"). */
  noun?: string;
  raw: string;
  /** Offset in the text it was read from. */
  at?: number;
  /** Percent only: a share of GDP ("2.15% of GDP"), which no other percentage is comparable with. */
  ofGdp?: boolean;
}

export interface Contradiction {
  tracker: string;
  kpiId: string;
  label: string;
  value: string;
  kpiLastUpdated: string | null;
  kind: FigureKind;
  kpiFigures: string[];
  eventFigures: string[];
  event: { id: string; date: string; title: string };
  sentence: string;
}

/** A KPI and the tracker's own hero stating different figures. */
export interface HeroContradiction extends Contradiction {
  /** Which of the two was written later (null: one of them is undated). */
  newer: 'hero' | 'kpi' | null;
  heroGeneratedAt: string | null;
}

export interface ContradictionReport {
  version: 1;
  generatedAt: string;
  windowDays: number;
  trackersChecked: number;
  kpisChecked: number;
  count: number;
  contradictions: Contradiction[];
  /** KPIs the hero (headline + subtitle) states a different figure for. */
  heroCount?: number;
  hero?: HeroContradiction[];
  /**
   * KPIs mapped to a dated statement (ontology/statements/kpi-map.json) whose
   * value disagrees with the statement's current value. `newer: 'statement'`
   * is fixed by `statements-write.ts apply-kpis` (nightly finalize); `'kpi'`
   * (a KPI re-verified after the statement that says otherwise) needs a person.
   */
  statementCount?: number;
  statements?: StatementKpiFlag[];
  /**
   * Casualty rows whose deaths their own tracker denies (scripts/lib/death-rows.ts):
   * killed and injured together shown as killed, or another order of magnitude
   * than the KPI about the same people. New ones never get here:
   * scripts/settle-casualty-rows.ts sets them aside before the commit.
   */
  casualtyCount?: number;
  casualties?: RowProblem[];
  /** Grouped events of two trackers whose titles count the same dead or injured differently (scripts/ontology/lib/twin-tolls.ts). */
  twinCount?: number;
  twins?: TwinToll[];
}

export interface StatementKpiFlag {
  tracker: string;
  kpiId: string;
  label: string;
  value: string;
  kpiLastUpdated: string | null;
  statement: { subject: string; property: string; value: string; validFrom: string; asOf: string; sources: string[] };
  newer: 'statement' | 'kpi';
}

/** Mapped KPIs that disagree with their statement's current value. */
export function statementKpiFlags(root: string): StatementKpiFlag[] {
  const out: StatementKpiFlag[] = [];
  const idx = loadStatementIndex(root, { fresh: true });
  for (const m of idx.kpiMap) {
    const period = idx.current(m.subject, m.property);
    if (!period || period.value.type !== 'quantity') continue;
    let kpis: KpiLike[];
    try {
      kpis = JSON.parse(readFileSync(join(root, 'trackers', m.tracker, 'data', 'kpis.json'), 'utf8')) as KpiLike[];
    } catch {
      continue;
    }
    const k = Array.isArray(kpis) ? kpis.find((x) => x?.id === m.kpiId) : undefined;
    if (!k) continue;
    const value = String(k.value ?? '');
    if (kpiAgrees(value, period.value)) continue;
    const kpiDate = typeof k.lastUpdated === 'string' ? k.lastUpdated.slice(0, 10) : null;
    out.push({
      tracker: m.tracker,
      kpiId: m.kpiId,
      label: String(k.label ?? ''),
      value,
      kpiLastUpdated: kpiDate,
      statement: { subject: m.subject, property: m.property, value: formatValue(period.value), validFrom: period.validFrom, asOf: period.confirmedAt, sources: period.sources.map((s) => s.url) },
      newer: kpiDate && kpiDate >= period.confirmedAt ? 'kpi' : 'statement',
    });
  }
  return out;
}

const STOP = new Set(
  ('the a an of and or in on at to for by from with vs per since as current latest new est estimated approx approximately its their this that is are was were be been us uk eu un ' +
    'jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december pre post non').split(' '),
);
/** Words that name what a KPI measures, not what it is about: they never identify the subject alone. */
const GENERIC = new Set(
  ('rate rates index level price prices value status count number share growth change cases case deaths death killed dead injured wounded people persons total ' +
    'cumulative annual monthly daily weekly year month day days policy official confirmed reported national global country countries region regions percent ' +
    'war attack attacks outbreak crisis conflict since gdp forecast forecasts projection projections estimate estimates outlook').split(' '),
);
const COUNT_NOUNS = ['deaths', 'death', 'dead', 'killed', 'cases', 'case', 'injured', 'wounded', 'displaced', 'refugees', 'arrested', 'detained', 'casualties', 'hostages', 'migrants', 'evacuated', 'missing'];
const NOUN_FAMILY: Record<string, string> = {
  death: 'deaths', deaths: 'deaths', dead: 'deaths', killed: 'deaths', casualties: 'deaths',
  case: 'cases', cases: 'cases',
  injured: 'injured', wounded: 'injured',
  displaced: 'displaced', refugees: 'displaced', evacuated: 'displaced',
  arrested: 'arrested', detained: 'arrested',
  hostages: 'hostages', migrants: 'migrants', missing: 'missing',
};

export function words(s: string): string[] {
  return (s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]+/g) ?? []);
}

/** British spellings folded to the American ones the labels mostly use. */
const SPELLING: Record<string, string> = { defence: 'defense', programme: 'program', labour: 'labor', centre: 'center' };

export function subjectWords(label: string): { all: string[]; distinctive: string[] } {
  const all = [...new Set(words(label).map((w) => SPELLING[w] ?? w).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d/.test(w)))];
  return { all, distinctive: all.filter((w) => !GENERIC.has(w)) };
}

/** Character offsets in `sentence` where a subject word occurs (whole word, plural and spelling folded). */
export function subjectHits(sentence: string, subject: { all: string[]; distinctive: string[] }): { word: string; at: number }[] {
  const out: { word: string; at: number }[] = [];
  const folded = sentence.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const m of folded.matchAll(/[a-z]+/g)) {
    let w = SPELLING[m[0]] ?? m[0];
    if (!subject.distinctive.includes(w) && w.endsWith('s') && subject.distinctive.includes(w.slice(0, -1))) w = w.slice(0, -1);
    if (!subject.distinctive.includes(w) && subject.distinctive.includes(`${w}s`)) w = `${w}s`;
    if (subject.distinctive.includes(w)) out.push({ word: w, at: m.index! });
  }
  return out;
}

/**
 * Does the sentence name the KPI's subject? Its distinctive words (the
 * label minus generic ones like "rate", "total", "killed", "forecast") must
 * all occur when there are up to three, and at least three when there are
 * more: "Fed Funds Rate" needs "Fed" and "funds", "Germany Defense
 * Spending" all three (Albania's spending is not Germany's), "Banxico
 * Policy Rate" "Banxico".
 */
export function mentionsSubject(sentence: string, subject: { all: string[]; distinctive: string[] }): boolean {
  if (!subject.distinctive.length) return false;
  const hit = new Set(subjectHits(sentence, subject).map((h) => h.word));
  return hit.size >= Math.min(3, subject.distinctive.length);
}

const NOT_NAMES = new Set(['GDP', 'CPI', 'PCE', 'IPO', 'USD', 'MXN', 'EUR', 'BBL', 'KPI', 'YOY', 'NET', 'TOTAL', 'WHO']);

/**
 * Names a sentence must repeat: acronyms of three or more letters in any
 * label ("European NATO Allies…" is about NATO, not Albania), and, in a
 * sentence-case label, every capitalised word ("Moscow-area gasoline
 * station availability" is about Moscow, not the national network).
 */
export function labelNames(label: string): string[] {
  const out = new Set<string>();
  for (const m of label.matchAll(/\b[A-Z]{3,}\b/g)) if (!NOT_NAMES.has(m[0])) out.add(m[0].toLowerCase());
  const ws = label.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  const lower = ws.filter((w) => /^[a-z]/.test(w) && w.length > 3).length;
  if (lower >= 2) for (const w of ws) if (/^[A-Z][a-z]/.test(w)) out.add(w.toLowerCase().split('-')[0]);
  return [...out];
}

export function hasNames(sentence: string, names: string[]): boolean {
  const ws = new Set(words(sentence));
  return names.every((n) => ws.has(n));
}

/**
 * Period tokens of a label that a sentence must repeat to be about the same
 * figure: a year other than the current one ("2022 Touring Gross"), a
 * quarter ("Q4 2025"), a fiscal year, or a month and day ("Oct 7 Attack").
 */
export function periodTokens(label: string, currentYear: number): string[] {
  const out: string[] = [];
  for (const m of label.matchAll(/\b(19|20)\d{2}\b/g)) if (Number(m[0]) !== currentYear) out.push(m[0]);
  for (const m of label.matchAll(/\b(Q[1-4]|H[12]|FY\s?\d{2,4})\b/gi)) out.push(m[0].toLowerCase().replace(/\s/g, ''));
  for (const m of label.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/gi)) out.push(`${m[1].toLowerCase()} ${m[2]}`);
  // A month range ("Jan–Oct 2026") scopes the figure to that span.
  const MON = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
  for (const m of label.matchAll(new RegExp(`\\b${MON}\\s*[–—-]\\s*${MON}`, 'gi'))) out.push(`${m[1].toLowerCase()}-${m[2].toLowerCase()}`);
  return [...new Set(out)];
}

export function hasPeriods(sentence: string, periods: string[]): boolean {
  const flat = sentence.toLowerCase().replace(/\s+/g, ' ');
  return periods.every((p) => (/^[a-z]{3}-[a-z]{3}$/.test(p)
    ? new RegExp(`\\b${p.slice(0, 3)}[a-z]*\\.?\\s*(?:[–—-]|to|through)\\s*${p.slice(4)}`).test(flat)
    : /^[a-z]{3} \d+$/.test(p) ? new RegExp(`\\b${p.slice(0, 3)}[a-z]*\\.? ${p.slice(4)}\\b`).test(flat) : flat.replace(/\s/g, '').includes(p)));
}

const num = (s: string): number => Number(s.replace(/,/g, ''));

/** Words right before a figure that make it a change, not a level: "fell 20%", "up by 3%", "+0.25%". */
const DELTA_BEFORE = /(?:\b(?:by|up|down|fell|falls?|fallen|rose|rises?|risen|jump(?:ed|s)?|surg(?:ed|es)|drop(?:ped|s)?|climb(?:ed|s)?|slid|slip(?:ped|s)?|plung(?:ed|es)|soar(?:ed|s)?|gain(?:ed|s)?|los[ te]s?|lost|cut|increase[ds]?|decrease[ds]?|another|extra|additional)\s+(?:about|around|nearly|almost|roughly|some|over|more than|less than|as much as|~)?\s*|[+±]\s?)$/i;
/** Words right after a figure that make it a change or a comparison: "20% higher", "$2.03 lower", "76% more than". */
const DELTA_AFTER = /^\s*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+)?(?:higher|lower|more|less|above|below|up|down|increase|decrease|rise|drop|fall|gain|jump|surge|plunge|cut|hike|year[- ]on[- ]year|y\/y|yoy|from|over|of (?:its|their|the) (?:peak|pre-war))\b/i;
/** A percentage that is odds or a share of something else: "95% odds", "79% chance", "79.3% were". */
const ODDS_AFTER = /^\s*(?:odds|chance|probability|likelihood|of (?:those|them|respondents|voters|people|the vote|patients|trial)|were|was)\b/i;

/** Words before a figure that make it a forecast or a target, not a reading: "inflation forecast to 3.7%". */
const FORECAST_BEFORE = /\b(?:forecasts?|projections?|projected|expects?|expected|outlook|estimates?|guidance|predicts?|predicted|could|would|might|may)\b[^.;]{0,40}$/i;

/** Figures of a text, with their offset: percentages, money amounts, counts followed by a counted noun. */
export function figures(text: string, opts: { keepDeltas?: boolean; keepForecasts?: boolean } = {}): Figure[] {
  const out: Figure[] = [];
  const t = text.replace(/\u2212/g, '-');
  const N = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
  const SEP = String.raw`\s*(?:[-–—]|to)\s*`;
  const isDelta = (start: number, end: number) =>
    (!opts.keepDeltas && (DELTA_BEFORE.test(t.slice(Math.max(0, start - 40), start)) || DELTA_AFTER.test(t.slice(end, end + 40)))) ||
    (!opts.keepForecasts && FORECAST_BEFORE.test(t.slice(Math.max(0, start - 60), start)));
  // Percent, single or range: "3.75–4.00%", "4.1 percent", "6.25%".
  const pct = new RegExp(`(?<![\\d.])(${N})(?:${SEP}(${N}))?\\s*(?:%|percent\\b|per cent\\b)`, 'gi');
  let lastDeltaEnd = -1;
  for (const m of t.matchAll(pct)) {
    const end = m.index! + m[0].length;
    // "fell as much as 2.1% and 6.6%": the second figure is the same change.
    const joined = lastDeltaEnd >= 0 && /^\s*(?:,|and)\s*$/i.test(t.slice(lastDeltaEnd, m.index!));
    if (isDelta(m.index!, end) || joined || ODDS_AFTER.test(t.slice(end, end + 40))) {
      if (isDelta(m.index!, end) || joined) lastDeltaEnd = end;
      continue;
    }
    const lo = num(m[1]);
    const hi = m[2] ? num(m[2]) : lo;
    const ofGdp = /^\s*(?:of|of the)\s+(?:\w+\s+)?(?:gdp|economic output)\b/i.test(t.slice(end, end + 30));
    out.push({ kind: 'percent', lo: Math.min(lo, hi), hi: Math.max(lo, hi), raw: m[0].trim(), at: m.index!, ...(ofGdp ? { ofGdp } : {}) });
  }
  // Money: "$102.41", "$83–88", "US$ 1.2 billion", "$1.1B".
  const money = new RegExp(`(?:US)?\\$\\s?(${N})(?:${SEP}\\$?\\s?(${N}))?\\s*(billion|million|trillion|bn|tn|[bmkt])?\\b`, 'gi');
  const SCALE: Record<string, number> = { billion: 1e9, bn: 1e9, b: 1e9, million: 1e6, m: 1e6, k: 1e3, trillion: 1e12, tn: 1e12, t: 1e12 };
  for (const m of t.matchAll(money)) {
    const end = m.index! + m[0].length;
    if (isDelta(m.index!, end)) continue;
    const scale = SCALE[(m[3] ?? '').toLowerCase()] ?? 1;
    const lo = num(m[1]) * scale;
    const hi = (m[2] ? num(m[2]) : num(m[1])) * scale;
    out.push({ kind: 'money', lo: Math.min(lo, hi), hi: Math.max(lo, hi), raw: m[0].trim(), at: m.index! });
  }
  // Counts: "6,598 deaths", "13,210 confirmed cases", "12 killed". At least 10.
  const count = new RegExp(`(?<![\\d.$])(${N})\\+?\\s+(?:(?:confirmed|suspected|reported|probable|new|total|people|civilians|more)\\s+){0,2}(${COUNT_NOUNS.join('|')})\\b`, 'gi');
  for (const m of t.matchAll(count)) {
    const v = num(m[1]);
    if (!Number.isFinite(v) || v < 10 || /^(19|20)\d{2}$/.test(m[1])) continue;
    if (isDelta(m.index!, m.index! + m[0].length)) continue;
    out.push({ kind: 'count', lo: v, hi: v, noun: NOUN_FAMILY[m[2].toLowerCase()] ?? m[2].toLowerCase(), raw: m[0].trim(), at: m.index! });
  }
  return out.sort((x, y) => x.at! - y.at!);
}

const close = (a: number, b: number) => a === b || Math.abs(a - b) <= TOLERANCE * Math.max(Math.abs(a), Math.abs(b));

export function sameFigure(a: Figure, b: Figure): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'count' && a.noun !== b.noun) return false;
  return close(a.lo, b.lo) && close(a.hi, b.hi);
}

/** Can the two figures measure the same thing? Same kind, same counted noun, both or neither a share of GDP. */
export function comparable(a: Figure, b: Figure, label = ''): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'count') return a.noun === b.noun;
  if (a.kind === 'percent') return Boolean(a.ofGdp) === Boolean(b.ofGdp || /\bgdp\b/i.test(label));
  return true;
}

/**
 * The KPI's own figures and the kind the rule compares: the kind of the
 * first number the value carries. A value that opens with a number of no
 * known kind ("35+ outbreaks / ~37,000 cases", "47 jurisdictions") is not
 * compared: its headline figure is not one this check can read.
 */
export function kpiFigures(label: string, value: string): { kind: FigureKind; figures: Figure[] } | null {
  const v = value.replace(/\u2212/g, '-');
  const first = v.match(/\d/);
  if (!first) return null;
  const fs = figures(v, { keepDeltas: true, keepForecasts: true });
  const labelNoun = words(label).map((w) => NOUN_FAMILY[w]).find(Boolean);
  const lead = fs[0];
  // The first figure must start at (or right before, for "$", "~") the first digit.
  if (lead && lead.at! <= first.index! && first.index! - lead.at! <= 4) {
    let same = fs.filter((f) => f.kind === lead.kind);
    if (lead.kind === 'count' && labelNoun) same = same.filter((f) => f.noun === labelNoun);
    return same.length ? { kind: lead.kind, figures: same } : null;
  }
  // A bare count ("13,210 DRC + 20 Uganda") takes its noun from the label ("Confirmed Cases").
  const m = v.match(/^[^\d]{0,3}(\d{1,3}(?:,\d{3})+|\d{2,})(?![\d.,]*\s*%)(?![\d,]|\s*[a-z])/);
  if (labelNoun && m && first.index! <= 3 && !/\b(?:with|per|affected|reporting)\b/i.test(label)) return { kind: 'count', figures: [{ kind: 'count', lo: num(m[1]), hi: num(m[1]), noun: labelNoun, raw: m[1], at: 0 }] };
  return null;
}

/** A sentence that reports a running total, not one incident's toll. */
const CUMULATIVE = /\b(?:toll|totals?|cumulative(?:ly)?|overall|so far|to date|tally|count(?:ed|s)?|reach(?:es|ed)?|pass(?:es|ed)|surpass(?:es|ed)|tops|topped|exceed(?:s|ed)|in all|since (?:the )?(?:start|beginning|outbreak|war))\b/i;
/** A toll over a stated span or a single incident is not the running total: "between Dec 2 and 10", "in the attack". */
const INCIDENT = /\bbetween\s+\w+\s+\d{1,2}\s+and\b|\bin (?:a|one|the|this) (?:single |latest |new )?(?:attack|strike|ambush|incident|raid|bombing|explosion|crash|clash(?:es)?|operation)\b/i;

/** A figure further than this from every subject word is about something else in the sentence. */
export const PROXIMITY_CHARS = 70;

export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?;])\s+(?=[A-Z"“(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface EventLike {
  id?: unknown;
  title?: unknown;
  detail?: unknown;
}

export interface KpiLike {
  id?: unknown;
  label?: unknown;
  value?: unknown;
  lastUpdated?: unknown;
  dayCounter?: unknown;
}

/**
 * The newest event sentence about this KPI, and whether it contradicts it.
 * `events` newest first, each with its partition date.
 */
export function checkKpi(
  tracker: string,
  kpi: KpiLike,
  events: Array<{ date: string; ev: EventLike }>,
  opts: { uniqueCount?: boolean; anyDate?: boolean; year?: number } = {},
): Contradiction | null {
  if (kpi.dayCounter || typeof kpi.id !== 'string') return null;
  const label = String(kpi.label ?? '');
  const value = String(kpi.value ?? '');
  const kf = kpiFigures(label, value);
  if (!kf) return null;
  const subject = subjectWords(label);
  const periods = periodTokens(label, opts.year ?? (Number((events[0]?.date ?? '').slice(0, 4)) || new Date().getUTCFullYear()));
  const names = labelNames(label);
  // The tracker's only running count of this noun needs no subject words: "passes 7,800 confirmed cases" is about it.
  const subjectFree = kf.kind === 'count' && opts.uniqueCount === true && periods.length === 0;
  const since = typeof kpi.lastUpdated === 'string' ? kpi.lastUpdated.slice(0, 10) : '';
  for (const { date, ev } of events) {
    // Only an event dated after the KPI was last verified can show it is out of date.
    if (since && date <= since && !opts.anyDate) break;
    const title = String(ev.title ?? '');
    for (const s of [title, ...sentences(String(ev.detail ?? ''))]) {
      const named = mentionsSubject(s, subject) && hasNames(s, names);
      if ((!named && !subjectFree) || !hasPeriods(s, periods)) continue;
      if (kf.kind === 'count' && (!CUMULATIVE.test(s) || INCIDENT.test(s))) continue;
      const hits = named ? subjectHits(s, subject) : [];
      const forecastKpi = /\b(?:forecasts?|projections?|outlook|targets?|estimates?|expected)\b/i.test(label);
      const own = figures(s, { keepForecasts: forecastKpi }).filter(
        (f) =>
          kf.figures.some((k) => comparable(f, k, label)) &&
          (!named || hits.some((h) => Math.abs(h.at - f.at!) <= PROXIMITY_CHARS)),
      );
      if (!own.length) continue;
      if (own.some((f) => kf.figures.some((k) => sameFigure(f, k)))) return null; // the latest word agrees
      return {
        tracker,
        kpiId: kpi.id,
        label,
        value,
        kpiLastUpdated: since || null,
        kind: kf.kind,
        kpiFigures: kf.figures.map((f) => f.raw),
        eventFigures: own.map((f) => f.raw),
        event: { id: String(ev.id ?? '?'), date, title },
        sentence: s.length > 300 ? `${s.slice(0, s.lastIndexOf(' ', 297))} …` : s,
      };
    }
  }
  return null;
}

export interface HeroLike {
  heroHeadline?: unknown;
  heroSubtitle?: unknown;
  provenance?: { generatedAt?: unknown } | null;
}

/**
 * Does the hero state a different figure than the KPI? The hero is read as
 * one event (headline as title, subtitle as detail) with the checkKpi rules,
 * dates aside: both are on the page now, so one of them is wrong.
 */
export function checkHero(tracker: string, kpi: KpiLike, meta: HeroLike, opts: { uniqueCount?: boolean; year: number }): HeroContradiction | null {
  // The headline only, and counts only: a subtitle is a paragraph of
  // side figures ("1,344 killed since the ceasefire" next to the cumulative
  // toll), and a percentage or an amount in a headline is as often a change
  // as a level. Tried on 2026-12-19: with the subtitle and every kind, 8
  // flags and none real; this way ebola-outbreak's 12,484 vs 13,210.
  const title = typeof meta.heroHeadline === 'string' ? meta.heroHeadline : '';
  if (!title) return null;
  const kf = kpiFigures(String(kpi.label ?? ''), String(kpi.value ?? ''));
  if (kf?.kind !== 'count') return null;
  const gen = typeof meta.provenance?.generatedAt === 'string' ? meta.provenance.generatedAt : null;
  const c = checkKpi(tracker, kpi, [{ date: gen ? gen.slice(0, 10) : '', ev: { id: 'meta.hero', title } }], { ...opts, anyDate: true });
  if (!c) return null;
  const kpiAt = typeof kpi.lastUpdated === 'string' ? kpi.lastUpdated : null;
  const newer = gen && kpiAt && !Number.isNaN(Date.parse(gen)) && !Number.isNaN(Date.parse(kpiAt))
    ? (Date.parse(gen) > Date.parse(kpiAt) ? 'hero' : 'kpi')
    : null;
  return { ...c, event: { id: 'meta.hero', date: gen ? gen.slice(0, 10) : '', title }, newer, heroGeneratedAt: gen };
}

interface TrackerFiles {
  slug: string;
  config: { status?: string; temporal?: string };
  meta?: HeroLike;
  kpis: KpiLike[];
  /** Newest first. */
  events: Array<{ date: string; ev: EventLike }>;
  casualties?: DeathRow[];
}

export function loadTracker(root: string, slug: string, fromDate: string, toDate: string): TrackerFiles | null {
  const dir = join(root, 'trackers', slug);
  let config: TrackerFiles['config'];
  try {
    config = JSON.parse(readFileSync(join(dir, 'tracker.json'), 'utf8'));
  } catch {
    return null;
  }
  let kpis: KpiLike[] = [];
  try {
    const k = JSON.parse(readFileSync(join(dir, 'data', 'kpis.json'), 'utf8'));
    if (Array.isArray(k)) kpis = k;
  } catch { /* none */ }
  const events: TrackerFiles['events'] = [];
  const evDir = join(dir, 'data', 'events');
  if (existsSync(evDir)) {
    for (const f of readdirSync(evDir).sort().reverse()) {
      const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
      if (!m || m[1] < fromDate || m[1] > toDate) continue;
      try {
        const arr = JSON.parse(readFileSync(join(evDir, f), 'utf8'));
        if (Array.isArray(arr)) for (const ev of [...arr].reverse()) if (ev && typeof ev === 'object') events.push({ date: m[1], ev });
      } catch { /* invalid partitions are validate-tracker-data's job */ }
    }
  }
  let meta: HeroLike = {};
  try {
    const m = JSON.parse(readFileSync(join(dir, 'data', 'meta.json'), 'utf8'));
    if (m && typeof m === 'object') meta = m;
  } catch { /* no hero */ }
  let casualties: DeathRow[] = [];
  try {
    const c = JSON.parse(readFileSync(join(dir, 'data', 'casualties.json'), 'utf8'));
    if (Array.isArray(c)) casualties = c;
  } catch { /* none */ }
  return { slug, config, kpis, events, meta, casualties };
}

/** Count KPIs per counted noun (no period in the label): a noun counted once is the tracker's running total of it. */
function countNouns(kpis: KpiLike[], year: number): Map<string, number> {
  const nounCount = new Map<string, number>();
  for (const k of kpis) {
    if (!k || typeof k !== 'object' || k.dayCounter) continue;
    const kf = kpiFigures(String(k.label ?? ''), String(k.value ?? ''));
    if (kf?.kind !== 'count' || periodTokens(String(k.label ?? ''), year).length) continue;
    const noun = kf.figures[0].noun!;
    nounCount.set(noun, (nounCount.get(noun) ?? 0) + 1);
  }
  return nounCount;
}

/** Every KPI of a tracker whose hero headline states another figure (checkHero). */
export function heroContradictions(slug: string, kpis: KpiLike[], meta: HeroLike, year: number): HeroContradiction[] {
  const nounCount = countNouns(kpis, year);
  const out: HeroContradiction[] = [];
  for (const k of kpis) {
    if (!k || typeof k !== 'object' || k.dayCounter) continue;
    const kf = kpiFigures(String(k.label ?? ''), String(k.value ?? ''));
    const uniqueCount = kf?.kind === 'count' && nounCount.get(kf.figures[0].noun!) === 1;
    const h = checkHero(slug, k, meta, { uniqueCount, year });
    if (h) out.push(h);
  }
  return out;
}

export function checkAll(opts: { root?: string; now: Date; days?: number; tracker?: string }): ContradictionReport {
  const root = opts.root ?? ROOT;
  const days = opts.days ?? DEFAULT_DAYS;
  const to = opts.now.toISOString().slice(0, 10);
  const from = new Date(opts.now.getTime() - days * DAY).toISOString().slice(0, 10);
  const report: ContradictionReport = { version: 1, generatedAt: opts.now.toISOString(), windowDays: days, trackersChecked: 0, kpisChecked: 0, count: 0, contradictions: [], heroCount: 0, hero: [], casualtyCount: 0, casualties: [] };
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    if (opts.tracker && slug !== opts.tracker) continue;
    const t = loadTracker(root, slug, from, to);
    if (!t || t.config.status !== 'active' || t.config.temporal !== 'live') continue;
    report.trackersChecked++;
    const year = opts.now.getUTCFullYear();
    const nounCount = countNouns(t.kpis, year);
    for (const k of t.kpis) {
      if (!k || typeof k !== 'object' || k.dayCounter) continue;
      report.kpisChecked++;
      const kf = kpiFigures(String(k.label ?? ''), String(k.value ?? ''));
      const uniqueCount = kf?.kind === 'count' && nounCount.get(kf.figures[0].noun!) === 1;
      const c = checkKpi(slug, k, t.events, { uniqueCount });
      if (c) report.contradictions.push(c);
    }
    report.casualties!.push(...(t.casualties ?? []).flatMap((r) => rowProblem(slug, r, t.kpis, year) ?? []));
    if (t.meta) report.hero!.push(...heroContradictions(slug, t.kpis, t.meta, year));
  }
  report.count = report.contradictions.length;
  report.heroCount = report.hero!.length;
  report.casualtyCount = report.casualties!.length;
  report.statements = statementKpiFlags(root).filter((f) => !opts.tracker || f.tracker === opts.tracker);
  report.statementCount = report.statements.length;
  const happenings = join(root, 'ontology', 'happenings');
  report.twins = existsSync(happenings) ? twinTolls(loadHappenings(happenings), from).filter((t) => !opts.tracker || t.a.tracker === opts.tracker || t.b.tracker === opts.tracker) : [];
  report.twinCount = report.twins.length;
  return report;
}

/** For the KPI rotation: slug → ids of contradicted KPIs (empty map when the file is missing). */
export function loadContradictions(path: string = join(ROOT, OUT_PATH)): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  try {
    const r = JSON.parse(readFileSync(path, 'utf8')) as ContradictionReport;
    // A hero written after the KPI that states another figure contradicts it too.
    for (const c of [...(r.contradictions ?? []), ...(r.hero ?? []).filter((h) => h.newer === 'hero')]) {
      const s = out.get(c.tracker) ?? new Set<string>();
      s.add(c.kpiId);
      out.set(c.tracker, s);
    }
  } catch { /* no report yet */ }
  return out;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderSummary(r: ContradictionReport): string {
  const lines = [
    `### KPIs contradicted by their own tracker's events`,
    '',
    `${r.count} of ${r.kpisChecked} KPIs on ${r.trackersChecked} live trackers (events of the last ${r.windowDays} days, newer than the KPI).`,
    '',
  ];
  if (r.count) {
    lines.push('| tracker | KPI | KPI says | event says | event |', '|---|---|---|---|---|');
    for (const c of r.contradictions) {
      lines.push(`| ${c.tracker} | ${cell(c.label)} | ${cell(c.kpiFigures.join(', '))} | ${cell(c.eventFigures.join(', '))} | ${c.event.date} ${cell(c.event.title.slice(0, 80))} |`);
    }
  }
  const hero = r.hero ?? [];
  if (hero.length) {
    lines.push('', `**Hero against KPI:** ${hero.length} KPI(s) whose tracker's hero states another figure.`, '', '| tracker | KPI | KPI says | hero says | newer |', '|---|---|---|---|---|');
    for (const h of hero) {
      lines.push(`| ${h.tracker} | ${cell(h.label)} | ${cell(h.kpiFigures.join(', '))} | ${cell(h.eventFigures.join(', '))} | ${h.newer === 'hero' ? `hero (${h.event.date}): KPI behind` : h.newer === 'kpi' ? `KPI: hero behind (${h.event.date || 'undated'})` : 'unknown'} |`);
    }
  }
  const st = r.statements ?? [];
  if (st.length) {
    lines.push('', `**KPI against dated statement:** ${st.length} mapped KPI(s) disagree with ontology/statements.`, '', '| tracker | KPI | KPI says | statement says | newer |', '|---|---|---|---|---|');
    for (const f of st) lines.push(`| ${f.tracker} | ${cell(f.label)} | ${cell(f.value)} (${f.kpiLastUpdated ?? 'undated'}) | ${cell(f.statement.value)} (as of ${f.statement.asOf}) | ${f.newer === 'statement' ? 'statement: apply-kpis fixes it' : 'KPI: a person must check'} |`);
  }
  const rows = r.casualties ?? [];
  if (rows.length) {
    lines.push('', `**Casualty rows their own tracker denies:** ${rows.length}. A person must check.`, '', '| tracker | row | says | but |', '|---|---|---|---|');
    for (const c of rows) lines.push(`| ${c.tracker} | ${cell(c.category)} | ${cell(c.killed)} | ${cell(c.evidence)} |`);
  }
  const twins = r.twins ?? [];
  if (twins.length) {
    lines.push('', `**One incident, two counts:** ${twins.length} pair(s) of events. Their trackers' next sessions are told to check them.`, '', '| date | event | says | event | says |', '|---|---|---|---|---|');
    for (const t of twins) lines.push(`| ${t.date} | ${t.a.tracker}/${cell(t.a.event)} | ${t.a.counts.join('/')} ${t.measure} | ${t.b.tracker}/${cell(t.b.event)} | ${t.b.counts.join('/')} ${t.measure} |`);
  }
  return lines.join('\n') + '\n';
}

function main(argv: string[]): number {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const now = arg('--now') ? new Date(arg('--now')!) : new Date();
  if (Number.isNaN(now.getTime())) {
    console.error(`[kpi-contradictions] ERROR: bad --now ${arg('--now')}`);
    return 2;
  }
  const days = arg('--days') ? Number(arg('--days')) : DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1) {
    console.error(`[kpi-contradictions] ERROR: --days wants a positive integer`);
    return 2;
  }
  const report = checkAll({ now, days, tracker: arg('--tracker') });
  // resolve, not join: an absolute --out ($RUNNER_TEMP/…) stays absolute.
  const out = resolve(ROOT, arg('--out') ?? OUT_PATH);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  console.log(`[kpi-contradictions] ${report.count} of ${report.kpisChecked} KPIs on ${report.trackersChecked} live trackers contradicted by a newer event (window ${days} d), ${report.heroCount} by their hero, ${report.statementCount ?? 0} by a dated statement; ${report.twinCount ?? 0} incident(s) counted differently by two trackers → ${arg('--out') ?? OUT_PATH}`);
  if (argv.includes('--print')) {
    for (const c of [...report.contradictions, ...(report.hero ?? [])]) {
      console.log(`  ${c.tracker}/${c.kpiId}: KPI ${c.kpiFigures.join(', ')} (${c.kpiLastUpdated ?? 'undated'}) vs ${c.eventFigures.join(', ')} — ${c.event.date} ${c.event.id}\n      "${c.sentence}"`);
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderSummary(report));
  if (process.env.GITHUB_OUTPUT) {
    const slugs = [...new Set(report.contradictions.map((c) => c.tracker))];
    appendFileSync(process.env.GITHUB_OUTPUT, `kpi_contradictions=${report.count}\nkpi_contradiction_trackers=${slugs.join(',')}\nhero_kpi_contradictions=${report.heroCount ?? 0}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
