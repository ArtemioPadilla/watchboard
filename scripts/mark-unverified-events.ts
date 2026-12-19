#!/usr/bin/env tsx
/**
 * mark-unverified-events.ts — set `status: "unverified"` on high-impact events
 * that do not meet the sourcing bar (review item E4-09).
 *
 * High impact = breaking, or a title that reports deaths. The bar = one
 * source of tier ≤ 2 or two independent sources of tier ≤ 3, tiers as the
 * fixed table allows them (`src/lib/event-verification.ts`). Run it after
 * `scripts/fix-aggregator-sources.ts`: until the tiers are corrected, a
 * Google News link labelled tier 2 would count as a tier 2 source.
 *
 * Second rule (2026-12-19 audit, step 6 item 4): an event in a daily
 * partition whose sources are all tier 4 by the table (a Google News or
 * AllAfrica link, a Telegram post, Wikipedia) is marked too, whatever its
 * impact, and an `eventConfidence: "verified"` on it becomes "unverified":
 * 972 such events carried no badge and 66 of them claimed "verified".
 * Timeline eras are left to the first rule only: their tier-4 sources are
 * mostly encyclopedia background for pre-tracker history.
 *
 * Re-runnable: an event already marked is left alone. By default it only
 * adds the status, so a status the pipeline set for another reason is never
 * cleared; `--clear` also removes it from events that now meet the bar (a
 * better source was added since).
 *
 * Edits are spliced into the files (`scripts/lib/json-splice.ts`), so the
 * diff is one added line per event whatever the file's layout.
 *
 * Usage:
 *   npx tsx scripts/mark-unverified-events.ts --dry-run [--tracker <slug>] [--list]
 *   npx tsx scripts/mark-unverified-events.ts [--clear]
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assessEvent, effectiveTier, type VerificationResult } from '../src/lib/event-verification';
import { appendProp, parseLocated, prop, removeProp, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface MarkChange {
  tracker: string;
  file: string;
  id: string;
  title: string;
  action: 'marked' | 'cleared' | 'confidence';
  reason: string;
}

function eventPairs(text: string, scope: 'events' | 'timeline'): Array<{ ev: Record<string, unknown>; node: JsonNode }> {
  const data = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  const out: Array<{ ev: Record<string, unknown>; node: JsonNode }> = [];
  if (!Array.isArray(data) || root.kind !== 'array') return out;
  if (scope === 'events') {
    data.forEach((ev, i) => {
      if (ev && typeof ev === 'object' && root.items[i]?.kind === 'object') out.push({ ev, node: root.items[i] });
    });
    return out;
  }
  data.forEach((era, i) => {
    const evNode = prop(root.items[i], 'events')?.value;
    if (!era || !Array.isArray(era.events) || evNode?.kind !== 'array') return;
    era.events.forEach((ev: unknown, j: number) => {
      if (ev && typeof ev === 'object' && evNode.items[j]?.kind === 'object') out.push({ ev: ev as Record<string, unknown>, node: evNode.items[j] });
    });
  });
  return out;
}

/** Every source is tier 4 by the table (at least one source). */
export function allSourcesTier4(ev: Record<string, unknown>): boolean {
  const sources = Array.isArray(ev.sources) ? ev.sources.filter((s) => s && typeof s === 'object') : [];
  return sources.length > 0 && sources.every((s) => effectiveTier(s as Record<string, unknown>) >= 4);
}

