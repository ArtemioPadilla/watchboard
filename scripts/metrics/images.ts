/**
 * images.ts — measure the photos the deployed map's cards show and write
 * public/_metrics/images.json (only writer; rules in images-core.ts).
 *
 * Usage:
 *   npx tsx scripts/metrics/images.ts [--site https://watchboard.dev/map/] [--html saved.html]
 *       [--photos photos.json] [--out public/_metrics/images.json] [--dry-run]
 * --photos reads a JSON array of {slug, url} instead of a page (to measure a
 * local build's choices). Exit 1 when the page cannot be read or shows no
 * photo (a map without photos is a broken page, not a healthy one);
 * the previous file is then left as it was. The cards left the home page for
 * /map/ on 2026-12-25; the file keeps its series.
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { probeImage, type ImageVerdict } from '../lib/image-probe';
import { buildImagesFile, homepagePhotosFromHtml, photoStatus, type HomepagePhoto, type ImagesFile, type PhotoRow } from './images-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RETRY_GAP_MS = 20_000;
const CONCURRENCY = 8;

function arg(argv: string[], k: string): string | undefined {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

export async function measurePhotos(photos: HomepagePhoto[], probe: (url: string) => Promise<ImageVerdict> = (u) => probeImage(u), sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<PhotoRow[]> {
  const first = new Map<HomepagePhoto, ImageVerdict | undefined>();
  const rows = new Map<HomepagePhoto, PhotoRow>();
  await pool(photos, CONCURRENCY, async (p) => {
    const v = photoStatus(p.url).status === 'logo' ? undefined : await probe(p.url);
    first.set(p, v);
    rows.set(p, { ...p, ...photoStatus(p.url, v) });
  });
  const retry = photos.filter((p) => /not re-probed/.test(rows.get(p)!.detail));
  if (retry.length) {
    await sleep(RETRY_GAP_MS);
    await pool(retry, CONCURRENCY, async (p) => {
      rows.set(p, { ...p, ...photoStatus(p.url, first.get(p), await probe(p.url)) });
    });
  }
  return photos.map((p) => rows.get(p)!);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const site = arg(argv, '--site') ?? 'https://watchboard.dev/map/';
  const out = resolve(ROOT, arg(argv, '--out') ?? 'public/_metrics/images.json');
  let photos: HomepagePhoto[];
  const photosFile = arg(argv, '--photos');
  const htmlFile = arg(argv, '--html');
  if (photosFile) {
    photos = JSON.parse(readFileSync(photosFile, 'utf8')) as HomepagePhoto[];
  } else {
    let html: string;
    if (htmlFile) html = readFileSync(htmlFile, 'utf8');
    else {
      const res = await fetch(site, { headers: { 'User-Agent': 'Watchboard metrics (images)' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${site}: HTTP ${res.status}`);
      html = await res.text();
    }
    photos = homepagePhotosFromHtml(html);
  }
  if (!photos.length) throw new Error('no topic photo found: the map page or its CommandCenter props changed');

  const rows = await measurePhotos(photos);
  const prev = existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as ImagesFile) : null;
  const file = buildImagesFile(prev, rows, new Date().toISOString(), site);
  const l = file.latest;
  const lines = [
    '### Homepage photos',
    '',
    `${l.total} photos: ${l.ok} ok, ${l.small} narrower than the card, ${l.logo} logo/avatar, ${l.broken} broken, ${l.unknown} unknown — failing ${(l.failingShare * 100).toFixed(1)} %.`,
    '',
    ...[...l.failing, ...l.smallPhotos].map((r) => `- ${r.status} · ${r.slug} · ${r.detail} · ${r.url}`),
  ];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  if (argv.includes('--dry-run')) return;
  writeFileSync(out, JSON.stringify(file, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`::error::images metric: ${(e as Error).message}`);
    process.exit(1);
  });
}
