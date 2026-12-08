#!/usr/bin/env npx tsx
/**
 * check-thumbnails.ts — report media thumbnails that are not images.
 *
 * Walks every tracker's event partitions and timeline and classifies each
 * `media[].thumbnail` with the same rule the site uses to hide it
 * (`thumbnailProblem` in src/lib/media-utils.ts): the article URL itself,
 * a document extension (.html, .ece, .pdf, /amp), a page-only host (Google
 * News, Wikipedia articles, YouTube watch pages). With `--head` it also GETs
 * the first bytes of a sample of the rest and reports those that are not an
 * image or are smaller than MIN_WIDTH×MIN_HEIGHT (scripts/lib/image-probe.ts).
 *
 * Report only: it never edits data. The site already ignores these
 * thumbnails; `npm run backfill-media` replaces them when the article has a
 * real og:image. Exits 0 unless `--strict` is given and something was found.
 *
 * Usage:
 *   npx tsx scripts/check-thumbnails.ts                    # summary
 *   npx tsx scripts/check-thumbnails.ts --tracker iran-conflict --list
 *   npx tsx scripts/check-thumbnails.ts --json > report.json
 *   npx tsx scripts/check-thumbnails.ts --head --head-limit 200
 *   npx tsx scripts/check-thumbnails.ts --strict           # exit 1 if any
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { thumbnailProblem, sizedThumbnail, SMALL_THUMB_WIDTH, type ThumbnailProblem } from '../src/lib/media-utils.js';

export interface ThumbnailFinding {
  tracker: string;
  file: string;
  eventId: string;
  thumbnail: string;
  problem: ThumbnailProblem | string;
}

export interface ThumbnailReport {
  scanned: number;
  bad: number;
  byProblem: Record<string, number>;
  byTracker: Record<string, number>;
  /** Thumbnails on a CDN that sizedThumbnail can shrink for small surfaces. */
  resizable: number;
  findings: ThumbnailFinding[];
}

interface MediaLike { url?: unknown; thumbnail?: unknown }
interface EventLike { id?: unknown; media?: unknown; sources?: unknown }

function eventsOf(root: unknown, isTimeline: boolean): EventLike[] {
  if (!Array.isArray(root)) return [];
  if (!isTimeline) return root.filter((e): e is EventLike => !!e && typeof e === 'object');
  const out: EventLike[] = [];
  for (const era of root) {
    const evs = (era as { events?: unknown })?.events;
    if (Array.isArray(evs)) for (const e of evs) if (e && typeof e === 'object') out.push(e as EventLike);
  }
  return out;
}

function sourceUrls(ev: EventLike): string[] {
  if (!Array.isArray(ev.sources)) return [];
  return ev.sources
    .map((s) => (s && typeof s === 'object' ? (s as { url?: unknown }).url : undefined))
    .filter((u): u is string => typeof u === 'string');
}

/** Classify the thumbnails of a set of events. Pure; the CLI feeds it files. */
export function scanEvents(
  events: EventLike[],
  where: { tracker: string; file: string },
  report: ThumbnailReport,
  onGood?: (thumbnail: string, finding: Omit<ThumbnailFinding, 'problem'>) => void,
): void {
  for (const ev of events) {
    if (!Array.isArray(ev.media)) continue;
    const srcs = sourceUrls(ev);
    for (const raw of ev.media as MediaLike[]) {
      if (!raw || typeof raw.thumbnail !== 'string' || !raw.thumbnail) continue;
      report.scanned++;
      const thumb = raw.thumbnail;
      const pageUrls = [typeof raw.url === 'string' ? raw.url : undefined, ...srcs];
      const problem = thumbnailProblem(thumb, pageUrls);
      const base = { tracker: where.tracker, file: where.file, eventId: String(ev.id ?? '?'), thumbnail: thumb };
      if (problem) {
        addFinding(report, { ...base, problem });
      } else {
        if (sizedThumbnail(thumb, SMALL_THUMB_WIDTH) !== thumb) report.resizable++;
        onGood?.(thumb, base);
      }
    }
  }
}

