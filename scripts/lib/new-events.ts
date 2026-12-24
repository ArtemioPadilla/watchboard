/**
 * new-events.ts — which events did this run add, and what do we know about
 * their sources? The I/O half of `scripts/lint-new-events.ts`; the rules are
 * in `event-lint.ts`.
 *
 * "Added" means: present in the working tree (staged or not, tracked or not)
 * and absent, by id, from the same file at the base ref. That is the state
 * of the nightly finalize after it applies the matrix artifacts and runs
 * `git add trackers/`, and of a local checkout after `npm run update-data`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeUrl, toEventRef, type EventRef, type SourceText } from './event-lint';
import { hostOf, isAggregatorHost } from '../../src/lib/source-tiers';

export const EVENT_FILE = /^trackers\/([^/]+)\/data\/(events\/(\d{4}-\d{2}-\d{2})\.json|timeline\.json)$/;

export class GitError extends Error {}

function git(root: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new GitError(`git ${args[0]} could not run: ${r.error.message}`);
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Throws when `ref` is not a commit: a typo must not read as "no new events". */
export function assertRef(root: string, ref: string): void {
  const r = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (r.status !== 0) throw new GitError(`base ref "${ref}" is not a commit in ${root}`);
}

/** Event files (partitions and timeline.json) that differ from `ref`, including untracked ones. */
export function changedEventFiles(root: string, ref: string, opts: { deleted?: boolean } = {}): string[] {
  assertRef(root, ref);
  const diff = git(root, ['diff', '--name-only', '-z', '--no-renames', ref, '--', 'trackers']);
  if (diff.status !== 0) throw new GitError(`git diff failed: ${diff.stderr.trim()}`);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', 'trackers']);
  if (untracked.status !== 0) throw new GitError(`git ls-files failed: ${untracked.stderr.trim()}`);
  const all = [...diff.stdout.split('\0'), ...untracked.stdout.split('\0')].filter(Boolean);
  return [...new Set(all)].filter((f) => EVENT_FILE.test(f) && (opts.deleted || existsSync(join(root, f)))).sort();
}

/** File content at `ref`, or null when the file did not exist there. */
export function readAtRef(root: string, ref: string, path: string): string | null {
  const r = git(root, ['show', `${ref}:${path}`]);
  return r.status === 0 ? r.stdout : null;
}

export interface RawEvent {
  event: Record<string, unknown>;
  /** Repo-relative path. */
  file: string;
  partitionDate: string | null;
}

/** Events of one events/timeline file's parsed JSON. Throws on a shape that is not an array. */
export function eventsOfFile(parsed: unknown, file: string): RawEvent[] {
  if (!Array.isArray(parsed)) throw new Error(`${file}: expected a JSON array`);
  const m = file.match(EVENT_FILE);
  const partitionDate = m?.[3] ?? null;
  const out: RawEvent[] = [];
  if (partitionDate) {
    for (const ev of parsed) if (ev && typeof ev === 'object') out.push({ event: ev as Record<string, unknown>, file, partitionDate });
    return out;
  }
  for (const era of parsed) {
    const events = (era as { events?: unknown })?.events;
    if (!Array.isArray(events)) continue;
    for (const ev of events) if (ev && typeof ev === 'object') out.push({ event: ev as Record<string, unknown>, file, partitionDate: null });
  }
  return out;
}

/** Ids present in `current` and absent from `base` (an unparseable base counts as empty). */
export function newEventIds(baseContent: string | null, file: string, current: RawEvent[]): Set<string> {
  let baseIds = new Set<string>();
  if (baseContent !== null) {
    try {
      baseIds = new Set(eventsOfFile(JSON.parse(baseContent), file).map((e) => String(e.event.id)));
    } catch {
      baseIds = new Set();
    }
  }
  return new Set(current.map((e) => String(e.event.id)).filter((id) => !baseIds.has(id)));
}

export interface TrackerCorpus {
  slug: string;
  temporal: 'live' | 'historical';
  events: RawEvent[];
  /** Files under this tracker that failed to parse, with the reason. */
  invalid: Array<{ file: string; reason: string }>;
}

export function loadTrackerCorpus(root: string, slug: string): TrackerCorpus {
  const base = `trackers/${slug}`;
  let temporal: TrackerCorpus['temporal'] = 'live';
  try {
    const cfg = JSON.parse(readFileSync(join(root, base, 'tracker.json'), 'utf8')) as { temporal?: unknown };
    if (cfg.temporal === 'historical') temporal = 'historical';
  } catch {
    /* tracker.json problems are the schema validator's job; default to live (the stricter rules) */
  }
  const corpus: TrackerCorpus = { slug, temporal, events: [], invalid: [] };
  const files: string[] = [];
  if (existsSync(join(root, base, 'data', 'timeline.json'))) files.push(`${base}/data/timeline.json`);
  const evDir = join(root, base, 'data', 'events');
  if (existsSync(evDir)) {
    for (const f of readdirSync(evDir).sort()) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) files.push(`${base}/data/events/${f}`);
  }
  for (const file of files) {
    try {
      corpus.events.push(...eventsOfFile(JSON.parse(readFileSync(join(root, file), 'utf8')), file));
    } catch (e) {
      corpus.invalid.push({ file, reason: (e as Error).message });
    }
  }
  return corpus;
}

