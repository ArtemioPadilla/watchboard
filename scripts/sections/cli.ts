#!/usr/bin/env npx tsx
/**
 * The daily sections pass (plan 0.4), `.github/workflows/sections-refresh.yml`.
 *
 *   npx tsx scripts/sections/cli.ts pick --out <plan.json> [--slug <tracker>]
 *     which opening texts, which unsourced rows (plan.ts) and which facts of the
 *     timelines without a page (history.ts)
 *   npx tsx scripts/sections/cli.ts heroes-context  --plan <plan.json>
 *   npx tsx scripts/sections/cli.ts sources-context --plan <plan.json> --slug <tracker>
 *   npx tsx scripts/sections/cli.ts history-context --plan <plan.json> --batch <n>
 *     what each session reads, in .sections/ (gitignored), and its prompt
 *   npx tsx scripts/sections/cli.ts apply --plan <plan.json> --dir <results> --files-out <list>
 *     judges what the sessions wrote onto today's main and writes meta.json,
 *     political.json, claims.json, econ.json, timeline.json (sources only), the
 *     Spanish memory and the state
 *
 * The sessions write proposals and never a data file. Only writer of
 * public/_metrics/sections-refresh.json.
 */
import { houseSpanish } from '../lib/house-style.js';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { ClaimSchema, EconItemSchema, MetaSchema, PolItemSchema, TimelineEraSchema, type Claim, type EconItem, type PolItem, type Source, type TimelineEra } from '../../src/lib/schemas.js';
import type { TrackerConfig } from '../../src/lib/tracker-config.js';
import { checkAll, MAX_LAG_DAYS } from '../check-hero-freshness.js';
import { applyEdits, parseLocated, replaceValue, spliceOrStringify, appendProp, type TextEdit } from '../lib/json-splice.js';
import { loadAllTrackers } from '../lib/load-trackers-node.js';
import { topicReaders } from '../lib/topic-readers.js';
import { memoryPath, readMemory, serializeMemory, sha256 } from '../translate/string-table.js';
import { fetchPage, type Fetcher } from '../settle-evidence.js';
import { applySources, type RowResult } from './evidence.js';
import { batches, historyProgress, HISTORY_RETRY_DAYS, judgeHistory, pickHistory, unlinkedFacts, writeSources, type Fact, type HistoryRef, type HistoryResult } from './history.js';
import { judgeHero, type HeroContext, type RawHero } from './judge.js';
import {
  emptyState, pickHeroes, pickSources, reading, rowKey, ROW_RETRY_DAYS, SERIES_MAX, SUBTITLE_LONG,
  type HeroNeed, type SectionsState, type SourcePlan, type TrackerRows,
} from './plan.js';
import { HEROES_CONTEXT, heroesPrompt, HISTORY_CONTEXT, historyPrompt, SOURCES_CONTEXT, sourcesPrompt, WORK_DIR } from './prompt.js';

export const STATE_FILE = 'public/_metrics/sections-refresh.json';
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** What one opening text is written from. */
const EVENTS_OFFERED = 10;
const FIGURES_OFFERED = 8;
const FIGURE_MAX_AGE_DAYS = 30;
const DETAIL_MAX = 700;

export interface Plan { version: 1; day: string; heroes: string[]; sources: SourcePlan[]; /** One list per session. */ history?: HistoryRef[][] }

