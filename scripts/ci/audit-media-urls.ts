/**
 * Nightly diagnostic: how many events carry media, how many of the addresses
 * still answer, and how many sources have a link. It reads, prints and never
 * fails the job.
 *
 *   npx tsx scripts/ci/audit-media-urls.ts [--budget-s 300]
 *
 * It runs LAST in the finalize job, after the metrics and the social queue are
 * on main. On 2026-12-23 it ran before them, the job stopped answering in the
 * middle of it and GitHub cut everything at the 45-minute limit: no metrics,
 * no queue, no alert. Two limits of its own keep it from holding anything:
 * every request ends at `REQUEST_MS` whatever the server does (the `timeout`
 * of node's http only counts silence, so a server sending a byte now and then
 * could keep one open for ever), and the whole pass ends at the budget even
 * with requests still open.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const REQUEST_MS = 5_000;
export const BUDGET_MS = 5 * 60_000;
const CONCURRENCY = 24;

const IMAGE_EXTENSIONS = /\.(jpg|jpeg|png|webp|gif|svg|avif)(\?|$)/i;
const IMAGE_CDNS = [
  'dims.apnews.com', 'd3i6fh83elv35t.cloudfront.net', 'ichef.bbci.co.uk', 'static01.nyt.com', 'cdn.cnn.com', 'img.reuters.com',
  's.yimg.com', 'i.guim.co.uk', 'media.npr.org', 'image.cnbcfm.com', 'cloudfront-us-east-2.images.arcpublishing.com',
];

export function looksLikeImage(url: string): boolean {
  if (IMAGE_EXTENSIONS.test(url)) return true;
  try {
    const host = new URL(url).hostname;
    return IMAGE_CDNS.some((cdn) => host.includes(cdn));
  } catch {
    return false;
  }
}

export interface MediaUrl { slug: string; event: string; url: string }
export interface Inventory {
  events: number;
  withMedia: number;
  thumbnails: number;
  noThumbnail: number;
  imageLike: number;
  sources: number;
  sourcesWithUrl: number;
  urls: MediaUrl[];
}

interface RawEvent { id?: string; media?: { type?: string; url?: string; thumbnail?: string }[]; sources?: { url?: string }[] }

export function inventory(trackersDir: string): Inventory {
  const inv: Inventory = { events: 0, withMedia: 0, thumbnails: 0, noThumbnail: 0, imageLike: 0, sources: 0, sourcesWithUrl: 0, urls: [] };
  for (const slug of readdirSync(trackersDir)) {
    const dir = join(trackersDir, slug, 'data', 'events');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      let events: RawEvent[];
      try { events = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
      if (!Array.isArray(events)) continue;
      for (const ev of events) {
        inv.events++;
        for (const s of ev.sources ?? []) {
          inv.sources++;
          if (s.url) inv.sourcesWithUrl++;
        }
        if (!Array.isArray(ev.media) || ev.media.length === 0) continue;
        inv.withMedia++;
        for (const m of ev.media) {
          if (m.thumbnail) {
            inv.thumbnails++;
            if (looksLikeImage(m.thumbnail)) inv.imageLike++;
            inv.urls.push({ slug, event: ev.id ?? '?', url: m.thumbnail });
          } else {
            inv.noThumbnail++;
            if (m.url && m.type === 'image') inv.urls.push({ slug, event: ev.id ?? '?', url: m.url });
          }
        }
      }
    }
  }
  return inv;
}

/** The status of a HEAD, 0 for no answer in time. Never later than `ms`. */
export async function headStatus(url: string, ms = REQUEST_MS, fetchImpl: typeof fetch = fetch): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const late = new Promise<number>((done) => {
    timer = setTimeout(() => { controller.abort(); done(0); }, ms);
  });
  const answer = fetchImpl(url, { method: 'HEAD', redirect: 'manual', signal: controller.signal }).then((r) => r.status, () => 0);
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface CheckResult { ok: number; broken: { item: MediaUrl; status: number }[]; skipped: number }

/** Checks the addresses until they end or the budget does. */
export async function checkAll(urls: MediaUrl[], opts: { budgetMs?: number; requestMs?: number; fetchImpl?: typeof fetch } = {}): Promise<CheckResult> {
  const end = Date.now() + (opts.budgetMs ?? BUDGET_MS);
  const result: CheckResult = { ok: 0, broken: [], skipped: 0 };
  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length && Date.now() < end) {
      const item = urls[cursor++];
      const status = await headStatus(item.url, opts.requestMs, opts.fetchImpl);
      if (status > 0 && status < 400) result.ok++;
      else result.broken.push({ item, status });
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  result.skipped = urls.length - result.ok - result.broken.length;
  return result;
}

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

async function main(args: string[]) {
  const budget = args.includes('--budget-s') ? Number(args[args.indexOf('--budget-s') + 1]) * 1000 : BUDGET_MS;
  const inv = inventory(resolve('trackers'));
  console.log(`Media: ${inv.withMedia} of ${inv.events} events carry some (${pct(inv.withMedia, inv.events)} %); ${inv.thumbnails} thumbnails, ${inv.thumbnails - inv.imageLike} of them not an image address; ${inv.noThumbnail} items without a thumbnail.`);
  console.log(`Sources: ${inv.sourcesWithUrl} of ${inv.sources} carry a link (${pct(inv.sourcesWithUrl, inv.sources)} %).`);
  const r = await checkAll(inv.urls, { budgetMs: budget });
  console.log(`Asked ${r.ok + r.broken.length} of ${inv.urls.length} addresses: ${r.ok} answer, ${r.broken.length} do not${r.skipped ? `, ${r.skipped} not asked (the ${Math.round(budget / 1000)} s budget ended)` : ''}.`);
  for (const b of r.broken.slice(0, 20)) console.log(`  ${b.item.slug}/${b.item.event}: ${b.item.url} (${b.status || 'no answer'})`);
  if (r.broken.length > 20) console.log(`  … and ${r.broken.length - 20} more`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // An open socket keeps node alive: leave as soon as the report is out.
  main(process.argv.slice(2)).then(() => process.exit(0), (err) => { console.log(`::warning::media audit failed: ${String(err)}`); process.exit(0); });
}
