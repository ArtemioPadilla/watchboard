#!/usr/bin/env tsx
/**
 * KPIs fed from keyless public data APIs, no model (scripts/kpi-data/).
 *
 *   npx tsx scripts/kpi-data/cli.ts update [--dry-run] [--only <tracker>/<kpi>] [--files-out f.txt]
 *   npx tsx scripts/kpi-data/cli.ts coverage          # mapped KPIs, and which are missing
 *
 * For each mapping in mappings.json: fetch the series (15 s timeout, one
 * retry), take the latest observation dated today or earlier, format it, and
 * rewrite only that KPI's value / source / lastUpdated (+ deltaDetail and
 * trend when it moved) in the tracker's kpis.json, keeping the file's layout.
 * Every rewritten file is validated against the KPI schema before it is
 * written. Run daily by kpi-refresh.yml's `data-feeds` job, before the
 * rotation picks the stalest KPIs, so no agent session is spent on a figure
 * an API already publishes.
 *
 * Exit 1 when every fetch failed (an outage, or the runner's network), so the
 * job goes red instead of green with nothing done; single failures are
 * `::warning::` lines and the KPI is left as it was.
 *
 * A feed can lag the decision it reports: on 2026-12-21 BIS still ended on
 * the 15th and put Japan's rate back to 1.25 % ("down"), three days after the
 * Bank of Japan raised it to 1.50 %. When a dated statement
 * (ontology/statements/) is newer than the observation and disagrees with it,
 * the feed is `behind` and writes nothing.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { KpiSchema, type KpiItem } from '../../src/lib/schemas';
import { applyObservation, formatValue, spliceKpi, type Mapping } from './apply';
import { parseSource, sourceUrl, type Observation } from './sources';
import { kpiAgrees } from '../../src/lib/ontology/statements';
import { loadStatementIndex } from '../../src/lib/ontology/statements-node';

const ROOT = resolve(import.meta.dirname ?? '.', '..', '..');

export function readMappings(path = join(ROOT, 'scripts/kpi-data/mappings.json')): Mapping[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { mappings?: Mapping[] };
  const list = raw.mappings ?? [];
  const seen = new Set<string>();
  for (const m of list) {
    const key = `${m.tracker}/${m.kpi}`;
    if (seen.has(key)) throw new Error(`mappings.json: ${key} mapped twice`);
    seen.add(key);
  }
  return list;
}

export type Fetcher = (url: string) => Promise<string>;

export async function fetchText(url: string): Promise<string> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'watchboard-kpi-data/1.0', accept: '*/*' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export interface ResultRow {
  key: string;
  outcome: 'changed' | 'verified' | 'failed' | 'skipped' | 'behind';
  before?: string;
  after?: string;
  period?: string;
  reason?: string;
}

/**
 * Fetch every mapping and apply it to the trackers under `root`. Several
 * mappings may share a URL (the Fed range on two trackers): fetched once.
 */