const readJson = <T>(p: string, fallback: T): T => {
  try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return fallback; }
};
const writeJson = (p: string, v: unknown): void => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`); };
const dataFile = (root: string, slug: string, name: string): string => join(root, 'trackers', slug, 'data', name);
const rows = <T>(root: string, slug: string, name: string): T[] => {
  const v = readJson<unknown>(dataFile(root, slug, name), []);
  return Array.isArray(v) ? (v as T[]) : [];
};

export function readState(root: string): SectionsState {
  const s = readJson<SectionsState | null>(join(root, STATE_FILE), null);
  return s?.version === 1 ? { ...emptyState(), ...s } : emptyState();
}

/** Active trackers: their rows, and how far behind their opening text is. */
export function survey(root: string, configs: readonly TrackerConfig[], now: Date): { trackers: TrackerRows[]; needs: HeroNeed[] } {
  const active = configs.filter((t) => t.status === 'active' && !t.catchAll);
  const bySlug = new Map(active.map((t) => [t.slug, t]));
  const trackers = active.map((t): TrackerRows => ({
    slug: t.slug,
    sections: t.sections,
    frozen: !!t.frozen,
    political: rows<PolItem>(root, t.slug, 'political.json'),
    claims: rows<Claim>(root, t.slug, 'claims.json'),
    econ: rows<EconItem>(root, t.slug, 'econ.json'),
  }));
  const report = new Map(checkAll({ root, now }).trackers.map((s) => [s.slug, s]));
  const needs = active.map((t): HeroNeed => {
    const s = report.get(t.slug);
    const meta = readJson<{ heroSubtitle?: string }>(dataFile(root, t.slug, 'meta.json'), {});
    return {
      slug: t.slug,
      stale: !!s?.stale,
      lagDays: Math.max(s?.heroLagDays ?? 0, s?.subtitleLagDays ?? 0),
      subtitleLength: (meta.heroSubtitle ?? '').length,
      frozen: !!bySlug.get(t.slug)?.frozen,
    };
  });
  return { trackers, needs };
}

/** Every topic with a page, archived ones too: the facts of its timeline without a link, and how many facts there are. */
export function historyOf(root: string, configs: readonly TrackerConfig[]): { topics: Map<string, Fact[]>; total: number; unlinked: number } {
  const topics = new Map<string, Fact[]>();
  let total = 0;
  for (const t of configs.filter((c) => c.status !== 'draft')) {
    const eras = rows<TimelineEra>(root, t.slug, 'timeline.json').filter((e) => Array.isArray(e?.events));
    total += eras.reduce((n, e) => n + e.events.length, 0);
    const facts = unlinkedFacts(t.slug, eras);
    if (facts.length) topics.set(t.slug, facts);
  }
  return { topics, total, unlinked: [...topics.values()].reduce((n, f) => n + f.length, 0) };
}

export function makePlan(root: string, configs: readonly TrackerConfig[], now: Date, only?: string): Plan {
  const { trackers, needs } = survey(root, configs, now);
  const state = readState(root);
  const sessions = topicReaders(root);
  return { version: 1, day: now.toISOString().slice(0, 10), heroes: pickHeroes(needs, state, sessions, now, { only }), sources: pickSources(trackers, state, sessions, now, { only }), history: batches(pickHistory(historyOf(root, configs).topics, state.history ?? {}, sessions, now, { only })) };
}

interface RawEvent { id?: string; title?: string; detail?: string; status?: string }

/** The newest events with a day of their own, newest first; nothing unverified. */
function newestEvents(root: string, slug: string): HeroContext['events'] {
  const dir = dataFile(root, slug, 'events');
  const out: HeroContext['events'] = [];
  for (const f of (existsSync(dir) ? readdirSync(dir) : []).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().reverse()) {
    for (const e of readJson<RawEvent[]>(join(dir, f), [])) {
      if (e?.status === 'unverified' || !e?.id || !e.title) continue;
      out.push({ id: e.id, date: f.slice(0, 10), title: e.title.trim(), detail: (e.detail ?? '').replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX) });
    }
    if (out.length >= EVENTS_OFFERED) break;
  }
  return out.slice(0, EVENTS_OFFERED);
}

export function heroContext(root: string, t: TrackerConfig, stale: boolean, now: Date): HeroContext {
  const today = now.toISOString().slice(0, 10);
  const meta = readJson<{ heroHeadline?: string; heroSubtitle?: string }>(dataFile(root, t.slug, 'meta.json'), {});
  const fresh = (day?: string) => !!day && (now.getTime() - Date.parse(day)) / 86_400_000 <= FIGURE_MAX_AGE_DAYS;
  return {
    slug: t.slug,
    name: t.name,
    about: t.description,
    mode: stale ? 'rewrite' : 'condense',
    closed: !!t.endDate && t.endDate < today,
    now: { headline: meta.heroHeadline ?? '', subtitle: meta.heroSubtitle ?? '' },
    events: newestEvents(root, t.slug),
    figures: rows<{ label: string; value: string; source?: string; lastUpdated?: string; static?: boolean }>(root, t.slug, 'kpis.json')
      .filter((k) => k.static || fresh(k.lastUpdated)).slice(0, FIGURES_OFFERED)
      .map((k) => ({ label: k.label, value: k.value, source: k.source ?? '', checkedOn: (k.lastUpdated ?? '').slice(0, 10) })),
  };
}

export function sourcesContext(root: string, t: TrackerConfig, plan: SourcePlan): unknown {
  const pick = <T extends { id: string }>(name: string, ids: string[]): T[] => {
    const all = new Map(rows<T>(root, t.slug, name).map((r) => [r.id, r]));
    return ids.flatMap((id) => all.get(id) ?? []);
  };
  return {
    topic: t.name,
    about: t.description,
    quotes: pick<PolItem>('political.json', plan.quotes).map((p) => ({ id: p.id, name: p.name, role: p.role, quote: p.quote ?? '' })),
    claims: pick<Claim>('claims.json', plan.claims).map((c) => ({ id: c.id, question: c.question, sideA: c.sideA, sideB: c.sideB })),
    curves: pick<EconItem>('econ.json', plan.curves).map((e) => ({ id: e.id, label: e.label, value: e.value, source: e.source })),
  };
}

/** Change properties of the object a file holds, leaving every other byte as it was. */
export function editObject(text: string, changes: Record<string, unknown>): string {
  const node = parseLocated(text);
  const expected = { ...(JSON.parse(text) as Record<string, unknown>), ...changes };
  const edits: TextEdit[] = [];
  let out = text;
  for (const [k, v] of Object.entries(changes)) {
    const e = replaceValue(node, k, v);
    if (e) edits.push(e);
  }
  out = applyEdits(text, edits);
  for (const [k, v] of Object.entries(changes)) {
    const at = parseLocated(out);
    if (!replaceValue(at, k, v)) out = applyEdits(out, [appendProp(out, at, k, v)]);
  }
  return spliceOrStringify(out, [], expected).text;
}

export interface HeroResult { slug: string; written: boolean; reason?: string; spanish: boolean; spanishReason?: string }
export interface ApplyReport { heroes: HeroResult[]; sources: { slug: string; answered: boolean; rows: RowResult[] }[]; history: HistoryResult[]; files: string[]; missing: string[] }

const TARGETS: { name: 'political' | 'claims' | 'econ'; file: string; schema: z.ZodType }[] = [
  { name: 'political', file: 'political.json', schema: PolItemSchema },
  { name: 'claims', file: 'claims.json', schema: ClaimSchema },
  { name: 'econ', file: 'econ.json', schema: EconItemSchema },
];

export async function apply(root: string, configs: readonly TrackerConfig[], plan: Plan, dir: string, now: Date, read: Fetcher = fetchPage): Promise<ApplyReport> {
  const today = now.toISOString().slice(0, 10);
  const state = readState(root);
  const report: ApplyReport = { heroes: [], sources: [], history: [], files: [], missing: [] };
  const files = new Set<string>();
  const cache = new Map<string, ReturnType<Fetcher>>();
  const once: Fetcher = (url) => { const p = cache.get(url) ?? read(url); cache.set(url, p); return p; };

  // The context is the one the session read, uploaded beside its answer: a
  // sentence is judged by what its writer was shown, not by today's files.
  const rawHeroes = readJson<unknown>(join(dir, 'sections-heroes', 'heroes.json'), null);
  const shown = new Map(readJson<HeroContext[]>(join(dir, 'sections-heroes', 'heroes-context.json'), []).map((c) => [c.slug, c]));
  if (plan.heroes.length && !(Array.isArray(rawHeroes) && shown.size)) report.missing.push('opening texts');
  else if (Array.isArray(rawHeroes)) {
    const memory = readMemory(root, 'es');
    let remembered = 0;
    for (const slug of plan.heroes) {
      const context = shown.get(slug);
      if (!context) continue;
      const current = readJson<{ heroHeadline?: string; heroSubtitle?: string }>(dataFile(root, slug, 'meta.json'), {});
      if (current.heroHeadline !== context.now.headline || current.heroSubtitle !== context.now.subtitle) {
        report.heroes.push({ slug, written: false, reason: 'another run wrote it in the meantime', spanish: false });
        continue;
      }
      const raw = (rawHeroes as RawHero[]).find((h) => h && typeof h === 'object' && h.tracker === slug);
      const { hero, reason, spanish } = judgeHero(context, raw, today, MAX_LAG_DAYS);
      const rel = `trackers/${slug}/data/meta.json`;
      const text = existsSync(join(root, rel)) ? readFileSync(join(root, rel), 'utf8') : '';
      const out = hero && text ? editObject(text, {
        heroHeadline: hero.headline,
        heroSubtitle: hero.subtitle,
        provenance: { method: 'llm', model: 'claude', generatedAt: now.toISOString(), pipeline: 'sections-refresh' },
      }) : '';
      if (!hero || !out || !MetaSchema.safeParse(JSON.parse(out)).success) {
        state.heroes[slug] = now.toISOString();
        report.heroes.push({ slug, written: false, reason: reason ?? 'meta.json would not pass its schema', spanish: false });
        continue;
      }
      writeFileSync(join(root, rel), out);
      files.add(rel);
      delete state.heroes[slug];
      // The Spanish joins the translation memory, and the daily write-back
      // (translate-materialise.yml) builds data-es/meta.json from it.
      if (hero.es) {
        // The headline is an event's title: if the memory already has its
        // Spanish, the page and the event keep saying it the same way.
        for (const [en, es] of [[hero.headline, hero.es.headline], [hero.subtitle, hero.es.subtitle]]) memory.entries[sha256(en)] ??= { t: houseSpanish(es, en), d: today };
        remembered++;
      }
      report.heroes.push({ slug, written: true, spanish: !!hero.es, ...(spanish ? { spanishReason: spanish } : {}) });
    }
    if (remembered) {
      writeFileSync(memoryPath(root, 'es'), serializeMemory(memory));
      files.add('i18n/memory/es.json');
    }
  }

  for (const p of plan.sources) {
    const raw = readJson<unknown>(join(dir, `sections-sources-${p.slug}`, 'sources.json'), null);
    if (!raw || typeof raw !== 'object') { report.sources.push({ slug: p.slug, answered: false, rows: [] }); report.missing.push(p.slug); continue; }
    const data = { political: rows<PolItem>(root, p.slug, 'political.json'), claims: rows<Claim>(root, p.slug, 'claims.json'), econ: rows<EconItem>(root, p.slug, 'econ.json') };
    const before = Object.fromEntries(TARGETS.map((t) => [t.name, JSON.stringify(data[t.name])]));
    const results = await applySources(p, data, raw, once, now.toISOString());
    for (const t of TARGETS) {
      if (JSON.stringify(data[t.name]) === before[t.name]) continue;
      const kind = t.name === 'political' ? 'quotes' : t.name === 'claims' ? 'claims' : 'curves';
      const bad = (data[t.name] as { id: string }[]).find((x) => !t.schema.safeParse(x).success);
      if (bad) {
        for (const r of results) if (r.kind === kind && r.kept) { r.kept = false; r.reason = `${t.file} would not pass its schema (${bad.id})`; }
        continue;
      }
      const rel = `trackers/${p.slug}/data/${t.file}`;
      const text = readFileSync(join(root, rel), 'utf8');
      writeFileSync(join(root, rel), JSON.stringify(data[t.name], null, 2) + (text.endsWith('\n') ? '\n' : ''));
      files.add(rel);
    }
    const old = state.trackers[p.slug]?.failed ?? {};
    const failed = Object.fromEntries(Object.entries(old).filter(([, day]) => (now.getTime() - Date.parse(day)) / 86_400_000 < ROW_RETRY_DAYS));
    for (const r of results) if (r.kept) delete failed[rowKey(r.kind, r.id)]; else failed[rowKey(r.kind, r.id)] = today;
    state.trackers[p.slug] = { lastAttempt: now.toISOString(), ...(Object.keys(failed).length ? { failed } : {}) };
    report.sources.push({ slug: p.slug, answered: true, rows: results });
  }

  await applyHistory(root, configs, plan, dir, now, once, state, report, files);

  const after = survey(root, configs, now);
  const history = historyOf(root, configs);
  state.series = [...state.series.filter((s) => s.date !== today), { ...reading(after.trackers, after.needs, today), historyUnlinked: history.unlinked, historyTotal: history.total }].slice(-SERIES_MAX);
  state.historyProgress = historyProgress(state.series, report.history.filter((h) => h.kept).length);
  state.updatedAt = now.toISOString();
  writeJson(join(root, STATE_FILE), state);
  files.add(STATE_FILE);
  report.files = [...files];
  return report;
}

/** The pages found for the facts of the timelines, added to today's timeline.json. */
async function applyHistory(root: string, configs: readonly TrackerConfig[], plan: Plan, dir: string, now: Date, read: Fetcher, state: SectionsState, report: ApplyReport, files: Set<string>): Promise<void> {
  const facts = new Map([...historyOf(root, configs).topics.values()].flat().map((f) => [`${f.tracker}/${f.id}`, f]));
  for (const [i, refs] of (plan.history ?? []).entries()) {
    const raw = readJson<unknown>(join(dir, `sections-history-${i}`, 'history.json'), null);
    if (!Array.isArray(raw)) { report.missing.push(`history ${i + 1}`); continue; }
    report.history.push(...await judgeHistory(refs, facts, raw, read));
  }
  const byTopic = new Map<string, Map<string, Source[]>>();
  for (const h of report.history) if (h.kept && h.sources) byTopic.set(h.tracker, (byTopic.get(h.tracker) ?? new Map<string, Source[]>()).set(h.id, h.sources));
  for (const [slug, changes] of byTopic) {
    const rel = `trackers/${slug}/data/timeline.json`;
    const out = writeSources(readFileSync(join(root, rel), 'utf8'), changes);
    if (!z.array(TimelineEraSchema).safeParse(JSON.parse(out)).success) {
      for (const h of report.history) if (h.tracker === slug && h.kept) { h.kept = false; h.reason = 'timeline.json would not pass its schema'; }
      continue;
    }
    writeFileSync(join(root, rel), out);
    files.add(rel);
  }
  const failed = state.history ?? {};
  for (const h of report.history) {
    if (h.kept) delete failed[h.tracker]?.[h.id];
    else (failed[h.tracker] ??= {})[h.id] = now.toISOString().slice(0, 10);
  }
  state.history = Object.fromEntries(Object.entries(failed)
    .map(([slug, ids]) => [slug, Object.fromEntries(Object.entries(ids).filter(([, day]) => (now.getTime() - Date.parse(day)) / 86_400_000 < HISTORY_RETRY_DAYS))] as const)
    .filter(([, ids]) => Object.keys(ids).length));
}

/** One table cell: ids and reasons carry text from the web. */
const cell = (s: string): string => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 200);

export function reportMarkdown(r: ApplyReport, state: SectionsState): string {
  const s = state.series[state.series.length - 1];
  const out = ['### Opening texts and sources', ''];
  if (r.heroes.length) {
    out.push('| Opening text | Result | Spanish |', '|---|---|---|');
    for (const h of r.heroes) out.push(`| ${h.slug} | ${h.written ? 'written' : `kept as it was: ${cell(h.reason ?? '')}`} | ${h.written ? (h.spanish ? 'yes' : cell(h.spanishReason ?? 'no')) : '--'} |`);
    out.push('');
  }
  if (r.sources.length) {
    out.push('| Tracker | Row | Result |', '|---|---|---|');
    for (const t of r.sources) {
      if (!t.answered) out.push(`| ${t.slug} | -- | the session wrote nothing |`);
      for (const x of t.rows) out.push(`| ${t.slug} | ${x.kind} ${cell(x.id)} | ${x.kept ? 'sourced' : cell(x.reason ?? '')} |`);
    }
    out.push('');
  }
  if (r.history.length) {
    out.push('| Fact of a timeline | Result |', '|---|---|');
    for (const h of r.history) out.push(`| ${h.tracker}/${cell(h.id)} | ${h.kept ? cell(h.url ?? '') : cell(h.reason ?? '')} |`);
    out.push('');
  }
  const p = state.historyProgress;
  if (p) out.push(`**${p.unlinked}** of ${p.total} facts of the timelines still link no page${p.perDay ? `; at ${p.perDay} a day, none by ${p.done}` : ''}.`, '');
  if (s) out.push(`Readers can check **${s.quotes}** quotations, **${s.claims}** of ${s.claimsTotal} disputed questions and **${s.curves}** curves. ${s.staleHeroes} opening texts are behind their events and ${s.longSubtitles} are longer than ${SUBTITLE_LONG} characters.`, '');
  return out.join('\n');
}

const output = (name: string, value: string | number | boolean): void => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
};

export async function main(argv: string[], root = resolve(import.meta.dirname, '../..')): Promise<number> {
  const [cmd, ...args] = argv;
  const flag = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
  const now = new Date();
  const configs = loadAllTrackers();
  const slug = flag('slug') || undefined;
  if (slug !== undefined && (!SLUG.test(slug) || !configs.some((t) => t.slug === slug && t.status === 'active'))) {
    console.error('::error::--slug is not an active tracker');
    return 2;
  }
  if (cmd === 'pick') {
    const plan = makePlan(root, configs, now, slug);
    const history = plan.history ?? [];
    writeJson(flag('out') ?? join(root, WORK_DIR, 'plan.json'), plan);
    output('heroes', plan.heroes.length > 0);
    output('sources_json', JSON.stringify(plan.sources.map((p) => p.slug)));
    output('has_sources', plan.sources.length > 0);
    output('history_json', JSON.stringify(history.map((_, i) => i)));
    output('has_history', history.length > 0);
    output('has_work', plan.heroes.length + plan.sources.length + history.length > 0);
    console.log(`opening texts: ${plan.heroes.join(', ') || 'none'}`);
    for (const p of plan.sources) console.log(`${p.slug}: ${p.quotes.length} quotation(s), ${p.claims.length} question(s), ${p.curves.length} curve(s)`);
    console.log(`facts of the timelines: ${history.flat().map((h) => `${h.tracker}/${h.id}`).join(', ') || 'none'}`);
    return 0;
  }
  const plan = readJson<Plan | null>(flag('plan') ?? '', null);
  if (plan?.version !== 1) {
    console.error('::error::no plan to read');
    return 2;
  }
  if (cmd === 'heroes-context') {
    const stale = new Set(survey(root, configs, now).needs.filter((n) => n.stale).map((n) => n.slug));
    const list = plan.heroes.flatMap((s) => { const t = configs.find((c) => c.slug === s); return t ? [heroContext(root, t, stale.has(s), now)] : []; });
    writeJson(join(root, HEROES_CONTEXT), list);
    writeFileSync(join(root, WORK_DIR, 'prompt.txt'), heroesPrompt(list.length));
    return 0;
  }
  if (cmd === 'sources-context') {
    const p = plan.sources.find((x) => x.slug === slug);
    const t = configs.find((c) => c.slug === slug);
    if (!p || !t) {
      console.error('::error::--slug is not in the plan');
      return 2;
    }
    writeJson(join(root, SOURCES_CONTEXT), sourcesContext(root, t, p));
    writeFileSync(join(root, WORK_DIR, 'prompt.txt'), sourcesPrompt(now.toISOString().slice(0, 10)));
    return 0;
  }
  if (cmd === 'history-context') {
    const batch = /^\d$/.test(flag('batch') ?? '') ? plan.history?.[Number(flag('batch'))] : undefined;
    if (!batch) {
      console.error('::error::--batch is not in the plan');
      return 2;
    }
    const facts = new Map([...historyOf(root, configs).topics.values()].flat().map((f) => [`${f.tracker}/${f.id}`, f]));
    const list = batch.flatMap((r) => {
      const f = facts.get(`${r.tracker}/${r.id}`);
      return f ? [{ tracker: f.tracker, topic: configs.find((c) => c.slug === f.tracker)?.name, id: f.id, date: f.year, title: f.title, detail: f.detail.slice(0, DETAIL_MAX), sources: f.sources.map((s) => s.name) }] : [];
    });
    writeJson(join(root, HISTORY_CONTEXT), list);
    writeFileSync(join(root, WORK_DIR, 'prompt.txt'), historyPrompt(list.length));
    return 0;
  }
  if (cmd === 'apply') {
    const r = await apply(root, configs, plan, flag('dir') ?? '', now);
    writeFileSync(flag('files-out') ?? join(root, WORK_DIR, 'files.txt'), r.files.map((f) => `${f}\n`).join(''));
    const md = reportMarkdown(r, readState(root));
    console.log(md);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
    output('data', r.files.some((f) => f.startsWith('trackers/')));
    output('spanish', r.heroes.some((h) => h.spanish));
    output('texts', r.heroes.filter((h) => h.written).length);
    output('sourced', r.sources.reduce((n, t) => n + t.rows.filter((x) => x.kept).length, 0));
    output('linked', r.history.filter((h) => h.kept).length);
    output('missing', r.missing.join(', '));
    return 0;
  }
  console.error('usage: cli.ts pick|heroes-context|sources-context|history-context|apply');
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
