/**
 * Backfill media data for existing event files by fetching og:image tags
 * from source URLs.
 *
 * Usage:
 *   npx tsx scripts/backfill-media.ts
 *   npx tsx scripts/backfill-media.ts --tracker iran-conflict
 *   npx tsx scripts/backfill-media.ts --tracker iran-conflict --dry-run
 *
 * A thumbnail is only written after it has been fetched and seen to be an
 * image of at least MIN_WIDTH×MIN_HEIGHT (scripts/lib/image-probe.ts), and
 * never when it is the article URL itself (review item E4-05). Existing
 * thumbnails that are not images (the article page, an .html document) are
 * treated as missing, so re-running the script replaces them when the
 * article has a real og:image; otherwise they are left for the surfaces to
 * ignore (src/lib/media-utils.ts) and for scripts/check-thumbnails.ts to report.
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { validateThumbnail, resolveSourceUrl } from './thumbnail-utils.js';
import { fingerprintUrl } from './lib/media-fingerprint.js';
import { probeImage, type ImageVerdict } from './lib/image-probe.js';
import { thumbnailProblem, hasUsableThumbnail } from '../src/lib/media-utils.js';

// ── CLI Flags ──

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const trackerFlagIdx = args.indexOf('--tracker');
const trackerFilter = trackerFlagIdx !== -1 ? args[trackerFlagIdx + 1] : null;

const trackersDir = 'trackers';

// ── Rate Limiting ──

const RATE_LIMIT_MS = 200;
const FETCH_TIMEOUT_MS = 5000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── og:image Extraction ──

interface OgMedia {
  image: string | null;
  video: string | null;
}

/**
 * Fetches a URL and extracts the og:image / og:video meta tag contents.
 * Returns { image: null, video: null } on any failure (timeout, non-200, missing tag).
 */
export async function fetchOgMedia(url: string): Promise<OgMedia> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Watchboard/1.0; +https://github.com)',
        'Accept': 'text/html',
      },
      redirect: 'follow',
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      return { image: null, video: null };
    }

    // Read only the first ~50KB to find the og:image in <head>
    const reader = response.body?.getReader();
    if (!reader) return { image: null, video: null };

    let html = '';
    const decoder = new TextDecoder();
    const MAX_BYTES = 50 * 1024;

    while (html.length < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });

      // Early exit once we've passed </head>
      if (html.includes('</head>') || html.includes('</HEAD>')) break;
    }

    // Cancel the rest of the response body
    try {
      reader.cancel();
    } catch {
      // Ignore cancel errors
    }

    // Extract og:image AND og:video meta tags (both property orders supported)
    const pickOg = (prop: string): string | null => {
      const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const p1 = new RegExp(`<meta\\s[^>]*property=["']${escaped}["'][^>]*content=["']([^"']+)["'][^>]*\\/?>`, 'i');
      const p2 = new RegExp(`<meta\\s[^>]*content=["']([^"']+)["'][^>]*property=["']${escaped}["'][^>]*\\/?>`, 'i');
      const m = html.match(p1) || html.match(p2);
      if (!m || !m[1]) return null;
      const v = m[1].trim();
      if (v.startsWith('//')) return `https:${v}`;
      if (v.startsWith('http://') || v.startsWith('https://')) return v;
      return null;
    };

    const image = pickOg('og:image');
    const video = pickOg('og:video') || pickOg('og:video:url') || pickOg('og:video:secure_url');
    // og:video is only useful alongside a still image (used as its thumbnail)
    return { image, video: image ? video : null };
  } catch {
    // Timeout, network error, etc.
    return { image: null, video: null };
  }
}

// ── Image Quality Filtering ──

