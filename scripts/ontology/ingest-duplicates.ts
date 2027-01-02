#!/usr/bin/env tsx
/**
 * ingest-duplicates.ts — which new events tell a fact another tracker
 * already told (ontology plan ON-07: "< 2 % of new events duplicate an
 * existing happening", baseline 8.4 % in §2).
 *
 * It does not re-implement the matching: it runs ON-06's plan
 * (scripts/ontology/build-happenings.ts → lib/happenings.ts) over the whole
 * corpus and reads the pairs that involve a new event. A new event is a
 * duplicate when ON-06 would group it with an event of another tracker
 * (same article within two days and agreeing titles: decision `confirmed`,
 * or `conflict` when the group is refused only because the other tracker
 * already has an event in it) and the new event does not link it — it
 * carries no `happening`, or another one than the pair's.
 *
 * Used by scripts/lint-new-events.ts (rule `duplicate-happening` and the
 * per-run metric) and as a CLI:
 *
 *   npx tsx scripts/ontology/ingest-duplicates.ts --days 14 [--now YYYY-MM-DD]
 *       the events dated in the last N days count as new. Two different
 *       numbers: `told again` is every fact two trackers tell, on purpose or
 *       not; `not linked` is what the < 2 % target is about (until
 *       2026-12-30 only the first was printed, next to that target, and an
 *       audit read 23 % as twelve times over it)
 *   npx tsx scripts/ontology/ingest-duplicates.ts --runs 14 [--now …]
 *       roll up the `ingest` block of the last N days of public/_metrics/runs/
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { HappeningMatch } from '../lib/event-lint';
import { loadReadPairs, plan, type Plan } from './build-happenings';
import { acceptedPairKeys } from './ingest-audit';
import { loadCorpus, type Corpus } from './lib/corpus';
import { commonWords, confirmRule, happeningId, keyOf, type HpEvent } from './lib/happenings';
import { titleOverlap } from '../lib/self-review';
import { titleSimilarity } from '../lib/event-lint';

export interface IngestStats {
  /** New events the measure looked at. */
  newEvents: number;
  /** New events ON-06 pairs with another tracker's event that do not link it: the ON-07 target, < 2 %. */
  duplicates: number;
  /** Of the duplicates, those found only by their titles (no article in common). */
  titleOnly: number;
  /** New events in such a pair that do link it (`happening` set to the pair's id). */
  linked: number;
  /** New events sharing any article with another tracker, any date: the §2 definition behind 8.4 %. */
  sharedArticle: number;
  duplicateShare: number;
  sharedArticleShare: number;
  /** Up to five duplicates, for the step summary. */
  examples: { event: string; other: string; rule: string }[];
}

const share = (n: number, d: number): number => (d ? Math.round((n / d) * 10000) / 10000 : 0);

function loadOverrides(root: string): { version: 1; reject: { a: string; b: string; reason: string }[] } {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'ontology', 'happenings', 'overrides.json'), 'utf8'));
  } catch {
    return { version: 1, reject: [] };
  }
}

/** ON-06's plan over the corpus at `root`, with the accepted ingest links. */
export function ontologyPlan(root: string, corpus: Corpus = loadCorpus({ root })): Plan {
  return plan(corpus, loadOverrides(root), acceptedPairKeys(root), new Set(), undefined, loadReadPairs(root));
}

/** The id an event links to: its own happening, the one ON-06 gives it, or the id the ingest context offers for it. */
function linkIdOf(e: HpEvent, p: Plan): string | null {
  if (e.happening) return e.happening;
  const k = keyOf(e);
  if (p.desired.has(k)) return p.desired.get(k)!;
  return e.date ? happeningId(e.date, k) : null;
}

/**
 * Title-only pairs: no article in common (often because one side cites a
 * Google News or Bluesky link, which articleKey cannot compare), but titles
 * that meet ON-06's first confirmation rule, a day apart at most — one day
 * tighter than ON-06's window, because the article signal is missing. On
 * 2026-12-03…16 these were the only cross-tracker duplicates left
 * (saudi-arabia / yemen-conflict, the Houthi strikes on Riyadh).
 */
