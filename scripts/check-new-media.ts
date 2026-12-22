/**
 * check-new-media.ts — the write-time image gate.
 *
 * Probes every picture a run added (working tree vs --base, like
 * lint-new-events) with a GET of its first 64 KB (scripts/lib/image-probe.ts)
 * and writes what it learnt onto the media item:
 *   - a photo: `width`, `height`, `format`, `bytes` (its whole weight);
 *   - not a photo — a page or markup, SVG, a logo or avatar (by URL, or a
 *     square ≤ 256 px), smaller than 200×100, or an HTTP 4xx/5xx on two
 *     probes at least RETRY_GAP_MS apart: `suspect: true` + `suspectReason`.
 * A 401/403 (BBC ichef and Cloudflare-fronted CDNs refuse non-browser clients), a 429
 * or a timeout writes nothing. Nothing is ever deleted: usableMedia() hides
 * a suspect item, the link stays, and a human can drop the flag.
 *
 * Usage:
 *   npx tsx scripts/check-new-media.ts [--base HEAD] [--tracker slug] [--dry-run]
 *   npx tsx scripts/check-new-media.ts --homepage [--per-tracker 12]
 *       measure, for items written before the gate, the pictures the
 *       homepage chooses from (newest tier 1-2 events of every non-draft
 *       tracker), in order, until one is large enough for its cards
 *   npx tsx scripts/check-new-media.ts --since 2026-11-22
 *       weigh the pictures of the partitions since that day that were measured
 *       before the weight was recorded
 *   options: --budget-ms 180000 (stop probing after it), --concurrency 8,
 *            --json <file> (every verdict), --summary <file> (markdown)
 * Always exits 0 unless it could not run at all (exit 2): a picture is never
 * a reason to lose a data commit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { changedEventFiles, readAtRef, EVENT_FILE, GitError } from './lib/new-events';
import { probeImage, type ImageVerdict } from './lib/image-probe';
import { gateVerdict, isNewPicture, needsGate, pictureUrl, type GateVerdict } from './lib/media-gate';
import { eventFilesOf, loadMediaDoc, mediaOf, parseMediaDoc, setMediaFields, writeDocs, type LocatedMedia, type MediaDoc } from './lib/media-docs';
import { resolveEventDate } from '../src/lib/timeline-utils';
import { LARGE_CARD_MIN_WIDTH, largeEnough, thumbnailProblem, tooHeavy } from '../src/lib/media-utils';

export const RETRY_GAP_MS = 20_000;

interface Args {
  base: string;
  tracker?: string;
  dryRun: boolean;
  homepage: boolean;
  since?: string;
  perTracker: number;
  budgetMs: number;
  concurrency: number;
  json?: string;
  summary?: string;
}

function parseArgs(argv: string[]): Args {
  const val = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    base: val('--base') ?? 'HEAD',
    tracker: val('--tracker'),
    dryRun: argv.includes('--dry-run'),
    homepage: argv.includes('--homepage'),
    since: val('--since'),
    perTracker: Number(val('--per-tracker') ?? 12) || 12,
    budgetMs: Number(val('--budget-ms') ?? 180_000) || 180_000,
    concurrency: Number(val('--concurrency') ?? 8) || 8,
    json: val('--json'),
    summary: val('--summary'),
  };
}

/** Pictures the run added: every item of `current` absent from the same event at the base. */
export function newMediaOf(doc: MediaDoc, baseText: string | null): LocatedMedia[] {
  const baseByEvent = new Map<string, Set<string>>();
  if (baseText !== null) {
    try {
      for (const { ev } of parseMediaDoc(doc.file, baseText).events) {
        const set = baseByEvent.get(String(ev.id)) ?? new Set<string>();
        for (const m of ev.media ?? []) {
          const pic = m && typeof m === 'object' ? pictureUrl(m) : undefined;
          if (pic) set.add(pic);
        }
        baseByEvent.set(String(ev.id), set);
      }
    } catch {
      /* an unparseable base counts as empty: everything is new */
    }
  }
  return mediaOf(doc).filter((m) => {
    const pic = pictureUrl(m.item);
    return !!pic && isNewPicture(String(m.ev.id), pic, baseByEvent);
  });
}