/** Plan one file. `data` is re-parsed from `text` so the in-memory change mirrors the splice. */
export function planMarks(
  text: string,
  scope: 'events' | 'timeline',
  ctx: { tracker: string; file: string; clear: boolean },
): { text: string; changes: MarkChange[]; spliced: boolean } | null {
  const data = JSON.parse(text) as unknown;
  const pairs = eventPairs(text, scope);
  // Same traversal over `data` so the mutation lands on the object JSON.parse returned.
  const objs: Record<string, unknown>[] = [];
  if (Array.isArray(data)) {
    if (scope === 'events') data.forEach((ev) => ev && typeof ev === 'object' && objs.push(ev));
    else data.forEach((era) => era && Array.isArray(era.events) && era.events.forEach((ev: unknown) => ev && typeof ev === 'object' && objs.push(ev as Record<string, unknown>)));
  }
  if (objs.length !== pairs.length) throw new Error(`${ctx.file}: event count mismatch between parsers`);

  const edits: TextEdit[] = [];
  const changes: MarkChange[] = [];
  pairs.forEach(({ ev, node }, i) => {
    const assessed: VerificationResult = assessEvent(ev);
    const tier4Only = scope === 'events' && allSourcesTier4(ev);
    const r = tier4Only && assessed.verified ? { ...assessed, verified: false, reason: 'every source is tier 4' } : assessed;
    const base = { tracker: ctx.tracker, file: ctx.file, id: String(ev.id ?? '?'), title: String(ev.title ?? ''), reason: r.reason };
    if (tier4Only && ev.eventConfidence === 'verified') {
      edits.push(replaceValue(node, 'eventConfidence', 'unverified')!);
      objs[i].eventConfidence = 'unverified';
      changes.push({ ...base, action: 'confidence', reason: 'every source is tier 4: eventConfidence verified → unverified' });
    }
    if (!r.verified && ev.status !== 'unverified') {
      edits.push(prop(node, 'status') ? replaceStatus(node) : appendProp(text, node, 'status', 'unverified'));
      objs[i].status = 'unverified';
      changes.push({ ...base, action: 'marked' });
    } else if (r.verified && ctx.clear && ev.status === 'unverified') {
      const e = removeProp(text, node, 'status');
      if (e) edits.push(e);
      delete objs[i].status;
      changes.push({ ...base, action: 'cleared' });
    }
  });
  if (changes.length === 0) return null;
  const out = spliceOrStringify(text, edits, data);
  return { text: out.text, changes, spliced: out.spliced };
}

function replaceStatus(node: JsonNode): TextEdit {
  const p = prop(node, 'status')!;
  return { start: p.value.start, end: p.value.end, text: JSON.stringify('unverified') };
}

export function markAll(opts: { trackersDir: string; tracker?: string; write: boolean; clear: boolean }): { changes: MarkChange[]; files: number; reserialised: string[] } {
  const res = { changes: [] as MarkChange[], files: 0, reserialised: [] as string[] };
  for (const slug of readdirSync(opts.trackersDir).sort()) {
    if (opts.tracker && slug !== opts.tracker) continue;
    const dataDir = join(opts.trackersDir, slug, 'data');
    if (!existsSync(dataDir)) continue;
    const files: Array<{ path: string; rel: string; scope: 'events' | 'timeline' }> = [];
    if (existsSync(join(dataDir, 'timeline.json'))) files.push({ path: join(dataDir, 'timeline.json'), rel: 'timeline.json', scope: 'timeline' });
    const evDir = join(dataDir, 'events');
    if (existsSync(evDir)) for (const f of readdirSync(evDir).sort()) if (f.endsWith('.json')) files.push({ path: join(evDir, f), rel: `events/${f}`, scope: 'events' });
    for (const f of files) {
      let plan;
      try {
        plan = planMarks(readFileSync(f.path, 'utf8'), f.scope, { tracker: slug, file: f.rel, clear: opts.clear });
      } catch (e) {
        console.warn(`[mark-unverified] skipping ${slug}/${f.rel}: ${(e as Error).message}`);
        continue;
      }
      if (!plan) continue;
      res.files++;
      res.changes.push(...plan.changes);
      if (!plan.spliced) res.reserialised.push(`${slug}/${f.rel}`);
      if (opts.write) writeFileSync(f.path, plan.text);
    }
  }
  return res;
}

function main(argv: string[]): number {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const trackersDir = resolve(arg('--dir') ?? join(ROOT, 'trackers'));
  if (!existsSync(trackersDir)) {
    console.error(`[mark-unverified] ERROR: trackers directory not found: ${trackersDir}`);
    return 2;
  }
  const write = !argv.includes('--dry-run');
  const res = markAll({ trackersDir, tracker: arg('--tracker'), write, clear: argv.includes('--clear') });
  const marked = res.changes.filter((c) => c.action === 'marked').length;
  const tier4 = res.changes.filter((c) => c.action === 'marked' && c.reason === 'every source is tier 4').length;
  const confidence = res.changes.filter((c) => c.action === 'confidence').length;
  const cleared = res.changes.filter((c) => c.action === 'cleared').length;
  console.log(
    `[mark-unverified] ${write ? 'wrote' : 'dry run:'} ${marked} marked unverified (${tier4} because every source is tier 4), ` +
      `${confidence} eventConfidence verified → unverified, ${cleared} cleared, in ${res.files} files`,
  );
  if (res.reserialised.length) console.log(`[mark-unverified] WARNING: ${res.reserialised.length} files re-serialised: ${res.reserialised.slice(0, 5).join(', ')}`);
  if (argv.includes('--list')) for (const c of res.changes) console.log(`  ${c.action} ${c.tracker}/${c.file} ${c.id} — ${c.title.slice(0, 90)} (${c.reason})`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