export const TITLE_ONLY_DAYS = 1;

/** For every new event key, the events of other trackers ON-06 would group it with, then title-only matches. */
export function happeningMatches(p: Plan, newKeys: Set<string>): Map<string, HappeningMatch[]> {
  const byKey = new Map(p.events.map((e) => [keyOf(e), e]));
  const out = new Map<string, HappeningMatch[]>();
  const paired = new Set<string>();
  for (const d of p.result.decisions) paired.add(`${d.a}|${d.b}`);
  for (const d of p.result.decisions) {
    if (d.decision !== 'confirmed' && d.decision !== 'conflict') continue;
    for (const [self, other] of [[d.a, d.b], [d.b, d.a]] as const) {
      if (!newKeys.has(self)) continue;
      const o = byKey.get(other);
      if (!o) continue;
      const rule = confirmRule(d);
      const list = out.get(self) ?? [];
      list.push({
        other,
        otherDate: o.date,
        otherTitle: o.title,
        link: linkIdOf(o, p),
        otherHappening: o.happening ?? null,
        rule: rule === null ? 'ingest link' : `ON-06 rule ${rule + 1}`,
        otherIsNew: newKeys.has(other),
      });
      out.set(self, list);
    }
  }
  // Title-only, by date buckets.
  const byDate = new Map<string, HpEvent[]>();
  for (const e of p.events) if (e.date) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  for (const k of [...newKeys].sort()) {
    const e = byKey.get(k);
    if (!e?.date || !e.title) continue;
    for (let n = -TITLE_ONLY_DAYS; n <= TITLE_ONLY_DAYS; n++) {
      for (const o of byDate.get(shift(e.date, n)) ?? []) {
        const ok = keyOf(o);
        if (o.tracker === e.tracker || paired.has([k, ok].sort().join('|')) || !o.title) continue;
        // Only ON-06's strongest band (rule 1), and not two different counts
        // of one thing ("deaths pass 4,000" / "toll 8,376"): on the corpus the
        // same-day band alone paired two different school drone strikes.
        const rule = confirmRule({ overlap: titleOverlap(e.title, o.title), common: commonWords(e.title, o.title), sharedTitleEntities: [], days: Math.abs(n) });
        if (rule !== 0 || titleSimilarity(e.title, o.title).conflictingQuantities) continue;
        const list = out.get(k) ?? [];
        list.push({ other: ok, otherDate: o.date, otherTitle: o.title, link: linkIdOf(o, p), otherHappening: o.happening ?? null, rule: 'titles agree (ON-06 rule 1), no shared article', otherIsNew: newKeys.has(ok) });
        out.set(k, list);
      }
    }
  }
  return out;
}

/**
 * Is the event linked to one of its matches: by the id it carries (an
 * agent's proposal, before ingest-accept.ts takes it out of the file), or by
 * the happening ON-06's plan — accepted ingest links included — puts it in
 * together with a match? Membership is derived at write time
 * (ingest-graph.ts), so a planned grouping is a link.
 */
export function isLinked(happening: unknown, matches: HappeningMatch[], ownPlanned?: string): boolean {
  const ids = [happening, ownPlanned].filter((x): x is string => typeof x === 'string');
  return ids.some((id) => matches.some((m) => m.link === id || m.otherHappening === id));
}