/** Reject brand logos, generic social cards, and non-news images. */
export function isNewsImage(imageUrl: string): boolean {
  const lower = imageUrl.toLowerCase();

  // Reject generic brand/logo patterns
  const brandPatterns = [
    /\/logo[s]?[\-_\.\/]/,
    /\/favicon/,
    /\/brand[\-_\.\/]/,
    /\/icon[\-_\.\/]/,
    /\/default[\-_]?(share|social|og|image|thumb)/,
    /\/placeholder/,
    /\/generic[\-_]/,
    /\/site[\-_]?(logo|image|default|og)/,
    /\/avatar[\-_\.\/]/,
    /\/badge[\-_\.\/]/,
    /social[\-_]?(card|preview|share|default)/,
    /\/fallback[\-_]?(image|og)/,
    /apple[\-_]touch[\-_]icon/,
  ];
  if (brandPatterns.some((p) => p.test(lower))) return false;

  // Reject tiny images (common URL dimension patterns)
  const dimMatch = lower.match(/[\?&\/](width|w|size)=(\d+)/);
  if (dimMatch && parseInt(dimMatch[2]) < 200) return false;

  // Reject common non-news file types in the URL
  if (/\.(ico|svg)(\?|$)/.test(lower)) return false;

  return true;
}

// ── Source URL Filtering ──

/** Skip non-article URLs (APIs, data feeds, PDFs, images). */
export function isArticleUrl(url: string): boolean {
  const lower = url.toLowerCase();
  // Skip direct media/data URLs
  if (/\.(pdf|jpg|jpeg|png|gif|svg|mp4|mp3|json|xml|csv)(\?|$)/i.test(lower)) return false;
  // Skip API endpoints
  if (/\/api\//i.test(lower)) return false;
  // Must be http(s)
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) return false;
  return true;
}

// ── Thumbnail acceptance ──

export interface ThumbnailDecision {
  url: string | null;
  reason?: string;
  verdict?: ImageVerdict;
}

export interface PickThumbnailDeps {
  validate?: typeof validateThumbnail;
  probe?: (url: string) => Promise<ImageVerdict>;
}

/**
 * Every check a candidate og:image must pass before it is written as a
 * `thumbnail`, cheapest first: brand/logo patterns, the shared URL blocklist,
 * "is this the article page itself", and finally a GET of the first bytes
 * that must come back as an image of at least MIN_WIDTH×MIN_HEIGHT.
 * `pageUrls` are the article URLs it was extracted from (original and
 * resolved). An unreachable image is rejected: we only write what we saw.
 */
export async function pickThumbnail(
  candidate: string | null,
  pageUrls: readonly (string | undefined)[],
  deps: PickThumbnailDeps = {},
): Promise<ThumbnailDecision> {
  if (!candidate) return { url: null, reason: 'no_og_image' };
  if (!isNewsImage(candidate)) return { url: null, reason: 'brand_or_tiny_url' };
  const validation = await (deps.validate ?? validateThumbnail)(candidate);
  if (!validation.url) return { url: null, reason: validation.rejectedReason ?? 'blocked' };
  const problem = thumbnailProblem(validation.url, pageUrls);
  if (problem) return { url: null, reason: problem };
  const verdict = await (deps.probe ?? probeImage)(validation.url);
  if (!verdict.ok) return { url: null, reason: verdict.reason, verdict };
  return { url: validation.url, verdict };
}

/**
 * New entries first, then the existing items they do not duplicate, with any
 * thumbnail that is not an image removed. Keeps article links and videos an
 * event already had instead of discarding them when its thumbnail is fixed.
 */
export function mergeMedia<M extends { url: string; thumbnail?: string }>(fresh: M[], existing: M[] | undefined): M[] {
  const seen = new Set(fresh.map((m) => m.url));
  const kept = (existing ?? [])
    .filter((m) => !seen.has(m.url))
    .map((m) => {
      if (!m.thumbnail || thumbnailProblem(m.thumbnail, [m.url]) === undefined) return m;
      const { thumbnail: _bad, ...rest } = m;
      return rest as M;
    });
  return [...fresh, ...kept];
}