/** EventRefs for a corpus, ordered by (date, file, position) and numbered. */
export function corpusRefs(corpus: TrackerCorpus, isNew: (e: RawEvent) => boolean): Array<{ raw: RawEvent; ref: EventRef }> {
  const rows = corpus.events.map((raw, i) => ({ raw, i, ref: toEventRef(raw.event, corpus.slug, raw.file, raw.partitionDate, isNew(raw)) }));
  rows.sort((a, b) => {
    const da = a.ref.date ?? '0000-00-00';
    const db = b.ref.date ?? '0000-00-00';
    if (da !== db) return da < db ? -1 : 1;
    if (a.raw.file !== b.raw.file) return a.raw.file < b.raw.file ? -1 : 1;
    return a.i - b.i;
  });
  rows.forEach((r, order) => (r.ref.order = order));
  return rows.map(({ raw, ref }) => ({ raw, ref }));
}

/**
 * Feed headlines the hourly scan saw, keyed by normalised URL. This is the
 * one offline copy of "what the source said" the repo keeps: an event built
 * from a feed item can have its title's figures checked against that item's
 * headline without a network call.
 */
export function loadTriageTexts(root: string): Map<string, SourceText> {
  const out = new Map<string, SourceText>();
  const dir = join(root, 'public', '_hourly');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    if (!/^triage-log(-\d{4}-W\d{2})?\.json$/.test(f)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    const entries = Array.isArray(parsed) ? parsed : (parsed as { entries?: unknown })?.entries;
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      const c = (e as { candidate?: { url?: unknown; title?: unknown } })?.candidate;
      const key = normalizeUrl(c?.url);
      if (key && typeof c?.title === 'string') out.set(key, { title: c.title, origin: 'triage-log' });
    }
  }
  return out;
}

// ── --fetch (opt-in network) ──

export type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string>; redirect: 'follow' }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

/** `article:published_time`, JSON-LD `datePublished` or `<time datetime>` → YYYY-MM-DD. */
export function extractPublishedDate(html: string): string | null {
  const patterns = [
    /<meta[^>]+(?:property|name)=["'](?:article:published_time|og:article:published_time|datePublished|pubdate|publishdate|sailthru\.date|parsely-pub-date)["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:article:published_time|og:article:published_time|datePublished)["']/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (!m) continue;
    const d = new Date(m[1]);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
}

/** Visible text of an HTML page, roughly: scripts, styles and tags removed, whitespace collapsed. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300_000);
}

export interface FetchStats {
  attempted: number;
  fetched: number;
  failed: number;
  skipped: number;
}

/**
 * Fetch source pages of the given events (non-aggregator URLs only; a Google
 * News redirect does not resolve without a browser). Failures are counted,
 * never turned into lint issues: an unreachable page proves nothing about the
 * event.
 */
export async function fetchSourceTexts(
  urls: string[],
  opts: { fetchImpl: FetchLike; timeoutMs?: number; concurrency?: number; budgetMs?: number; now?: () => number },
): Promise<{ texts: Map<string, SourceText>; stats: FetchStats }> {
  const texts = new Map<string, SourceText>();
  const stats: FetchStats = { attempted: 0, fetched: 0, failed: 0, skipped: 0 };
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? 120_000);
  const queue = [...new Set(urls)].filter((u) => {
    const h = hostOf(u);
    if (!h || isAggregatorHost(h)) {
      stats.skipped++;
      return false;
    }
    return true;
  });
  const worker = async () => {
    for (;;) {
      const url = queue.shift();
      if (!url) return;
      if (now() > deadline) {
        stats.skipped++;
        continue;
      }
      stats.attempted++;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
      try {
        const res = await opts.fetchImpl(url, {
          signal: ctrl.signal,
          redirect: 'follow',
          headers: { 'user-agent': 'Mozilla/5.0 (compatible; watchboard-event-lint)', accept: 'text/html' },
        });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || !/html/i.test(type)) {
          stats.failed++;
          continue;
        }
        const html = await res.text();
        const key = normalizeUrl(url);
        if (key) texts.set(key, { text: htmlToText(html), publishedAt: extractPublishedDate(html) ?? undefined, origin: 'fetch' });
        stats.fetched++;
      } catch {
        stats.failed++;
      } finally {
        clearTimeout(timer);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return { texts, stats };
}