/** Newest first: partitions by date, then the timeline; inside a file, last event first (as homepageTracker walks them). */
function newestFirst(docs: MediaDoc[]): Array<{ doc: MediaDoc; ev: MediaDoc['events'][number]['ev'] }> {
  const rank = (d: MediaDoc) => d.file.match(/(\d{4}-\d{2}-\d{2})\.json$/)?.[1] ?? '';
  const out: Array<{ doc: MediaDoc; ev: MediaDoc['events'][number]['ev'] }> = [];
  for (const doc of [...docs].sort((a, b) => rank(b).localeCompare(rank(a)))) {
    const evs = [...doc.events].reverse();
    // timeline.json mixes dates: order its events by their own date.
    if (!rank(doc)) evs.sort((a, b) => (resolveEventDate(String(b.ev.year ?? '')) ?? '').localeCompare(resolveEventDate(String(a.ev.year ?? '')) ?? ''));
    for (const { ev } of evs) out.push({ doc, ev });
  }
  return out;
}

/**
 * The pictures the homepage chooses from, in its order: usable thumbnails
 * of the newest events with a tier 1-2 source (src/lib/homepage-trackers.ts),
 * suspect ones left out, at most `limit`.
 */
export function homepageCandidates(docs: MediaDoc[], limit: number): LocatedMedia[] {
  const all = new Map<object, LocatedMedia>();
  for (const doc of docs) for (const m of mediaOf(doc)) all.set(m.item, m);
  const out: LocatedMedia[] = [];
  for (const { ev } of newestFirst(docs)) {
    if (out.length >= limit) break;
    if (!Array.isArray(ev.media) || !ev.media.length) continue;
    if (!(ev.sources ?? []).some((s) => typeof s?.tier === 'number' && s.tier <= 2)) continue;
    for (const item of ev.media) {
      const located = all.get(item);
      if (!located || item.suspect === true || !item.thumbnail || out.length >= limit) continue;
      if (thumbnailProblem(item.thumbnail, [item.url]) !== undefined) continue;
      out.push(located);
    }
  }
  return out;
}

/**
 * Measure a tracker's homepage candidates in order until one would be the
 * homepage's picture (largeEnough after measuring), so only the pictures the
 * choice depends on are probed and written. An HTTP error is probed again
 * RETRY_GAP_MS later before it counts.
 */
export async function measureUntilChosen(
  candidates: LocatedMedia[],
  probe: (url: string) => Promise<ImageVerdict>,
  sleep: (ms: number) => Promise<void>,
  deadline: number,
): Promise<{ rows: GateRow[]; chosen?: LocatedMedia }> {
  const rows: GateRow[] = [];
  for (const t of candidates) {
    const url = pictureUrl(t.item)!;
    const row = { file: t.doc.file, eventId: String(t.ev.id ?? ''), url };
    if (needsGate(t.item)) {
      if (Date.now() > deadline) {
        rows.push({ ...row, verdict: 'unknown', detail: 'not probed (time budget)' });
        break;
      }
      let v = gateVerdict(url);
      if (v.kind !== 'suspect') {
        const first = await probe(url);
        v = gateVerdict(url, first);
        if (v.kind === 'retry') {
          await sleep(RETRY_GAP_MS);
          v = gateVerdict(url, first, await probe(url));
        }
      }
      if (v.kind === 'ok' || v.kind === 'suspect') setMediaFields(t, v.fields);
      rows.push({ ...row, verdict: v.kind === 'retry' ? 'unknown' : v.kind, detail: v.kind === 'ok' ? `${v.fields.width ?? '?'}×${v.fields.height ?? '?'}` : v.kind === 'suspect' ? v.fields.suspectReason : v.reason });
      if (v.kind === 'suspect') continue;
    }
    if (largeEnough(t.item) && !tooHeavy(t.item, LARGE_CARD_MIN_WIDTH)) return { rows, chosen: t };
  }
  return { rows };
}