export function emptyReport(): ThumbnailReport {
  return { scanned: 0, bad: 0, byProblem: {}, byTracker: {}, resizable: 0, findings: [] };
}

export function addFinding(report: ThumbnailReport, f: ThumbnailFinding): void {
  report.bad++;
  const key = f.problem.split(':')[0];
  report.byProblem[key] = (report.byProblem[key] ?? 0) + 1;
  report.byTracker[f.tracker] = (report.byTracker[f.tracker] ?? 0) + 1;
  report.findings.push(f);
}

function readJson(p: string): unknown {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return undefined; }
}

export function scanTrackers(trackersDir: string, only?: string | null, onGood?: Parameters<typeof scanEvents>[3]): ThumbnailReport {
  const report = emptyReport();
  const slugs = fs.readdirSync(trackersDir).filter((s) => !only || s === only).sort();
  for (const slug of slugs) {
    const dataDir = path.join(trackersDir, slug, 'data');
    if (!fs.existsSync(dataDir)) continue;
    const eventsDir = path.join(dataDir, 'events');
    if (fs.existsSync(eventsDir)) {
      for (const f of fs.readdirSync(eventsDir).filter((n) => n.endsWith('.json')).sort()) {
        scanEvents(eventsOf(readJson(path.join(eventsDir, f)), false), { tracker: slug, file: `events/${f}` }, report, onGood);
      }
    }
    const timeline = path.join(dataDir, 'timeline.json');
    if (fs.existsSync(timeline)) {
      scanEvents(eventsOf(readJson(timeline), true), { tracker: slug, file: 'timeline.json' }, report, onGood);
    }
  }
  return report;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string) => args.includes(name);
  const value = (name: string) => { const i = args.indexOf(name); return i !== -1 ? args[i + 1] : undefined; };
  const tracker = value('--tracker') ?? null;
  const headLimit = Number(value('--head-limit') ?? 100);
  const trackersDir = path.resolve('trackers');

  const good: Omit<ThumbnailFinding, 'problem'>[] = [];
  const report = scanTrackers(trackersDir, tracker, (_t, f) => good.push(f));

  if (flag('--head')) {
    const { probeImage } = await import('./lib/image-probe.js');
    // Newest first: recent partitions are what visitors see.
    const sample = good.sort((a, b) => b.file.localeCompare(a.file)).slice(0, headLimit);
    const CONCURRENCY = 8;
    let next = 0;
    let probed = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (next < sample.length) {
        const item = sample[next++];
        const verdict = await probeImage(item.thumbnail);
        probed++;
        // A network failure here says nothing about the URL; only definite answers count.
        if (!verdict.ok && !verdict.reason?.startsWith('unreachable')) {
          addFinding(report, { ...item, problem: `probe:${verdict.reason}` });
        }
      }
    }));
    console.error(`HEAD/GET probed ${probed} of ${good.length} URL-clean thumbnails`);
  }

  if (flag('--json')) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    const pct = report.scanned ? ((100 * report.bad) / report.scanned).toFixed(1) : '0.0';
    console.log(`Thumbnails scanned: ${report.scanned}`);
    console.log(`Not an image:       ${report.bad} (${pct}%)`);
    for (const [k, n] of Object.entries(report.byProblem).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(18)} ${n}`);
    console.log(`Resizable for small surfaces (${SMALL_THUMB_WIDTH}px): ${report.resizable}`);
    const top = Object.entries(report.byTracker).sort((a, b) => b[1] - a[1]).slice(0, 15);
    if (top.length) {
      console.log('Trackers with most bad thumbnails:');
      for (const [slug, n] of top) console.log(`  ${String(n).padStart(5)}  ${slug}`);
    }
    if (flag('--list')) {
      for (const f of report.findings) console.log(`${f.tracker}/${f.file}\t${f.eventId}\t${f.problem}\t${f.thumbnail}`);
    }
  }

  if (flag('--strict') && report.bad > 0) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('check-thumbnails failed:', err);
    process.exit(1);
  });
}