export function ingestStats(
  p: Plan,
  newKeys: Set<string>,
  opts: { ignoreLinks?: boolean } = {},
): { stats: IngestStats; matches: Map<string, HappeningMatch[]>; unlinked: Map<string, HappeningMatch[]> } {
  const matches = happeningMatches(p, newKeys);
  const unlinked = new Map<string, HappeningMatch[]>();
  const byKey = new Map(p.events.map((e) => [keyOf(e), e]));
  let duplicates = 0;
  let titleOnly = 0;
  let linked = 0;
  const examples: IngestStats['examples'] = [];
  for (const [k, list] of [...matches].sort(([a], [b]) => a.localeCompare(b))) {
    const e = byKey.get(k);
    if (!opts.ignoreLinks && isLinked(e?.happening, list, p.desired.get(k))) { linked++; continue; }
    unlinked.set(k, list);
    duplicates++;
    if (list.every((m) => m.rule.startsWith('titles agree'))) titleOnly++;
    if (examples.length < 5) examples.push({ event: k, other: list[0].other, rule: list[0].rule });
  }
  const n = [...newKeys].filter((k) => byKey.has(k)).length;
  const sharedArticle = [...newKeys].filter((k) => p.duplicates.has(k)).length;
  return {
    matches,
    unlinked,
    stats: { newEvents: n, duplicates, titleOnly, linked, sharedArticle, duplicateShare: share(duplicates, n), sharedArticleShare: share(sharedArticle, n), examples },
  };
}

/** Sum the `ingest` blocks of metrics run files from the last `days` days. */
export function rollUpRuns(dir: string, days: number, now: Date): IngestStats & { runs: number } {
  const since = now.getTime() - days * 864e5;
  const tot = { newEvents: 0, duplicates: 0, titleOnly: 0, linked: 0, sharedArticle: 0, runs: 0 };
  const examples: IngestStats['examples'] = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.json')) continue;
      let run: { timestamp?: string; ingest?: Partial<IngestStats> };
      try { run = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
      const t = Date.parse(run.timestamp ?? '');
      if (!run.ingest || !(t >= since) || t > now.getTime()) continue;
      tot.runs++;
      tot.newEvents += run.ingest.newEvents ?? 0;
      tot.duplicates += run.ingest.duplicates ?? 0;
      tot.titleOnly += run.ingest.titleOnly ?? 0;
      tot.linked += run.ingest.linked ?? 0;
      tot.sharedArticle += run.ingest.sharedArticle ?? 0;
      for (const x of run.ingest.examples ?? []) if (examples.length < 5) examples.push(x);
    }
  }
  return { ...tot, duplicateShare: share(tot.duplicates, tot.newEvents), sharedArticleShare: share(tot.sharedArticle, tot.newEvents), examples };
}

export function formatStats(s: IngestStats, label: string): string {
  const pct = (x: number) => `${(x * 100).toFixed(1)} %`;
  return `${label}: ${s.newEvents} new events; ${s.duplicates} duplicate a fact of another tracker (${pct(s.duplicateShare)}, target < 2 %; ${s.titleOnly} by title only), ${s.linked} linked it; ${s.sharedArticle} share an article with another tracker (${pct(s.sharedArticleShare)}; 8.4 % in the plan's §2)`;
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[], log: (s: string) => void = console.log, root = process.cwd()): number {
  const now = argValue(argv, '--now') ? new Date(`${argValue(argv, '--now')!.slice(0, 10)}T23:59:59Z`) : new Date();
  if (argValue(argv, '--runs')) {
    const days = Number(argValue(argv, '--runs'));
    const r = rollUpRuns(path.join(root, 'public', '_metrics', 'runs'), days, now);
    log(formatStats(r, `last ${days} days of runs (${r.runs} runs with an ingest block)`));
    if (argv.includes('--json')) log(JSON.stringify(r, null, 2));
    return 0;
  }
  const days = Number(argValue(argv, '--days') ?? 14);
  const today = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - (days - 1) * 864e5).toISOString().slice(0, 10);
  const corpus = loadCorpus({ root });
  const p = ontologyPlan(root, corpus);
  const newKeys = new Set(p.events.filter((e) => e.date && e.date >= from && e.date <= today).map(keyOf));
  const { stats: all } = ingestStats(p, newKeys, { ignoreLinks: true });
  const { stats } = ingestStats(p, newKeys);
  log(`events dated ${from} … ${today}: ${all.duplicates} of ${all.newEvents} told again by another tracker (${(all.duplicateShare * 100).toFixed(1)} %), linked or not`);
  log(formatStats(stats, 'not linked'));
  for (const x of stats.examples) log(`  ${x.event}  ~  ${x.other}  [${x.rule}]`);
  if (argv.includes('--json')) log(JSON.stringify(stats, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
