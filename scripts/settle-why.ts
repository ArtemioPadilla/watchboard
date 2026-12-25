#!/usr/bin/env tsx
/**
 * settle-why.ts — an event's `whyItMatters` stays only if the rules of the
 * daily edition let it through (plan 3.1): one sentence whose every figure,
 * name, count and rank is in the event or in what its tracker already says.
 * A sentence that fails is taken out; the event stays.
 *
 * Reads the events a run added, and those whose sentence it changed, against
 * --base. No model, no network. Nightly finalize and the heavy scan's act
 * job, before Zod.
 *
 * Usage: npx tsx scripts/settle-why.ts [--base HEAD] [--tracker <slug>] [--dry-run]
 * Exit 0 whatever it finds.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { reportsDeaths } from '../src/lib/event-verification';
import { resolveEventDate } from '../src/lib/timeline-utils';
import { englishProblem, WHY } from './edition/judge';
import { parseLocated, removeProp, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';
import { changedEventFiles, eventsOfFile, loadTrackerCorpus, readAtRef, type RawEvent } from './lib/new-events';

/** How far back the tracker's own events count as "what it already says". */
export const CONTEXT_DAYS = 45;
const DAY = 86_400_000;

export interface WhyOutcome { tracker: string; id: string; kept: boolean; reason?: string }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const dayOf = (e: RawEvent): string => e.partitionDate ?? resolveEventDate(str(e.event.year)) ?? '';
const words = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

/** A sentence that says the title again explains nothing. */
export function repeatsTitle(why: string, title: string): boolean {
  const w = words(why);
  const t = words(title);
  const shared = [...w].filter((x) => t.has(x)).length;
  return w.size > 0 && shared / w.size >= 0.7;
}