function trackerSlugs(root: string, only?: string): string[] {
  if (only) return [only];
  return fs.readdirSync(path.join(root, 'trackers')).filter((slug) => {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(root, 'trackers', slug, 'tracker.json'), 'utf8')) as { status?: string };
      return cfg.status !== 'draft';
    } catch {
      return false;
    }
  }).sort();
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>, deadline: number, now: () => number = Date.now): Promise<number> {
  let i = 0;
  let done = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length && now() < deadline) {
      const x = items[i++];
      await fn(x);
      done++;
    }
  }));
  return done;
}

export interface GateRow {
  file: string;
  eventId: string;
  url: string;
  verdict: GateVerdict['kind'];
  detail: string;
}

export async function runGate(
  targets: LocatedMedia[],
  opts: { budgetMs: number; concurrency: number; probe?: (url: string) => Promise<ImageVerdict>; sleep?: (ms: number) => Promise<void>; now?: () => number },
): Promise<{ rows: GateRow[]; changed: number; skippedForBudget: number }> {
  const probe = opts.probe ?? ((url: string) => probeImage(url));
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + opts.budgetMs;
  const first = new Map<LocatedMedia, { v?: ImageVerdict; at: number }>();
  const verdicts = new Map<LocatedMedia, GateVerdict>();

  // Pass 1. URL-only logos need no request.
  const toProbe: LocatedMedia[] = [];
  for (const t of targets) {
    const url = pictureUrl(t.item)!;
    const v = gateVerdict(url);
    if (v.kind === 'suspect') verdicts.set(t, v);
    else toProbe.push(t);
  }
  await pool(toProbe, opts.concurrency, async (t) => {
    const url = pictureUrl(t.item)!;
    const v = await probe(url);
    first.set(t, { v, at: now() });
    verdicts.set(t, gateVerdict(url, v));
  }, deadline, now);

  // Pass 2: an HTTP error counts only when it repeats RETRY_GAP_MS later.
  const retry = [...verdicts.entries()].filter(([, v]) => v.kind === 'retry').map(([t]) => t);
  if (retry.length) {
    const earliest = Math.min(...retry.map((t) => first.get(t)!.at));
    const wait = earliest + RETRY_GAP_MS - now();
    if (wait > 0 && now() + wait < deadline) await sleep(wait);
    await pool(retry, opts.concurrency, async (t) => {
      const url = pictureUrl(t.item)!;
      verdicts.set(t, gateVerdict(url, first.get(t)!.v, await probe(url)));
    }, deadline, now);
  }

  const rows: GateRow[] = [];
  let changed = 0;
  let skippedForBudget = 0;
  for (const t of targets) {
    const url = pictureUrl(t.item)!;
    const v = verdicts.get(t);
    const base = { file: t.doc.file, eventId: String(t.ev.id ?? ''), url };
    if (!v) {
      skippedForBudget++;
      rows.push({ ...base, verdict: 'unknown', detail: 'not probed (time budget)' });
      continue;
    }
    if (v.kind === 'ok' || v.kind === 'suspect') {
      if (setMediaFields(t, v.fields)) changed++;
      rows.push({ ...base, verdict: v.kind, detail: v.kind === 'ok' ? `${v.fields.width ?? '?'}×${v.fields.height ?? '?'} ${v.fields.format ?? ''}`.trim() : v.fields.suspectReason });
    } else {
      rows.push({ ...base, verdict: v.kind === 'retry' ? 'unknown' : v.kind, detail: v.kind === 'retry' ? `${v.reason} (no second probe in budget)` : v.reason });
    }
  }
  return { rows, changed, skippedForBudget };
}

