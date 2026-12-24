#!/usr/bin/env tsx
/**
 * settle-source-tiers.ts — every event source at the tier the fixed table
 * (`src/lib/source-tiers.ts`) gives it. No model, no network.
 *
 * Runs in the nightly finalize, before the unverified marks (they are decided
 * by tier), and in the hourly act job. Until 2026-12-22 the same corrections
 * were two scripts a person had to remember: in between, 56 news agencies sat
 * at tier 1 and four Reuters and Al Jazeera posts read "tier 4, unverified".
 *
 *   1. Aggregator URL that carries the outlet's own (`google.com/url?q=`,
 *      legacy Google News ids) → the outlet's URL, at the outlet's tier.
 *   2. A Google News link that names its outlet → that outlet's tier; any
 *      other aggregator URL → tier 4: it is where a headline was found, not
 *      who reported it.
 *   3. A post by a listed outlet's own Bluesky account → the outlet's tier.
 *   4. Any other certain error (wiki, social, a news outlet at tier 1, an
 *      aggregator named without a URL) → the best tier the table allows.
 *
 * The rows of casualties.json have a source by name and one tier: the same
 * table decides ("NDRRMA via Wikipedia" is a wiki's figure, tier 4).
 *
 * What the table only doubts (`warning`: an unlisted domain at tier 1, a think
 * tank at tier 2) is left alone, and nothing else is raised. Files are edited
 * token by token (`scripts/lib/json-splice.ts`). Translations need nothing:
 * the site takes tiers from the English file.
 *
 * Usage:
 *   npx tsx scripts/settle-source-tiers.ts [--tracker <slug>] [--dry-run] [--json] [--sample 20]
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AGGREGATOR_NAME_PATTERNS,
  blueskyDomainHandle,
  checkSourceTier,
  classifySource,
  hostOf,
  isAggregatorHost,
  majorOutletForHost,
  type SourceClassification,
  type Tier,
} from '../src/lib/source-tiers';
import { parseLocated, prop, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export type FixAction = 'resolved' | 'downgraded' | 'raised' | 'retiered';

export interface SourceLike {
  name?: unknown;
  url?: unknown;
  tier?: unknown;
  [k: string]: unknown;
}

export interface SourceFix {
  action: FixAction;
  next: { name?: string; url?: string; tier: Tier };
  rule: string;
}

export interface FixChange extends SourceFix {
  tracker: string;
  file: string;
  eventId: string;
  before: { name: string; url: string | null; tier: number };
}

// ── Offline resolution ──

/** Read a protobuf varint at `i`. */
function varint(b: Uint8Array, i: number): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  while (i < b.length && shift < 35) {
    const c = b[i++];
    value |= (c & 0x7f) << shift;
    if (!(c & 0x80)) return { value, next: i };
    shift += 7;
  }
  return null;
}

/**
 * The outlet URL of an aggregator link when it can be read from the link
 * itself, else null. Covers `google.com/url?q=…|url=…` and legacy Google News
 * article ids whose base64 payload is the URL (`08 13 22 <len> http…`).
 */
export function offlineResolve(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = hostOf(u.href);
  if (!host) return null;
  if (host === 'google.com' && u.pathname === '/url') {
    const target = u.searchParams.get('q') ?? u.searchParams.get('url');
    return target && /^https?:\/\//.test(target) ? target : null;
  }
  if (host === 'news.google.com') {
    const m = u.pathname.match(/\/articles\/([A-Za-z0-9_-]+)/);
    if (!m) return null;
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
    } catch {
      return null;
    }
    if (bytes[0] !== 0x08 || bytes[1] !== 0x13 || bytes[2] !== 0x22) return null;
    const len = varint(bytes, 3);
    if (!len) return null;
    const payload = Buffer.from(bytes.slice(len.next, len.next + len.value)).toString('latin1');
    return /^https?:\/\/[^\s]+$/.test(payload) ? payload : null;
  }
  return null;
}

// ── Tier decisions ──

