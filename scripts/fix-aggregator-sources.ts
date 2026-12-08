#!/usr/bin/env tsx
/**
 * fix-aggregator-sources.ts — bring every event source's tier in line with the
 * fixed table in `src/lib/source-tiers.ts` (review item E4-04).
 *
 * `scripts/check-source-tiers.ts` reports ~2,100 certain errors on the corpus:
 * Google News / Yahoo / AllAfrica links at tier 1-3, Wikipedia at tier 2-3,
 * news outlets at tier 1. This is the one-off (re-runnable) fix:
 *
 *   1. Aggregator URL → try to resolve it to the outlet's own URL. Offline
 *      only: `google.com/url?q=` redirects and legacy Google News ids that
 *      embed the URL are decoded; anything else is looked up in the
 *      resolution cache (`--resolutions`, gitignored), which any resolver may
 *      fill with `{ "<aggregator url>": "<outlet url>" }`. A resolved source
 *      gets the outlet URL and the tier the table gives that domain.
 *   2. Aggregator URL that does not resolve → tier 4. The table says an
 *      aggregator link is where a headline was found, not who reported it.
 *   3. Any other certain error (wiki, social, a news outlet at tier 1, an
 *      aggregator named without a URL) → the best tier the table allows.
 *
 * Allowlist gaps (`warning` severity: an unlisted domain at tier 1, a think
 * tank at tier 2) are left alone: the table is not certain about them.
 * Under-claiming is never changed.
 *
 * Current-format Google News ids (`CBMi…` decoding to `AU_yqL…`) are opaque:
 * the outlet URL is only available from Google's own page scripts, so they are
 * not resolved here and fall under rule 2. Their URLs are listed in the cache
 * file's `unresolved` section so a later resolver knows what to look up.
 *
 * Files are edited in place token by token (`scripts/lib/json-splice.ts`), so
 * the diff shows only the changed values whatever the file's layout.
 *
 * Usage:
 *   npx tsx scripts/fix-aggregator-sources.ts --dry-run [--tracker <slug>] [--json] [--sample 20]
 *   npx tsx scripts/fix-aggregator-sources.ts            # write
 *   options: --resolutions <path> (default scripts/state/aggregator-resolutions.json)
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AGGREGATOR_NAME_PATTERNS,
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
const DEFAULT_RESOLUTIONS = join(ROOT, 'scripts', 'state', 'aggregator-resolutions.json');

export type FixAction = 'resolved' | 'downgraded' | 'retiered';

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

/** The fix one source needs, or null when its tier is already defensible. */
export function fixSource(src: SourceLike, resolutions: ReadonlyMap<string, string>): SourceFix | null {
  const tier = src.tier;
  if (tier !== 1 && tier !== 2 && tier !== 3 && tier !== 4) return null;
  const url = typeof src.url === 'string' ? src.url.trim() : '';
  const name = typeof src.name === 'string' ? src.name : '';
  const host = hostOf(url);

  if (host && isAggregatorHost(host)) {
    const target = offlineResolve(url) ?? resolutions.get(url) ?? null;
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
    if (tier === 4) return null;
    return { action: 'downgraded', next: { tier: 4 }, rule: `${host} is an aggregator and the link did not resolve to the outlet: tier 4` };
  }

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
  ctx: { tracker: string; file: string; resolutions: ReadonlyMap<string, string> },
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
      const fix = fixSource(s, ctx.resolutions);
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

export interface RunResult {
  changes: FixChange[];
  files: number;
  reserialised: string[];
  unresolved: string[];
}

export function loadResolutions(path: string): Map<string, string> {
  if (!existsSync(path)) return new Map();
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { resolved?: Record<string, unknown> };
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(raw.resolved ?? {})) if (typeof v === 'string' && /^https?:\/\//.test(v)) out.set(k, v);
  return out;
}

export function fixAll(opts: { trackersDir: string; tracker?: string; write: boolean; resolutions: ReadonlyMap<string, string> }): RunResult {
  const result: RunResult = { changes: [], files: 0, reserialised: [], unresolved: [] };
  for (const slug of readdirSync(opts.trackersDir).sort()) {
    if (opts.tracker && slug !== opts.tracker) continue;
    const dataDir = join(opts.trackersDir, slug, 'data');
    if (!existsSync(dataDir)) continue;
    const files: Array<{ path: string; rel: string; scope: 'events' | 'timeline' }> = [];
    if (existsSync(join(dataDir, 'timeline.json'))) files.push({ path: join(dataDir, 'timeline.json'), rel: 'timeline.json', scope: 'timeline' });
    const evDir = join(dataDir, 'events');
    if (existsSync(evDir)) {
      for (const f of readdirSync(evDir).sort()) if (f.endsWith('.json')) files.push({ path: join(evDir, f), rel: `events/${f}`, scope: 'events' });
    }
    for (const f of files) {
      const text = readFileSync(f.path, 'utf8');
      let plan: FilePlan | null;
      try {
        plan = planFile(text, f.scope, { tracker: slug, file: f.rel, resolutions: opts.resolutions });
      } catch (e) {
        console.warn(`[fix-sources] skipping ${slug}/${f.rel}: ${(e as Error).message}`);
        continue;
      }
      if (!plan) continue;
      result.files++;
      result.changes.push(...plan.changes);
      if (!plan.spliced) result.reserialised.push(`${slug}/${f.rel}`);
      for (const c of plan.changes) if (c.action === 'downgraded' && c.before.url) result.unresolved.push(c.before.url);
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
    console.error(`[fix-sources] ERROR: trackers directory not found: ${trackersDir}`);
    return 2;
  }
  const resolutionsPath = resolve(arg('--resolutions') ?? DEFAULT_RESOLUTIONS);
  const resolutions = loadResolutions(resolutionsPath);
  const result = fixAll({ trackersDir, tracker: arg('--tracker'), write, resolutions });

  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`[fix-sources] ${write ? 'wrote' : 'dry run:'} ${result.changes.length} source fixes in ${result.files} files (${resolutions.size} cached resolutions loaded)`);
    if (result.changes.length) {
      console.log(`[fix-sources] by action: ${countBy(result.changes, (c) => c.action)}`);
      console.log(`[fix-sources] by tier:   ${countBy(result.changes, (c) => `${c.before.tier}->${c.next.tier}`)}`);
    }
    if (result.reserialised.length) console.log(`[fix-sources] WARNING: ${result.reserialised.length} files re-serialised (splice not provable): ${result.reserialised.slice(0, 5).join(', ')}`);
    const n = Number(arg('--sample') ?? 0);
    if (n > 0) console.log(`\n${sampleTable(sampleChanges(result.changes, n))}\n`);
  }

  // Remember what could not be resolved, so a resolver run elsewhere knows
  // what to look up; keep any resolutions already recorded.
  if (write) {
    const prev = existsSync(resolutionsPath) ? (JSON.parse(readFileSync(resolutionsPath, 'utf8')) as Record<string, unknown>) : {};
    mkdirSync(dirname(resolutionsPath), { recursive: true });
    writeFileSync(
      resolutionsPath,
      JSON.stringify(
        {
          note: 'Gitignored cache for scripts/fix-aggregator-sources.ts. Add "<aggregator url>": "<outlet url>" pairs under "resolved" and re-run the script.',
          resolved: (prev.resolved as Record<string, string>) ?? {},
          unresolved: [...new Set([...((prev.unresolved as string[]) ?? []), ...result.unresolved])].sort(),
        },
        null,
        2,
      ) + '\n',
    );
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