export function whyProblem(event: Record<string, unknown>, context: string): string | null {
  const why = event.whyItMatters;
  if (typeof why !== 'string') return 'not a text';
  const own = `${str(event.year)} ${str(event.title)}. ${str(event.detail)}`;
  if (repeatsTitle(why, str(event.title))) return 'repeats the title';
  return englishProblem(why.replace(/\s+/g, ' ').trim(), `${own}\n${context}`, WHY);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** What a tracker says around `day`, `self` aside: its name and subject, its opening, its KPIs, its events of the last weeks. */
export function contextAround(root: string, slug: string, events: readonly RawEvent[], day: string, self: string): string {
  const cfg = readJson(join(root, 'trackers', slug, 'tracker.json')) as { name?: string; description?: string } | null;
  const kpis = readJson(join(root, 'trackers', slug, 'data', 'kpis.json'));
  const meta = readJson(join(root, 'trackers', slug, 'data', 'meta.json')) as { heroHeadline?: string; heroSubtitle?: string } | null;
  const from = new Date(Date.parse(day) - CONTEXT_DAYS * DAY).toISOString().slice(0, 10);
  return [
    `${str(cfg?.name)}. ${str(cfg?.description)}`,
    `${str(meta?.heroHeadline)}. ${str(meta?.heroSubtitle)}`,
    ...(Array.isArray(kpis) ? kpis : []).map((k: { label?: string; value?: string; lastUpdated?: string }) => `${str(k?.label)}: ${str(k?.value)} (${str(k?.lastUpdated)})`),
    ...events.filter((e) => e.event.id !== self && dayOf(e) >= from && dayOf(e) <= day).map((e) => `${dayOf(e)} ${str(e.event.title)}. ${str(e.event.detail)}`),
  ].join('\n');
}

/** The located objects of the events in a file, in the order `eventsOfFile` returns them. */
export function eventNodes(doc: JsonNode, partition: boolean): JsonNode[] {
  if (doc.kind !== 'array') return [];
  const objects = (n: JsonNode | undefined): JsonNode[] => (n?.kind === 'array' ? n.items.filter((i) => i.kind === 'object') : []);
  if (partition) return objects(doc);
  return doc.items.flatMap((era) => (era.kind === 'object' ? objects(era.props.find((p) => p.key === 'events')?.value) : []));
}

/** New events a reader needs it on (they report deaths) that came without the sentence: the measure of whether agents write it. */
export function withoutWhy(root: string, base: string, tracker?: string): string[] {
  return changedEventFiles(root, base).filter((f) => !tracker || f.split('/')[1] === tracker).flatMap((file) => {
    const now = readJson(join(root, file));
    let was: unknown;
    try { was = JSON.parse(readAtRef(root, base, file) ?? '[]'); } catch { return []; }
    if (!Array.isArray(now) || !Array.isArray(was)) return [];
    const known = new Set(eventsOfFile(was, file).map((e) => str(e.event.id)));
    return eventsOfFile(now, file).filter((e) => !known.has(str(e.event.id)) && !e.event.whyItMatters && reportsDeaths(str(e.event.title))).map((e) => `${file.split('/')[1]}/${str(e.event.id)}`);
  });
}

export function settleWhy(root: string, opts: { base: string; tracker?: string; dryRun?: boolean }): WhyOutcome[] {
  const out: WhyOutcome[] = [];
  const corpora = new Map<string, RawEvent[]>();
  for (const file of changedEventFiles(root, opts.base)) {
    const slug = file.split('/')[1];
    if (opts.tracker && slug !== opts.tracker) continue;
    const text = readFileSync(join(root, file), 'utf8');
    if (!text.includes('"whyItMatters"')) continue;
    let doc: unknown;
    try {
      doc = JSON.parse(text);
    } catch {
      continue; // hold-broken-trackers.ts answers for it
    }
    if (!Array.isArray(doc)) continue;
    const current = eventsOfFile(doc, file);
    const before = new Map<string, unknown>();
    try {
      for (const e of eventsOfFile(JSON.parse(readAtRef(root, opts.base, file) ?? '[]'), file)) before.set(str(e.event.id), e.event.whyItMatters);
    } catch { /* unreadable at the base: every sentence is new */ }
    const nodes = eventNodes(parseLocated(text), current[0]?.partitionDate != null);
    const edits: TextEdit[] = [];
    current.forEach((e, i) => {
      const id = str(e.event.id);
      if (!('whyItMatters' in e.event) || e.event.whyItMatters === before.get(id)) return;
      if (!corpora.has(slug)) corpora.set(slug, loadTrackerCorpus(root, slug).events);
      const reason = whyProblem(e.event, contextAround(root, slug, corpora.get(slug)!, dayOf(e), id));
      out.push({ tracker: slug, id, kept: !reason, ...(reason ? { reason } : {}) });
      if (!reason) return;
      delete e.event.whyItMatters;
      const edit = nodes[i] && removeProp(text, nodes[i], 'whyItMatters');
      if (edit) edits.push(edit);
    });
    if (edits.length && !opts.dryRun) writeFileSync(join(root, file), spliceOrStringify(text, edits, doc).text);
  }
  return out;
}

export function main(argv: string[], root = process.cwd()): number {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker) || !existsSync(join(root, 'trackers', tracker)))) {
    console.error('[why] invalid --tracker');
    return 2;
  }
  const out = settleWhy(root, { base: arg('--base') ?? 'HEAD', tracker, dryRun: argv.includes('--dry-run') });
  // One line, no control characters: ids and reasons carry an agent's text.
  const cell = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 200);
  for (const o of out) console.log(`[why] ${o.kept ? 'kept' : 'taken out'} ${o.tracker}/${cell(o.id)}${o.reason ? `: ${cell(o.reason)}` : ''}`);
  const kept = out.filter((o) => o.kept).length;
  const missing = withoutWhy(root, arg('--base') ?? 'HEAD', tracker);
  console.log(`[why] ${kept} kept, ${out.length - kept} taken out, ${missing.length} new event(s) that report deaths without one`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length + missing.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### "Why it matters" of new events: ${kept} kept, ${out.length - kept} taken out, ${missing.length} that report deaths without one\n\n${out.filter((o) => !o.kept).map((o) => `- ${o.tracker}/${cell(o.id)}: ${cell(o.reason ?? '')}\n`).join('')}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