/**
 * Tier for a source whose URL now points at the outlet. Where the table names
 * a fixed tier for the kind, use it; for an unlisted domain the table only
 * caps the tier at 2, so keep a weaker declared tier.
 */
export function tierForResolved(declared: number, c: SourceClassification): Tier {
  switch (c.kind) {
    case 'official':
      return 1;
    case 'major-outlet':
      return 2;
    case 'institutional':
      return 3;
    case 'aggregator':
    case 'social':
    case 'reference':
      return 4;
    default:
      return (declared >= 2 && declared <= 4 ? declared : 2) as Tier;
  }
}

/** A source name that only says where it was found ("Google News") becomes the outlet's. */
export function nameForResolved(name: string, resolvedUrl: string): string {
  if (!AGGREGATOR_NAME_PATTERNS.some((p) => p.test(name))) return name;
  const host = hostOf(resolvedUrl) ?? '';
  const outlet = majorOutletForHost(host);
  if (outlet) return outlet.name;
  const stripped = name
    .replace(/\(?\s*(?:via|through|on|from)?\s*(?:google news|yahoo(?: news| finance)?|msn|allafrica)\s*(?:\(aggregated\)|aggregated)?\s*\)?/gi, ' ')
    .replace(/\s*[/|,;–—-]\s*$/, '')
    .replace(/^\s*[/|,;–—-]\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return stripped.length > 2 ? stripped : host;
}

/** The tier the table gives a post by a listed outlet's own Bluesky account, or null for any other source. */
export function blueskyOutletTier(url: string): Tier | null {
  if (!blueskyDomainHandle(url)) return null;
  const c = classifySource({ url });
  return c.kind === 'social' ? null : c.bestTier;
}

/** The fix one source needs, or null when its tier is already defensible. */
export function fixSource(src: SourceLike): SourceFix | null {
  const tier = src.tier;
  if (tier !== 1 && tier !== 2 && tier !== 3 && tier !== 4) return null;
  const url = typeof src.url === 'string' ? src.url.trim() : '';
  const name = typeof src.name === 'string' ? src.name : '';
  const host = hostOf(url);

  if (host && isAggregatorHost(host)) {
    const target = offlineResolve(url);
    const targetHost = target ? hostOf(target) : null;
    if (target && targetHost && !isAggregatorHost(targetHost)) {
      const c = classifySource({ name, url: target });
      const nextTier = tierForResolved(tier, c);
      return {
        action: 'resolved',
        next: { name: nameForResolved(name, target), url: target, tier: nextTier },
        rule: `resolved ${host} → ${targetHost}; ${c.rule}`,
      };
    }
    const named = classifySource(src);
    if (named.kind !== 'aggregator') {
      if (tier > named.bestTier && named.kind === 'major-outlet') return { action: 'raised', next: { tier: named.bestTier }, rule: named.rule };
      if (tier === 4 && named.kind === 'unknown') return { action: 'raised', next: { tier: 3 }, rule: named.rule };
      return tier < named.bestTier ? { action: 'downgraded', next: { tier: named.bestTier }, rule: named.rule } : null;
    }
    if (tier === 4) return null;
    return { action: 'downgraded', next: { tier: 4 }, rule: `${host} is an aggregator and the link did not resolve to the outlet: tier 4` };
  }

  const outlet = blueskyOutletTier(url);
  if (outlet && tier > outlet) return { action: 'raised', next: { tier: outlet }, rule: `${blueskyDomainHandle(url)} is the outlet's own account` };

  const v = checkSourceTier(src);
  if (!v || v.severity !== 'error') return null;
  return { action: 'retiered', next: { tier: v.classification.bestTier }, rule: v.message };
}

// ── Files ──

export interface FilePlan {
  text: string;
  changes: FixChange[];
  /** False when the splice could not be proven and the file was re-serialised. */
  spliced: boolean;
}

function eventNodes(root: JsonNode, scope: 'events' | 'timeline'): JsonNode[] {
  if (root.kind !== 'array') return [];
  if (scope === 'events') return root.items.filter((n) => n.kind === 'object');
  const out: JsonNode[] = [];
  for (const era of root.items) {
    const evs = prop(era, 'events')?.value;
    if (evs?.kind === 'array') out.push(...evs.items.filter((n) => n.kind === 'object'));
  }
  return out;
}

function eventObjects(data: unknown, scope: 'events' | 'timeline'): Record<string, unknown>[] {
  if (!Array.isArray(data)) return [];
  if (scope === 'events') return data.filter((e) => e && typeof e === 'object');
  return data.flatMap((era) => (era && typeof era === 'object' && Array.isArray(era.events) ? era.events.filter((e: unknown) => e && typeof e === 'object') : []));
}

/** Plan the edits for one events partition or timeline file. Null when nothing changes. */
export function planFile(
  text: string,
  scope: 'events' | 'timeline',
  ctx: { tracker: string; file: string },
): FilePlan | null {
  const data = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  const objs = eventObjects(data, scope);
  const nodes = eventNodes(root, scope);
  if (objs.length !== nodes.length) throw new Error(`${ctx.file}: event count mismatch between parsers`);

  const edits: TextEdit[] = [];
  const changes: FixChange[] = [];
  objs.forEach((ev, i) => {
    const srcNode = prop(nodes[i], 'sources')?.value;
    if (!Array.isArray(ev.sources) || srcNode?.kind !== 'array') return;
    ev.sources.forEach((s: SourceLike, j: number) => {
      if (!s || typeof s !== 'object') return;
      const node = srcNode.items[j];
      const fix = fixSource(s);
      if (!fix || !node) return;
      changes.push({
        ...fix,
        tracker: ctx.tracker,
        file: ctx.file,
        eventId: String(ev.id ?? '?'),
        before: { name: typeof s.name === 'string' ? s.name : '', url: typeof s.url === 'string' ? s.url : null, tier: s.tier as number },
      });
      for (const key of ['name', 'url', 'tier'] as const) {
        const value = fix.next[key];
        if (value === undefined || value === s[key]) continue;
        const e = replaceValue(node, key, value);
        if (!e) throw new Error(`${ctx.file}: source of ${String(ev.id)} has no "${key}" to replace`);
        edits.push(e);
        s[key] = value;
      }
    });
  });
  if (changes.length === 0) return null;
  const out = spliceOrStringify(text, edits, data);
  return { text: out.text, changes, spliced: out.spliced };
}

/** Plan the edits for casualties.json: a figure taken from a wiki or an aggregator is tier 4, whoever they quote. */
export function planCasualties(text: string, ctx: { tracker: string; file: string }): FilePlan | null {
  const rows = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  if (!Array.isArray(rows) || root.kind !== 'array') return null;
  const edits: TextEdit[] = [];
  const changes: FixChange[] = [];
  rows.forEach((r: Record<string, unknown> | null, i) => {
    if (!r || typeof r.source !== 'string' || typeof r.tier !== 'number' || r.tier === 4) return;
    // "UN report; Wikipedia" also has the report: only a wiki that comes first, or that the figure came through, decides.
    const taken = r.source.match(/\bvia\s+(.+)$/i)?.[1] ?? r.source;
    const c = classifySource({ name: taken.split(/\s*[/;,]\s*/)[0] });
    if (c.kind !== 'reference') return;
    const e = replaceValue(root.items[i], 'tier', 4);
    if (!e) return;
    edits.push(e);
    changes.push({ action: 'retiered', next: { tier: 4 }, rule: c.rule, ...ctx, eventId: String(r.id ?? '?'), before: { name: r.source, url: null, tier: r.tier } });
    r.tier = 4;
  });
  if (!changes.length) return null;
  const out = spliceOrStringify(text, edits, rows);
  return { text: out.text, changes, spliced: out.spliced };
}

export interface RunResult {
  changes: FixChange[];
  files: number;
  reserialised: string[];
}

export function fixAll(opts: { trackersDir: string; tracker?: string; write: boolean }): RunResult {
  const result: RunResult = { changes: [], files: 0, reserialised: [] };
  for (const slug of readdirSync(opts.trackersDir).sort()) {
    if (opts.tracker && slug !== opts.tracker) continue;
    const dataDir = join(opts.trackersDir, slug, 'data');
    if (!existsSync(dataDir)) continue;
    const files: Array<{ path: string; rel: string; scope: 'events' | 'timeline' | 'casualties' }> = [];
    if (existsSync(join(dataDir, 'casualties.json'))) files.push({ path: join(dataDir, 'casualties.json'), rel: 'casualties.json', scope: 'casualties' });
    if (existsSync(join(dataDir, 'timeline.json'))) files.push({ path: join(dataDir, 'timeline.json'), rel: 'timeline.json', scope: 'timeline' });
    const evDir = join(dataDir, 'events');
    if (existsSync(evDir)) {
      for (const f of readdirSync(evDir).sort()) if (f.endsWith('.json')) files.push({ path: join(evDir, f), rel: `events/${f}`, scope: 'events' });
    }
    for (const f of files) {
      const text = readFileSync(f.path, 'utf8');
      let plan: FilePlan | null;
      try {
        plan = f.scope === 'casualties' ? planCasualties(text, { tracker: slug, file: f.rel }) : planFile(text, f.scope, { tracker: slug, file: f.rel });
      } catch (e) {
        console.warn(`[source-tiers] skipping ${slug}/${f.rel}: ${(e as Error).message}`);
        continue;
      }
      if (!plan) continue;
      result.files++;
      result.changes.push(...plan.changes);
      if (!plan.spliced) result.reserialised.push(`${slug}/${f.rel}`);
      if (opts.write) writeFileSync(f.path, plan.text);
    }
  }
  return result;
}

/** Deterministic sample: every n-th change, spread across actions. */
export function sampleChanges(changes: FixChange[], n: number): FixChange[] {
  if (changes.length <= n) return changes;
  const step = changes.length / n;
  return Array.from({ length: n }, (_, i) => changes[Math.floor(i * step)]);
}

function countBy<T>(items: T[], key: (t: T) => string): string {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' ');
}