export async function runUpdate(opts: {
  root: string;
  mappings: Mapping[];
  today: string;
  fetcher?: Fetcher;
  dryRun?: boolean;
}): Promise<{ rows: ResultRow[]; files: string[] }> {
  const fetcher = opts.fetcher ?? fetchText;
  const bodies = new Map<string, Promise<string>>();
  const rows: ResultRow[] = [];
  const files = new Set<string>();
  const statements = loadStatementIndex(opts.root, { fresh: true });
  for (const m of opts.mappings) {
    const key = `${m.tracker}/${m.kpi}`;
    const rel = `trackers/${m.tracker}/data/kpis.json`;
    const path = join(opts.root, rel);
    if (!existsSync(path)) {
      rows.push({ key, outcome: 'skipped', reason: 'no kpis.json' });
      continue;
    }
    const text = readFileSync(path, 'utf8');
    const kpis = JSON.parse(text) as KpiItem[];
    const kpi = kpis.find((k) => k.id === m.kpi);
    if (!kpi) {
      rows.push({ key, outcome: 'skipped', reason: 'KPI not in kpis.json' });
      continue;
    }
    if (kpi.static) {
      rows.push({ key, outcome: 'skipped', reason: 'static KPI' });
      continue;
    }
    let obs: Observation;
    try {
      const url = sourceUrl(m.source, opts.today);
      if (!bodies.has(url)) bodies.set(url, fetcher(url));
      obs = parseSource(m.source, await bodies.get(url)!, opts.today);
    } catch (err) {
      rows.push({ key, outcome: 'failed', before: kpi.value, reason: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const dated = statements.kpiMap.find((k) => k.tracker === m.tracker && k.kpiId === m.kpi);
    const decision = dated && statements.current(dated.subject, dated.property);
    if (decision?.value.type === 'quantity' && decision.confirmedAt > obs.date && !kpiAgrees(formatValue(obs.value, m.format), decision.value)) {
      rows.push({ key, outcome: 'behind', before: kpi.value, period: obs.period, reason: `the series ends before the decision of ${decision.confirmedAt}` });
      continue;
    }
    let update;
    try {
      update = applyObservation(kpi, obs, m, opts.today);
    } catch (err) {
      rows.push({ key, outcome: 'failed', before: kpi.value, reason: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const next = spliceKpi(text, m.kpi, update.kpi as unknown as Record<string, unknown>);
    // The whole file must still be what the site parses.
    z.array(KpiSchema).parse(JSON.parse(next));
    if (next !== text) {
      if (!opts.dryRun) writeFileSync(path, next);
      files.add(rel);
    }
    rows.push({ key, outcome: update.outcome, before: kpi.value, after: update.kpi.value, period: obs.period });
  }
  return { rows, files: [...files].sort() };
}

export function summaryMarkdown(rows: ResultRow[], dryRun: boolean): string[] {
  const count = (o: ResultRow['outcome']) => rows.filter((r) => r.outcome === o).length;
  const lines = [
    `### KPIs from public data APIs${dryRun ? ' (dry run)' : ''}`,
    '',
    `- Mapped: **${rows.length}** · changed ${count('changed')} · re-verified unchanged ${count('verified')} · behind a newer decision ${count('behind')} · failed ${count('failed')} · skipped ${count('skipped')}`,
    '',
    '| KPI | Outcome | Before | After | Period |',
    '|---|---|---|---|---|',
  ];
  const cell = (s?: string) => (s ?? '').replace(/\|/g, '\\|').slice(0, 60);
  for (const r of rows) lines.push(`| ${r.key} | ${r.outcome}${r.reason ? ` (${cell(r.reason)})` : ''} | ${cell(r.before)} | ${cell(r.after)} | ${cell(r.period)} |`);
  lines.push('');
  return lines;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  let mappings = readMappings();
  const only = flag('only');
  if (only) mappings = mappings.filter((m) => `${m.tracker}/${m.kpi}` === only);
  if (cmd === 'coverage') {
    for (const m of mappings) console.log(`${m.tracker}/${m.kpi}\t${m.source.type}\t${m.publisher}`);
    console.log(`${mappings.length} KPI(s) mapped`);
    return 0;
  }
  if (cmd !== 'update') {
    console.error('usage: cli.ts update [--dry-run] [--only tracker/kpi] [--files-out f] | coverage');
    return 2;
  }
  const dryRun = args.includes('--dry-run');
  const today = new Date().toISOString().slice(0, 10);
  const { rows, files } = await runUpdate({ root: ROOT, mappings, today, dryRun });
  const lines = summaryMarkdown(rows, dryRun);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  for (const r of rows.filter((r) => r.outcome === 'failed')) console.log(`::warning title=KPI data feed failed::${r.key}: ${r.reason}`);
  const filesOut = flag('files-out');
  if (filesOut) writeFileSync(filesOut, files.map((f) => f + '\n').join(''));
  const changed = rows.filter((r) => r.outcome === 'changed').length;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\nfiles=${files.length}\n`);
  const attempted = rows.filter((r) => r.outcome !== 'skipped');
  if (attempted.length > 0 && attempted.every((r) => r.outcome === 'failed')) {
    console.log('::error::every KPI data feed failed — nothing was updated');
    return 1;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => {
    console.error(err);
    process.exit(1);
  });
}