/** True when a media item needs a (new) thumbnail: none yet, or one that is not an image. */
export function needsThumbnail(m: { url?: string; thumbnail?: string }): boolean {
  if (!m.url || !isArticleUrl(m.url)) return false;
  return !m.thumbnail || thumbnailProblem(m.thumbnail, [m.url]) !== undefined;
}

// ── Types ──

interface EventSource {
  name: string;
  tier: number;
  url?: string;
  pole?: string;
}

interface MediaItem {
  type: string;
  url: string;
  caption?: string;
  source?: string;
  thumbnail?: string;
  /** Fingerprint of the thumbnail body at fetch time (plan E9.H3). */
  hash?: string;
  fetchedAt?: string;
  etag?: string;
  contentLength?: number;
  /** Size and format the probe read (pickThumbnail), as check-new-media.ts records them. */
  width?: number;
  height?: number;
  format?: string;
  suspect?: boolean;
  suspectReason?: string;
}

/**
 * Record what the thumbnail looked like so the nightly check can spot a
 * recycled URL, and the size the probe read, so the homepage can tell a
 * large photo from a small one (largeEnough() in src/lib/media-utils.ts).
 */
async function stampFingerprint(items: MediaItem[], thumbnailUrl: string, verdict?: ImageVerdict): Promise<void> {
  for (const m of items) {
    if (m.thumbnail !== thumbnailUrl) continue;
    // A record of a previous (replaced) thumbnail must not survive.
    delete m.hash; delete m.etag; delete m.contentLength; delete m.fetchedAt;
    delete m.width; delete m.height; delete m.format;
    if (verdict?.width && verdict.height) {
      m.width = verdict.width;
      m.height = verdict.height;
    }
    if (verdict?.format) m.format = verdict.format;
  }
  const fp = await fingerprintUrl(thumbnailUrl);
  if (!fp) return;
  for (const m of items) {
    if (m.thumbnail !== thumbnailUrl) continue;
    m.fetchedAt = fp.fetchedAt;
    if (fp.hash) m.hash = fp.hash;
    if (fp.etag) m.etag = fp.etag;
    if (typeof fp.contentLength === 'number') m.contentLength = fp.contentLength;
    delete m.suspect;
    delete m.suspectReason;
  }
}

interface TimelineEvent {
  id: string;
  year: string;
  title: string;
  type: string;
  detail: string;
  sources: EventSource[];
  media?: MediaItem[];
  [key: string]: unknown;
}

// ── Main ──