const cell = (s: string) => s.replace(/\|/g, '\\|').slice(0, 90);

export function sampleTable(changes: FixChange[]): string {
  const rows = ['| # | Tracker / evento | Fuente (antes) | Tier | Acción | Regla |', '|---|---|---|---|---|---|'];
  changes.forEach((c, i) => {
    const src = `${c.before.name}${c.before.url ? ` <${hostOf(c.before.url) ?? c.before.url}>` : ''}`;
    const tier = `${c.before.tier} → ${c.next.tier}`;
    const action = c.action === 'resolved' ? `resolved → ${c.next.url}` : c.action;
    rows.push(`| ${i + 1} | ${cell(`${c.tracker} · ${c.eventId}`)} | ${cell(src)} | ${tier} | ${action} | ${cell(c.rule)} |`);
  });
  return rows.join('\n');
}

function main(argv: string[]): number {
  const write = !argv.includes('--dry-run');
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const trackersDir = resolve(arg('--dir') ?? join(ROOT, 'trackers'));
  if (!existsSync(trackersDir)) {
    console.error(`[source-tiers] ERROR: trackers directory not found: ${trackersDir}`);
    return 2;
  }
  const result = fixAll({ trackersDir, tracker: arg('--tracker'), write });

  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`[source-tiers] ${write ? 'wrote' : 'dry run:'} ${result.changes.length} source fixes in ${result.files} files`);
    if (result.changes.length) {
      console.log(`[source-tiers] by action: ${countBy(result.changes, (c) => c.action)}`);
      console.log(`[source-tiers] by tier:   ${countBy(result.changes, (c) => `${c.before.tier}->${c.next.tier}`)}`);
    }
    if (result.reserialised.length) console.log(`[source-tiers] WARNING: ${result.reserialised.length} files re-serialised (splice not provable): ${result.reserialised.slice(0, 5).join(', ')}`);
    const n = Number(arg('--sample') ?? 0);
    if (n > 0) console.log(`\n${sampleTable(sampleChanges(result.changes, n))}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
