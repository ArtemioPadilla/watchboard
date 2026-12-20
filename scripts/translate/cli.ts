#!/usr/bin/env tsx
/**
 * CLI for the string-table translation run (`translate-data.yml`). Logic is in
 * `scripts/translate/string-table.ts`; validation and hash recording stay in
 * `scripts/lib/translation-run.ts` (`translation-run.ts validate`).
 *
 *   tsx scripts/translate/cli.ts extract --locale es --slugs "a b" --out-dir .translate --state state.json \
 *       --rules-out rules.txt [--max-chars 40000] [--batches 3] [--per-batch 4] [--max-tier 3]
 *   tsx scripts/translate/cli.ts apply --locale es --dir .translate --state state.json --report apply.json --written written.txt
 *   tsx scripts/translate/cli.ts materialise --locale es --report m.json --written written.txt   # memory only, no model
 *   tsx scripts/translate/cli.ts measure [--locale es] [--max-chars 40000] [--batches 3] [--per-batch 4]   # dry run, writes nothing
 *   tsx scripts/translate/cli.ts coverage --locale es [--before before.json] [--out after.json]   # per-tier coverage, before/after
 *   tsx scripts/translate/cli.ts simulate [--locale es] [--runs 3] [--json out.json]   # next runs under the previous and the new order, no model
 *
 * extract also takes --coverage-out (coverage before the run); apply takes
 * --alert-out (the ops-chat line for front strings rejected in 2+ runs).
 * --max-tier N (extract, measure) sends nothing past priority tier N: the
 * daily small run passes 3 (front, events of 7 days, digests of 14), so a
 * day with the top of the queue already done sends nothing and ends there.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { chunkInputText, MEMORY_DIR, type StringTable } from './string-table.js';
import { applyRun, extractRun, readReplies, type RunState } from './run.js';
import { TIER_LABELS } from './priority.js';
import { coverageFromDisk, coverageMarkdown, type Coverage } from './coverage.js';
import { frontAlertText, FRONT_FAILURES_DIR } from './front-failures.js';
import { simulate, simulationMarkdown } from './simulate.js';
import { translationRules } from './prompt.js';

const ROOT = resolve(import.meta.dirname ?? '.', '..', '..');
const TRACKERS = join(ROOT, 'trackers');

/**
 * One model reply carries ~40k English characters comfortably: about 15k
 * output tokens in the target language, half of Claude Code's default reply
 * limit, JSON keys included.
 */
export const DEFAULT_MAX_CHARS = 40_000;
/** Chunks one agent session handles: 4 × (read 40k + write ~48k chars) keeps the context well under the window. */
export const DEFAULT_PER_BATCH = 4;
/** Agent sessions per run (one workflow step each, each with a fresh context). Must match translate-data.yml. */
export const DEFAULT_BATCHES = 3;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function required(args: string[], name: string): string {
  const v = flag(args, name);
  if (v === undefined || v === '') {
    console.error(`missing --${name}`);
    process.exit(2);
  }
  return v;
}

function num(args: string[], name: string, fallback: number): number {
  const v = Number(flag(args, name) ?? fallback);
  if (!Number.isFinite(v) || v <= 0) {
    console.error(`--${name} must be a positive number`);
    process.exit(2);
  }
  return v;
}

function output(name: string, value: string | number): void {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
}