async function main() {
  if (trackerFlagIdx !== -1 && !trackerFilter) {
    console.error('Error: --tracker flag requires a slug argument');
    process.exit(1);
  }
  console.log(`Backfill media script started${dryRun ? ' (DRY RUN)' : ''}`);
  if (trackerFilter) {
    console.log(`Filtering to tracker: ${trackerFilter}`);
  }
  console.log('');

  // Discover tracker directories
  let slugs: string[];
  try {
    slugs = fs.readdirSync(trackersDir).filter((slug) => {
      const eventsDir = path.join(trackersDir, slug, 'data', 'events');
      return fs.existsSync(eventsDir) && fs.statSync(eventsDir).isDirectory();
    });
  } catch {
    console.error(`Error: could not read ${trackersDir} directory`);
    process.exit(1);
  }

  if (trackerFilter) {
    if (!slugs.includes(trackerFilter)) {
      console.error(`Error: tracker "${trackerFilter}" not found or has no events directory`);
      process.exit(1);
    }
    slugs = [trackerFilter];
  }

  let totalEnriched = 0;      // actual writes only
  let totalWouldEnrich = 0;   // dry-run preview count
  let totalSkipped = 0;
  let totalFailed = 0;
  let trackersProcessed = 0;

  for (const slug of slugs) {
    const eventsDir = path.join(trackersDir, slug, 'data', 'events');
    const eventFiles = fs.existsSync(eventsDir)
      ? fs.readdirSync(eventsDir).filter((f) => f.endsWith('.json'))
      : [];

    const timelinePath = path.join(trackersDir, slug, 'data', 'timeline.json');
    const hasTimeline = fs.existsSync(timelinePath);

    if (eventFiles.length === 0 && !hasTimeline) continue;
    trackersProcessed++;

    for (const file of eventFiles) {
      const filePath = path.join(eventsDir, file);
      let events: TimelineEvent[];

      try {
        events = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        console.warn(`  [${slug}/${file}] Skipping — invalid JSON`);
        totalFailed++;
        continue;
      }

      if (!Array.isArray(events)) {
        console.warn(`  [${slug}/${file}] Skipping — not an array`);
        totalFailed++;
        continue;
      }

      let fileModified = false;

      for (const event of events) {
        // Try to fill missing thumbnails on existing media entries
        if (event.media && Array.isArray(event.media) && event.media.length > 0) {
          const needsThumb = event.media.filter((m: MediaItem) => needsThumbnail(m));
          if (needsThumb.length > 0) {
            for (const m of needsThumb) {
              await sleep(RATE_LIMIT_MS);
              // Resolve opaque URLs (Google News blobs) before fetching
              const resolvedUrl = await resolveSourceUrl(m.url);
              const { image: ogImage } = await fetchOgMedia(resolvedUrl);
              const picked = await pickThumbnail(ogImage, [m.url, resolvedUrl]);
              if (!picked.url) {
                if (ogImage) console.log(`  [${slug}/${file}] Rejected thumbnail for "${event.id}": ${picked.reason}`);
                continue;
              }
              if (dryRun) {
                console.log(`  [${slug}/${file}] Would ${m.thumbnail ? 'replace' : 'add'} thumbnail for "${event.id}" from ${m.url.substring(0, 60)}`);
                console.log(`    og:image: ${picked.url} (${picked.verdict?.width ?? '?'}x${picked.verdict?.height ?? '?'})`);
                totalWouldEnrich++;
              } else {
                const replaced = !!m.thumbnail;
                m.thumbnail = picked.url;
                await stampFingerprint([m], picked.url, picked.verdict);
                console.log(`  [${slug}/${file}] ${replaced ? 'Replaced' : 'Filled'} thumbnail for "${event.id}"`);
                fileModified = true;
                totalEnriched++;
              }
            }
          }
          continue;
        }

        // Find first source with a usable article URL
        const sourcesWithUrls = (event.sources || []).filter(
          (s: EventSource) => s.url && isArticleUrl(s.url)
        );

        if (sourcesWithUrls.length === 0) {
          totalSkipped++;
          continue;
        }

        // Try each source URL until we find an og:image
        let foundMedia = false;

        for (const source of sourcesWithUrls) {
          await sleep(RATE_LIMIT_MS);

          // Resolve opaque URLs before fetching
          const resolvedUrl = await resolveSourceUrl(source.url!);
          const { image: ogImage, video: ogVideo } = await fetchOgMedia(resolvedUrl);

          const picked = await pickThumbnail(ogImage, [source.url, resolvedUrl]);
          if (!picked.url) {
            if (ogImage) console.log(`  [${slug}/${file}] Rejected thumbnail for "${event.id}": ${picked.reason}`);
            continue;
          }
          const thumb = picked.url;
          const entries: MediaItem[] = [{
            type: 'image',
            url: source.url!,
            caption: event.title,
            source: source.name,
            thumbnail: thumb,
          }];
          if (ogVideo) {
            entries.push({
              type: 'video',
              url: ogVideo,
              caption: event.title,
              source: source.name,
              thumbnail: thumb,
            });
          }

          if (dryRun) {
            console.log(`  [${slug}/${file}] Would add media${ogVideo ? '+video' : ''} for "${event.id}" from ${source.name}`);
            console.log(`    og:image: ${thumb}${ogVideo ? `\n    og:video: ${ogVideo}` : ''}`);
            totalWouldEnrich++;
          } else {
            await stampFingerprint(entries, thumb, picked.verdict);
            event.media = entries;
            console.log(`  [${slug}/${file}] Fetched og:image${ogVideo ? '+og:video' : ''} from ${source.url} for event "${event.id}"`);
            fileModified = true;
            totalEnriched++;
          }

          foundMedia = true;
          break; // Use the first successful source
        }

        if (!foundMedia) {
          totalFailed++;
        }
      }

      // Write back if modified and not dry run
      if (fileModified && !dryRun) {
        fs.writeFileSync(filePath, JSON.stringify(events, null, 2) + '\n');
      }
    }

    // Pass 2: also process events embedded in timeline.json (era-grouped format)
    if (hasTimeline) {
      let timelineModified = false;
      let timeline: { era: string | null; events: TimelineEvent[] }[];
      try {
        timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
      } catch {
        console.warn(`  [${slug}/timeline.json] Skipping — invalid JSON`);
        continue;
      }
      if (!Array.isArray(timeline)) continue;

      for (const era of timeline) {
        if (!era.events || !Array.isArray(era.events)) continue;
        for (const event of era.events) {
          // Skip events that already have media with thumbnails
          if (event.media && Array.isArray(event.media) && event.media.length > 0) {
            const hasUsefulThumb = event.media.some((m: MediaItem) => hasUsableThumbnail(m));
            if (hasUsefulThumb) continue;
          }

          const sourcesWithUrls = (event.sources || []).filter(
            (s: EventSource) => s.url && isArticleUrl(s.url)
          );
          if (sourcesWithUrls.length === 0) {
            totalSkipped++;
            continue;
          }

          let foundMedia = false;
          for (const source of sourcesWithUrls) {
            await sleep(RATE_LIMIT_MS);
            const resolvedUrl = await resolveSourceUrl(source.url!);
            const { image: ogImage, video: ogVideo } = await fetchOgMedia(resolvedUrl);
            const validation = await pickThumbnail(ogImage, [source.url, resolvedUrl]);
            if (!validation.url) {
              if (ogImage) console.log(`  [${slug}/timeline.json] Rejected thumbnail for "${event.id}": ${validation.reason}`);
              continue;
            }
            const entries: MediaItem[] = [{
              type: 'article',
              url: source.url!,
              source: source.name,
              thumbnail: validation.url,
            }];
            if (ogVideo) {
              entries.push({
                type: 'video',
                url: ogVideo,
                source: source.name,
                thumbnail: validation.url,
              });
            }
            if (dryRun) {
              console.log(`  [${slug}/timeline.json] Would add media${ogVideo ? '+video' : ''} for "${event.id}" from ${source.name}`);
              totalWouldEnrich++;
            } else {
              await stampFingerprint(entries, validation.url, validation.verdict);
              event.media = mergeMedia(entries, event.media);
              timelineModified = true;
              console.log(`  [${slug}/timeline.json] Added media${ogVideo ? '+video' : ''} for "${event.id}" from ${source.name}`);
              totalEnriched++;
            }
            foundMedia = true;
            break;
          }
          if (!foundMedia) totalFailed++;
        }
      }

      if (timelineModified && !dryRun) {
        fs.writeFileSync(timelinePath, JSON.stringify(timeline, null, 2) + '\n');
      }
    }
  }

  // Summary
  console.log('');
  console.log('─'.repeat(60));
  const verb = dryRun ? 'Would enrich' : 'Enriched';
  const count = dryRun ? totalWouldEnrich : totalEnriched;
  console.log(`${verb} ${count} events across ${trackersProcessed} trackers (${totalSkipped} skipped, ${totalFailed} failed)`);
  if (dryRun) {
    console.log('(dry run — no files were modified)');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