export function summarise(rows: GateRow[], mode: string, written: string[]): string {
  const count = (k: string) => rows.filter((r) => r.verdict === k).length;
  const lines = [
    `### Image gate (${mode})`,
    '',
    `${rows.length} picture(s): ${count('ok')} measured, ${count('suspect')} marked suspect, ${count('unknown')} unknown. Files written: ${written.length}.`,
  ];
  const suspects = rows.filter((r) => r.verdict === 'suspect');
  if (suspects.length) {
    lines.push('', '| Event | Reason | Picture |', '|---|---|---|');
    for (const r of suspects.slice(0, 40)) lines.push(`| ${r.eventId} | ${r.detail} | ${r.url.slice(0, 100)} |`);
    if (suspects.length > 40) lines.push(`| … | ${suspects.length - 40} more | |`);
  }
  return lines.join('\n') + '\n';
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const docs: MediaDoc[] = [];
  let targets: LocatedMedia[] = [];

  if (args.homepage) {
    const deadline = Date.now() + args.budgetMs;
    const perTracker = trackerSlugs(root, args.tracker).map((slug) => {
      const tdocs = eventFilesOf(root, slug).map((f) => loadMediaDoc(root, f)).filter((d): d is MediaDoc => !!d);
      docs.push(...tdocs);
      return { slug, candidates: homepageCandidates(tdocs, args.perTracker) };
    });
    const rows: GateRow[] = [];
    const chosen: Array<{ slug: string; url?: string }> = [];
    await pool(perTracker, args.concurrency, async ({ slug, candidates }) => {
      const r = await measureUntilChosen(candidates, (u) => probeImage(u), (ms) => new Promise<void>((res) => setTimeout(res, ms)), deadline);
      rows.push(...r.rows);
      chosen.push({ slug, url: r.chosen ? pictureUrl(r.chosen.item) : undefined });
    }, Number.POSITIVE_INFINITY);
    const written = args.dryRun ? [] : writeDocs(root, docs);
    const summary = summarise(rows, 'homepage candidates', written) + `\nTrackers with a large-card picture: ${chosen.filter((c) => c.url).length} of ${chosen.length}.\n`;
    process.stdout.write(summary);
    if (args.summary) fs.appendFileSync(args.summary, summary);
    if (args.json) fs.writeFileSync(args.json, JSON.stringify({ rows, chosen: chosen.sort((a, b) => a.slug.localeCompare(b.slug)) }, null, 2) + '\n');
    return;
  } else if (args.since) {
    for (const slug of trackerSlugs(root, args.tracker)) {
      for (const file of eventFilesOf(root, slug)) {
        if ((file.match(/(\d{4}-\d{2}-\d{2})\.json$/)?.[1] ?? '') < args.since) continue;
        const doc = loadMediaDoc(root, file);
        if (!doc) continue;
        docs.push(doc);
        targets.push(...mediaOf(doc).filter((m) => typeof m.item.width === 'number' && needsGate(m.item, true)));
      }
    }
  } else {
    let files: string[];
    try {
      files = changedEventFiles(root, args.base);
    } catch (e) {
      if (e instanceof GitError) {
        console.error(`check-new-media: ${e.message}`);
        process.exit(2);
      }
      throw e;
    }
    if (args.tracker) files = files.filter((f) => f.match(EVENT_FILE)?.[1] === args.tracker);
    for (const file of files) {
      const doc = loadMediaDoc(root, file);
      if (!doc) continue;
      docs.push(doc);
      targets.push(...newMediaOf(doc, readAtRef(root, args.base, file)).filter((m) => needsGate(m.item)));
    }
  }
  // One verdict per item even when two events share it.
  targets = [...new Set(targets)];

  const { rows, changed, skippedForBudget } = await runGate(targets, { budgetMs: args.budgetMs, concurrency: args.concurrency });
  const written = args.dryRun ? [] : writeDocs(root, docs);
  const mode = args.since ? `partitions since ${args.since}` : `new since ${args.base}`;
  const summary = summarise(rows, mode, written);
  process.stdout.write(summary);
  if (skippedForBudget) console.log(`::warning::check-new-media: ${skippedForBudget} picture(s) not probed within the ${args.budgetMs} ms budget`);
  if (args.dryRun) console.log(`(dry run: ${changed} item(s) would change)`);
  if (args.summary) fs.appendFileSync(args.summary, summary);
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(rows, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`check-new-media: ${(e as Error).stack ?? e}`);
    process.exit(2);
  });
}