function summary(lines: string[]): void {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

function nonDraftSlugs(): string[] {
  return readdirSync(TRACKERS)
    .filter((s) => existsSync(join(TRACKERS, s, 'tracker.json')))
    .filter((s) => {
      try {
        return JSON.parse(readFileSync(join(TRACKERS, s, 'tracker.json'), 'utf8')).status !== 'draft';
      } catch {
        return false;
      }
    })
    .sort();
}


function statsLines(locale: string, table: StringTable, perRunChars: number): string[] {
  const s = table.stats;
  const runs = s.distinctChars === 0 ? 0 : Math.ceil(s.distinctChars / perRunChars);
  const lines = [
    `### String table (${locale})`,
    '',
    `- Pending: **${s.pendingFiles}** file(s) in ${s.pendingTrackers} tracker(s); ${s.strings} translatable string(s), ${s.memoryHits} already covered by the memory or needing no translation`,
    `- Still to translate: **${s.distinct}** distinct string(s), ${s.distinctChars.toLocaleString('en-US')} English characters`,
    `- This run sends: **${s.queued}** string(s), ${s.queuedChars.toLocaleString('en-US')} characters in ${table.chunks.length} chunk(s)`,
    `- At ${perRunChars.toLocaleString('en-US')} characters a run: about **${runs}** run(s) to clear the backlog`,
    '',
    '| Tier | Distinct strings to translate | Characters | Sent this run |',
    '|---|---|---|---|',
  ];
  for (const [tier, t] of Object.entries(s.byTier).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const q = s.queuedByTier[Number(tier)];
    lines.push(`| ${tier} ${TIER_LABELS[Number(tier)] ?? ''} | ${t.distinct} | ${t.chars.toLocaleString('en-US')} | ${q ? `${q.distinct} (${q.chars.toLocaleString('en-US')} chars)` : '0'} |`);
  }
  lines.push('');
  return lines;
}

function main(argv: string[]): number {
  const [cmd, ...args] = argv;
  const now = Date.now();
  switch (cmd) {
    case 'measure':
    case 'extract': {
      const locale = cmd === 'measure' ? (flag(args, 'locale') ?? 'es') : required(args, 'locale');
      const slugs = cmd === 'measure' && !flag(args, 'slugs') ? nonDraftSlugs() : (flag(args, 'slugs') ?? '').split(/\s+/).filter(Boolean);
      const maxChars = num(args, 'max-chars', DEFAULT_MAX_CHARS);
      const batches = num(args, 'batches', DEFAULT_BATCHES);
      const perBatch = num(args, 'per-batch', DEFAULT_PER_BATCH);
      const maxChunks = batches * perBatch;
      const maxTier = flag(args, 'max-tier') === undefined ? undefined : num(args, 'max-tier', 4);
      const { table, rank, state } = extractRun({ root: ROOT, locale, slugs, maxChars, maxChunks, now, maxTier });
      const lines = statsLines(locale, table, maxChars * maxChunks);
      lines.push(`Per run: ${batches} session(s) × ${perBatch} chunk(s) × ${maxChars.toLocaleString('en-US')} characters${maxTier !== undefined ? `, tiers 1–${maxTier} only (${TIER_LABELS[maxTier] ?? `tier ${maxTier}`} is the last one sent)` : ''}.`, '');
      const top = [...rank].sort((a, b) => a[1] - b[1]).slice(0, 12).map(([s]) => s);
      lines.push(`Tracker order inside each tier (Mexico, Latin America, then furthest behind, traffic, activity): ${top.join(', ')}, …`, '');
      const before = coverageFromDisk(TRACKERS, slugs, locale, now);
      lines.push(...coverageMarkdown(before));
      if (cmd === 'measure') {
        console.log(lines.join('\n'));
        return 0;
      }
      const coverageOut = flag(args, 'coverage-out');
      if (coverageOut) writeFileSync(coverageOut, JSON.stringify({ slugs, coverage: before }) + '\n');
      const outDir = resolve(required(args, 'out-dir'));
      rmSync(outDir, { recursive: true, force: true });
      mkdirSync(outDir, { recursive: true });
      table.chunks.forEach((chunk, i) => writeFileSync(join(outDir, `in-${i + 1}.json`), chunkInputText(chunk)));
      const statePath = required(args, 'state');
      mkdirSync(dirname(statePath), { recursive: true });
      writeFileSync(statePath, JSON.stringify(state) + '\n');
      writeFileSync(required(args, 'rules-out'), translationRules(locale));
      console.log(lines.join('\n'));
      summary(lines);
      output('pending_files', table.stats.pendingFiles);
      output('pending_trackers', table.stats.pendingTrackers);
      output('strings', table.stats.queued);
      output('chunks', table.chunks.length);
      // batch1="1 2 3 4", batch2="5 6 7 8", … — empty when there is nothing for that session.
      for (let b = 0; b < batches; b++) {
        const ids: number[] = [];
        for (let c = b * perBatch + 1; c <= Math.min((b + 1) * perBatch, table.chunks.length); c++) ids.push(c);
        output(`batch${b + 1}`, ids.join(' '));
      }
      return 0;
    }

    case 'apply': {
      const locale = required(args, 'locale');
      const dir = resolve(required(args, 'dir'));
      const state = JSON.parse(readFileSync(required(args, 'state'), 'utf8')) as RunState;
      if (state.locale !== locale) throw new Error(`state is for ${state.locale}, not ${locale}`);

      const { replies, unreadable } = readReplies(dir, state.chunks.length);
      for (const u of unreadable) console.log(`::warning::${u}`);
      const report = applyRun({ root: ROOT, state, replies, now, unreadable });
      if (report.undone.length) {
        console.log(`::warning::${report.undone.length} change(s) under trackers/ or ${MEMORY_DIR.split('/')[0]}/ made during translation were undone: ${report.undone.slice(0, 10).join(', ')}`);
      }
      writeFileSync(required(args, 'written'), report.written.map((p) => p + '\n').join(''));
      writeFileSync(required(args, 'report'), JSON.stringify(report, null, 2) + '\n');
      const { accepted, memoryAdded: added, rejected, missing, unknown, digitWarnings, written, partialDigests } = report;
      // Front strings (meta, kpis) rejected in two runs go to the private ops
      // chat (the workflow sends the line); never just retried in silence.
      const alertOut = flag(args, 'alert-out');
      if (alertOut) writeFileSync(alertOut, report.frontAlerts.length ? frontAlertText(locale, report.frontAlerts) + '\n' : '');

      const lines = [
        `### Translation replies (${locale})`,
        '',
        `- Accepted: **${accepted}** string(s); memory +${added} (\`${MEMORY_DIR}/${locale}.json\`, ${report.harvested} of them taken from published translations that are still current)`,
        `- Rejected: **${rejected.length}** · left out by the model: ${missing} · not asked for: ${unknown} · digits differ (accepted, check): ${digitWarnings}`,
        `- Locale files written: **${written.length}** in ${report.trackers} tracker(s)${partialDigests ? ` (${partialDigests} digests.json as a newest-first prefix)` : ''}`,
        `- Front strings (meta, kpis) on record as rejected: ${report.frontFailing}; reported to the ops chat now: **${report.frontAlerts.length}** (\`${FRONT_FAILURES_DIR}/front-failures-${locale}.json\`)`,
        '',
      ];
      if (rejected.length) {
        lines.push('| Chunk | Id | Reason | English |', '|---|---|---|---|');
        for (const r of rejected.slice(0, 30)) lines.push(`| ${r.chunk} | ${r.id} | ${r.reason} | ${r.text.replace(/\|/g, '\\|')} |`);
        lines.push('');
      }
      console.log(lines.join('\n'));
      summary(lines);
      output('accepted', accepted);
      output('memory_added', added);
      output('rejected_strings', rejected.length);
      output('written', written.length);
      output('front_alerts', report.frontAlerts.length);
      output('front_state_changed', String(report.frontStateChanged));
      return 0;
    }

    // Per-tier coverage now; with --before (the extract step's file), before
    // and after side by side. Read-only.
    case 'coverage': {
      const locale = required(args, 'locale');
      const beforePath = flag(args, 'before');
      let before: Coverage | undefined;
      let slugs = nonDraftSlugs();
      if (beforePath && existsSync(beforePath)) {
        const b = JSON.parse(readFileSync(beforePath, 'utf8')) as { slugs: string[]; coverage: Coverage };
        before = b.coverage;
        slugs = b.slugs;
      }
      const after = coverageFromDisk(TRACKERS, slugs, locale, now);
      const out = flag(args, 'out');
      if (out) writeFileSync(out, JSON.stringify({ slugs, coverage: after }) + '\n');
      console.log(coverageMarkdown(after, before).join('\n'));
      return 0;
    }

    // No model, writes nothing: which files the next runs would complete
    // under the previous order and under this one.
    case 'simulate': {
      const locale = flag(args, 'locale') ?? 'es';
      const slugArg = flag(args, 'slugs');
      const slugs = slugArg ? slugArg.split(/\s+/).filter(Boolean) : nonDraftSlugs();
      const runs = num(args, 'runs', 3);
      const maxChars = num(args, 'max-chars', DEFAULT_MAX_CHARS);
      const maxChunks = num(args, 'batches', DEFAULT_BATCHES) * num(args, 'per-batch', DEFAULT_PER_BATCH);
      const base = { root: ROOT, locale, slugs, now, runs, maxChars, maxChunks };
      const old = simulate({ ...base, order: 'old' });
      const neu = simulate({ ...base, order: 'new' });
      console.log(simulationMarkdown(locale, old, neu).join('\n'));
      const json = flag(args, 'json');
      if (json) writeFileSync(json, JSON.stringify({ old, new: neu }, null, 2) + '\n');
      return 0;
    }

    // The daily write-back (translate-materialise.yml): no model, no replies.
    // The English meta, kpis and digests move every day while translations
    // run weekly, and since #591 a locale file is served only while its hash
    // matches today's English, so without this a weekly run's meta and kpis
    // would be served for less than a day. Most days their strings did not
    // change (12 new meta strings across 135 trackers in five days, measured
    // 2026-12-14), so the memory alone rewrites them.
    case 'materialise': {
      const locale = required(args, 'locale');
      const state: RunState = { locale, slugs: nonDraftSlugs(), chunks: [] };
      const report = applyRun({ root: ROOT, state, replies: [], now, undo: false });
      writeFileSync(required(args, 'written'), report.written.map((p) => p + '\n').join(''));
      writeFileSync(required(args, 'report'), JSON.stringify(report, null, 2) + '\n');
      const line = `${locale}: ${report.written.length} locale file(s) rewritten in ${report.trackers} tracker(s) (${report.resynced} of them current translations brought up to today's values, dates and tiers; the rest from the memory); ${report.harvested} string(s) taken into the memory from current translations`;
      console.log(line);
      summary([`- ${line}`]);
      output('written', report.written.length);
      output('memory_added', report.memoryAdded);
      return 0;
    }

    default:
      console.error('usage: cli.ts extract|apply|materialise|measure|coverage|simulate …');
      return 2;
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename ?? '');
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
