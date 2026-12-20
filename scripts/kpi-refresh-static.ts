#!/usr/bin/env tsx
/**
 * kpi-refresh-static.ts — mark fixed-fact KPIs `static: true` by the rules in
 * scripts/lib/kpi-static.ts. Dry run by default: prints what each rule would
 * mark, the borderline labels it leaves to a person, and the freshness share
 * before and after. `--write` splices `"static": true` into the English
 * kpis.json files (layout kept, `json-splice.ts`); translations inherit it
 * (the site splices non-translatable fields from the English since
 * translation-hashes v3, and the daily write-back rewrites the locale copies).
 *
 *   npx tsx scripts/kpi-refresh-static.ts                    # dry run, whole corpus
 *   npx tsx scripts/kpi-refresh-static.ts --tracker iran-conflict
 *   npx tsx scripts/kpi-refresh-static.ts --write [--report out.md]
 *
 * Not in any workflow: a static mark takes a KPI out of the KPI rotation for
 * good, so every batch is a reviewed commit.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appendProp, parseLocated, spliceOrStringify, type TextEdit } from './lib/json-splice';
import { classifyKpi, type StaticDecision } from './lib/kpi-static';
import { collectStaleKpis } from './check-data-freshness';

const ROOT = resolve(import.meta.dirname ?? '.', '..');

export interface Row {
  slug: string;
  id: string;
  label: string;
  value: string;
  /** The tracker counts in the live freshness share (active, live, not frozen). */
  counted: boolean;
  decision: Exclude<StaticDecision, { kind: 'live' }>;
}

function readJson(p: string): unknown {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
}

/** KPI id → not-found streak, per tracker, from the rotation state. */
function readStreaks(root: string): Record<string, Record<string, number>> {
  const state = readJson(join(root, 'public/_metrics/kpi-refresh.json')) as { trackers?: Record<string, { notFoundStreak?: Record<string, number> }> } | undefined;
  const out: Record<string, Record<string, number>> = {};
  for (const [slug, t] of Object.entries(state?.trackers ?? {})) out[slug] = t.notFoundStreak ?? {};
  return out;
}

export function classifyCorpus(root: string, now: Date, only?: string): Row[] {
  const trackersDir = join(root, 'trackers');
  const streaks = readStreaks(root);
  const rows: Row[] = [];
  for (const slug of readdirSync(trackersDir).sort()) {
    if (only && slug !== only) continue;
    const cfg = readJson(join(trackersDir, slug, 'tracker.json')) as { status?: string; temporal?: string; endDate?: string; frozen?: unknown } | undefined;
    if (!cfg || cfg.status === 'draft') continue;
    const kpis = readJson(join(trackersDir, slug, 'data', 'kpis.json'));
    if (!Array.isArray(kpis)) continue;
    const counted = cfg.status === 'active' && (cfg.temporal ?? 'live') === 'live' && !cfg.frozen;
    for (const k of kpis as Array<Record<string, unknown>>) {
      if (!k || typeof k !== 'object' || typeof k.id !== 'string') continue;
      const decision = classifyKpi(k, { now, tracker: cfg, notFoundStreak: streaks[slug]?.[k.id] });
      if (decision.kind === 'live') continue;
      rows.push({ slug, id: k.id, label: String(k.label ?? ''), value: String(k.value ?? ''), counted, decision });
    }
  }
  return rows;
}

/** `"static": true` appended to each named KPI object, layout kept. Null when nothing changes. */
export function markStatic(text: string, ids: Set<string>): string | null {
  const root = parseLocated(text);
  if (root.kind !== 'array') return null;
  const data = JSON.parse(text) as Array<Record<string, unknown>>;
  const edits: TextEdit[] = [];
  root.items.forEach((node, i) => {
    const k = data[i];
    if (!k || typeof k.id !== 'string' || !ids.has(k.id) || k.static === true || node.kind !== 'object') return;
    if (node.props.some((p) => p.key === 'static')) return; // `static: false` is a person's decision
    edits.push(appendProp(text, node, 'static', true));
    k.static = true;
  });
  if (!edits.length) return null;
  return spliceOrStringify(text, edits, data).text;
}

function main(argv: string[]): number {
  const flag = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const write = argv.includes('--write');
  const now = new Date(flag('now') ?? Date.now());
  const rows = classifyCorpus(ROOT, now, flag('tracker'));
  const statics = rows.filter((r) => r.decision.kind === 'static');
  const borderline = rows.filter((r) => r.decision.kind === 'borderline');

  const before = collectStaleKpis(now, ROOT);
  const lines: string[] = [];
  const byRule = (list: Row[]) => {
    const m = new Map<string, Row[]>();
    for (const r of list) m.set(r.decision.rule, [...(m.get(r.decision.rule) ?? []), r]);
    return m;
  };
  const counted = statics.filter((r) => r.counted);
  const staleCounted = new Set(before.stale.map((s) => `${s.slug}/${s.id}`));
  const after = {
    live: before.liveCount - counted.length,
    stale: before.stale.length - counted.filter((r) => staleCounted.has(`${r.slug}/${r.id}`)).length,
  };
  const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—');
  lines.push(
    `### Static KPIs (${write ? 'written' : 'dry run'}, ${now.toISOString().slice(0, 10)})`,
    '',
    `- Marked static: **${statics.length}** (${counted.length} on trackers counted in the live share)`,
    `- Borderline, left to a person: **${borderline.length}**`,
    `- Live KPIs older than 30 days: ${before.stale.length}/${before.liveCount} (${pct(before.stale.length, before.liveCount)}) → ${after.stale}/${after.live} (${pct(after.stale, after.live)})`,
    '',
    '| Rule | Static | Of them counted in the live share |',
    '|---|---|---|',
  );
  for (const [rule, list] of byRule(statics)) lines.push(`| ${rule} | ${list.length} | ${list.filter((r) => r.counted).length} |`);
  lines.push('', '| Borderline rule | KPIs |', '|---|---|');
  for (const [rule, list] of byRule(borderline)) lines.push(`| ${rule} | ${list.length} |`);
  lines.push('');
  const table = (title: string, list: Row[]) => {
    lines.push(`#### ${title}`, '', '| Tracker | KPI | Value | Rule | Evidence |', '|---|---|---|---|---|');
    for (const r of list) {
      const cell = (s: string) => s.replace(/\|/g, '\\|').slice(0, 110);
      lines.push(`| ${r.slug} | ${cell(r.label)} | ${cell(r.value)} | ${r.decision.rule} | ${cell(r.decision.evidence)} |`);
    }
    lines.push('');
  };
  table('Marked static (counted in the live share)', counted);
  table('Borderline (not marked)', borderline);
  const report = lines.join('\n');
  const out = flag('report');
  if (out) writeFileSync(out, report + '\n');
  else console.log(report);

  if (write) {
    const bySlug = new Map<string, Set<string>>();
    for (const r of statics) bySlug.set(r.slug, (bySlug.get(r.slug) ?? new Set()).add(r.id));
    let files = 0;
    for (const [slug, ids] of bySlug) {
      const p = join(ROOT, 'trackers', slug, 'data', 'kpis.json');
      if (!existsSync(p)) continue;
      const next = markStatic(readFileSync(p, 'utf8'), ids);
      if (next === null) continue;
      writeFileSync(p, next);
      files++;
    }
    console.log(`${statics.length} KPI(s) marked static in ${files} kpis.json file(s)`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
