#!/usr/bin/env tsx
/**
 * post-video-social.ts
 *
 * Posts the daily Watchboard video brief to social platforms.
 * Extensible adapter architecture — auto-publishes to Bluesky, and to
 * Instagram Reels + a Facebook Page when the Meta credentials are set
 * (scripts/lib/meta-publish.ts, #234). YouTube Shorts and Reddit are stubs.
 * Always writes the post record JSON, which doubles as the manual queue for
 * platforms still posted by hand (TikTok).
 *
 * Usage:
 *   npx tsx scripts/post-video-social.ts <video-path> [--dry-run]
 *
 * The English channels get English only (owner decision 2026-12-14): every
 * default run posts `langs: ['en']`. `--lang es` (2026-12-15) posts the
 * Spanish-narrated cut to the SEPARATE Spanish Bluesky account only
 * (BLUESKY_HANDLE_ES / BLUESKY_PASSWORD_ES, never BLUESKY_HANDLE), as
 * `langs: ['es']`, with the trackers' own Spanish headlines
 * (video-caption.ts `buildBlueskyVideoTextEs`), recorded as
 * `posted['bluesky-es']`. Without that account it is a warning and exit 0;
 * with no Spanish headline in the brief there is nothing to post (exit 0).
 * Meta and YouTube stay English.
 *
 * The Bluesky text comes from scripts/lib/video-caption.ts: one sentence
 * with the lead headline in sentence case and the other trackers by name,
 * built to fit 300 graphemes by dropping names — never by cutting a word.
 *
 * Environment:
 *   BLUESKY_HANDLE           — Bluesky handle (e.g. watchboard.bsky.social)
 *   BLUESKY_PASSWORD         — App password (not account password)
 *   META_PAGE_ACCESS_TOKEN   — long-lived Page token (instagram_content_publish + pages_manage_posts)
 *   META_IG_USER_ID          — Instagram professional account id (enables the instagram adapter)
 *   META_FB_PAGE_ID          — Facebook Page id (enables the facebook adapter)
 *   META_VIDEO_URL           — public URL of this run's MP4; Facebook fetches it (Instagram is sent the file).
 *                              daily-video.yml sets it from scripts/ci/host-release-asset.ts.
 */
import { BskyAgent, RichText } from '@atproto/api';
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { join, basename, resolve } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { PATHS } from './social-types.js';
import { buildIgCaption, metaConfigFromEnv, publishFacebookVideo, publishInstagramReel } from './lib/meta-publish.js';
import { createWithRetry, makeTid } from './lib/bsky-retry.js';
import { disclosureLine } from '../src/lib/ai-disclosure.js';
import { RUNBOOK, spanishBlueskyProblem, spanishChannels } from './lib/spanish-channels.js';
import {
  blueskyLeadLink,
  blueskyLeadLinkEs,
  blueskyLinkFacet,
  buildBlueskyVideoText,
  buildBlueskyVideoTextEs,
  displayDateEs,
  itemUrlEs,
  cleanHeadline,
  graphemeLength,
  itemUrl,
  loadCaseLexicon,
  sentenceCase,
  type BriefKind,
  type CaseLexicon,
} from './lib/video-caption.js';
import {
  buildShortDescription,
  buildShortTitle,
  publishYouTubeShort,
  youtubeConfigFromEnv,
} from './lib/youtube-publish.js';

// ── Types ────────────────────────────────────────────────────────────────────

/**
 * The rendered videos are vertical, 1080×1920 (video/src/formats/theme.ts,
 * video/src/Root.tsx). The embed declared 1920×1080, so all 49 Bluesky videos
 * showed as landscape boxes around a portrait stream (audit round 3, social
 * #7).
 */
export const BLUESKY_VIDEO_ASPECT_RATIO = { width: 1080, height: 1920 } as const;

export interface VideoMeta {
  date: string;
  /** brief | deepdive when the data came from the formats' publish-data step. */
  format?: string;
  trackers: Array<{ name: string; slug: string; headline: string; headlineEs?: string; eventId?: string; eventDate?: string }>;
  duration: number;
  videoPath: string;
}

interface SocialPlatform {
  name: string;
  enabled: boolean;
  postVideo(videoPath: string, meta: VideoMeta): Promise<{ url: string } | null>;
}

interface VideoPostRecord {
  date: string;
  videoFile: string;
  narrationFile: string;
  caption_en: string;
  /** Only when an item has a current Spanish headline (see buildCaptionEs). */
  caption_es?: string;
  hashtags: string[];
  trackerSlugs: string[];
  trackerHeadlines: Record<string, string>;
  /** The events shown (brief and deep-dive formats); the formats' selection skips them for 14 days. */
  eventIds?: string[];
  /** brief | deepdive for the formats in video/src/formats; absent for the legacy cut. */
  format?: string;
  platforms: Record<string, 'auto' | 'manual' | 'stub'>;
  posted: Record<string, { url: string; postedAt: string }>;
}

// ── Constants ────────────────────────────────────────────────────────────────

const BLUESKY_VIDEO_MAX_BYTES = 50 * 1024 * 1024; // 50MB
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_ATTEMPTS = 60; // 3 minutes max
const PLATFORM_DELAY_MS = 2000;

const ROOT = process.cwd();
// The formats' publish-data step writes its own file (VIDEO_DATA_PATH); the legacy cut reads breaking.json.
const BREAKING_JSON_PATH = process.env.VIDEO_DATA_PATH ? resolve(process.env.VIDEO_DATA_PATH) : join(ROOT, 'video', 'src', 'data', 'breaking.json');
const SOCIAL_DIR = PATHS.socialDir;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Video metadata ───────────────────────────────────────────────────────────

function loadBreakingData(): { date: string; format?: string; trackers: Array<{ slug: string; name: string; headline: string; headlineEs?: string; eventId?: string; eventDate?: string }> } {
  if (!existsSync(BREAKING_JSON_PATH)) {
    throw new Error(`Breaking data not found at ${BREAKING_JSON_PATH}`);
  }
  return JSON.parse(readFileSync(BREAKING_JSON_PATH, 'utf8'));
}

function getVideoDuration(videoPath: string): number {
  try {
    const output = execFileSync(
      'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', videoPath],
      { encoding: 'utf8', timeout: 30000 },
    );
    return Math.round(parseFloat(output.trim()));
  } catch {
    console.warn('[video-social] ffprobe not available or failed — using 0 for duration');
    return 0;
  }
}

function buildVideoMeta(videoPath: string): VideoMeta {
  const data = loadBreakingData();
  const duration = getVideoDuration(videoPath);
  return {
    date: data.date,
    ...(data.format ? { format: data.format } : {}),
    trackers: data.trackers.map(t => ({
      name: t.name,
      slug: t.slug,
      headline: t.headline,
      ...(t.headlineEs?.trim() ? { headlineEs: t.headlineEs.trim() } : {}),
      ...(t.eventId && t.eventDate ? { eventId: t.eventId, eventDate: t.eventDate } : {}),
    })),
    duration,
    videoPath,
  };
}

// ── Caption generation ───────────────────────────────────────────────────────

type VideoType = 'progress' | 'conflict' | 'deepdive';
const VIDEO_TYPE: VideoType = process.env.VIDEO_TYPE === 'progress' || process.env.VIDEO_TYPE === 'deepdive' ? process.env.VIDEO_TYPE : 'conflict';
const briefKind = (type: VideoType): BriefKind => (type === 'progress' ? 'progress' : type === 'deepdive' ? 'deepdive' : 'breaking');
/** "daily brief" / "progress brief" / "explainer", for alt texts and titles. */
const kindLabel = (type: VideoType) => (type === 'progress' ? 'progress brief' : type === 'deepdive' ? 'explainer' : 'daily brief');

/**
 * The trackers that have something to say in Spanish: a current Spanish
 * headline from `data-es/meta.json` (fetch-breaking.ts only copies one that is
 * current). The rest are left out of Spanish text rather than quoted in
 * English — the mixed register the Spanish narration had until now.
 */
export function spanishLines(meta: VideoMeta): Array<{ name: string; headline: string }> {
  return meta.trackers
    .filter((t) => (t.headlineEs ?? '').trim())
    .map((t) => ({ name: t.name, headline: t.headlineEs!.trim() }));
}

/**
 * The English caption (post record, Instagram, Facebook, YouTube). Ends with
 * the AI label line (review item E6-01): the headlines are AI-written.
 * Headlines in sentence case, like the Bluesky and Telegram text.
 */
export function buildCaptionEn(meta: VideoMeta, type: VideoType = VIDEO_TYPE, lexicon?: CaseLexicon): string {
  const headlines = meta.trackers.map(t => sentenceCase(t.headline, lexicon)).join('\n');
  const label = disclosureLine({ locale: 'en' });
  if (type === 'progress') {
    return `\uD83C\uDF31 Watchboard Progress Brief \u2014 ${meta.date}\n\n${headlines}\n\nhttps://watchboard.dev\n\n${label}`;
  }
  if (type === 'deepdive') {
    const t = meta.trackers[0];
    const link = t ? itemUrl(t) : 'https://watchboard.dev';
    return `Watchboard Explained \u2014 ${meta.date}\n\n${headlines}\n\n${link}\n\n${label}`;
  }
  return `Watchboard Daily Brief \u2014 ${meta.date}\n\n${headlines}\n\nhttps://watchboard.dev\n\n${label}`;
}

/**
 * The Spanish caption, kept in the post record. The Spanish channels use
 * their own texts (video-caption.ts buildBlueskyVideoTextEs /
 * buildTelegramVideoCaptionEs). It carries every Spanish headline the brief
 * has, and stays empty of English ones.
 */
export function buildCaptionEs(meta: VideoMeta, type: VideoType = VIDEO_TYPE): string | null {
  const lines = spanishLines(meta).map((l) => l.headline);
  // The brief format (#628) carries event headlines, which have no Spanish
  // version: from 2026-12-17 every record held a Spanish caption with a title,
  // a link and nothing to say. No Spanish headline, no Spanish caption — the
  // Spanish cut is not posted either (buildBlueskyVideoTextEs and the Spanish
  // Telegram caption are null on the same condition).
  if (lines.length === 0) return null;
  const body = `${lines.join('\n')}\n\n`;
  const label = disclosureLine({ locale: 'es' });
  if (type === 'progress') {
    return `\uD83C\uDF31 Resumen de Progreso Watchboard \u2014 ${meta.date}\n\n${body}https://watchboard.dev\n\n${label}`;
  }
  return `Resumen Diario Watchboard \u2014 ${meta.date}\n\n${body}https://watchboard.dev\n\n${label}`;
}

/** Hashtags for the post record and the Meta captions (same list, one place). */
function videoHashtags(): string[] {
  if (VIDEO_TYPE === 'progress') return ['#science', '#progress', '#breakthroughs', '#Watchboard'];
  if (VIDEO_TYPE === 'deepdive') return ['#explainer', '#OSINT', '#Watchboard'];
  return ['#OSINT', '#geopolitics', '#Watchboard'];
}

// ── Post record (idempotency file) ───────────────────────────────────────────

function postRecordPath(date: string): string {
  if (VIDEO_TYPE === 'progress') {
    return join(SOCIAL_DIR, `video-post-progress-${date}.json`);
  }
  if (VIDEO_TYPE === 'deepdive') {
    return join(SOCIAL_DIR, `video-post-deepdive-${date}.json`);
  }
  return join(SOCIAL_DIR, `video-post-${date}.json`);
}

function loadPostRecord(date: string): VideoPostRecord | null {
  const p = postRecordPath(date);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

function savePostRecord(record: VideoPostRecord): void {
  mkdirSync(SOCIAL_DIR, { recursive: true });
  writeFileSync(postRecordPath(record.date), JSON.stringify(record, null, 2), 'utf8');
}

/** The narrated cut's filename, idempotently: a narrated name stays itself. */
export function narratedName(videoFile: string): string {
  if (/-narrated-[a-z]{2}\.mp4$/.test(videoFile)) return videoFile;
  return videoFile.replace(/\.mp4$/, '-narrated-en.mp4');
}

function buildInitialRecord(meta: VideoMeta, platforms: SocialPlatform[], lexicon?: CaseLexicon): VideoPostRecord {
  const platformMap: Record<string, 'auto' | 'manual' | 'stub'> = {
    tiktok: 'manual',
    instagram: 'manual', // becomes 'auto' below once the Meta adapter is enabled
    facebook: 'manual',
  };
  for (const p of platforms) {
    if (p.enabled) {
      platformMap[p.name] = 'auto';
    } else {
      platformMap[p.name] = 'stub';
    }
  }

  const videoFile = basename(meta.videoPath);
  // The workflow hands this script the narrated cut when there is one, so
  // appending the suffix again produced names like
  // `watchboard-2026-10-19-narrated-en-narrated-en.mp4` — a file that has
  // never existed, written into every post record since the narrated cut
  // became the default. Nothing reads the field yet, which is why it lasted.
  const narrationFile = narratedName(videoFile);
  const captionEs = buildCaptionEs(meta);

  return {
    date: meta.date,
    videoFile,
    narrationFile,
    caption_en: buildCaptionEn(meta, VIDEO_TYPE, lexicon),
    ...(captionEs ? { caption_es: captionEs } : {}),
    hashtags: videoHashtags(),
    trackerSlugs: meta.trackers.map((t) => t.slug),
    trackerHeadlines: Object.fromEntries(meta.trackers.map((t) => [t.slug, t.headline])),
    ...(meta.trackers.some((t) => t.eventId) ? { eventIds: meta.trackers.flatMap((t) => (t.eventId ? [t.eventId] : [])) } : {}),
    ...(meta.format ? { format: meta.format } : {}),
    platforms: platformMap,
    posted: {},
  };
}

// ── Bluesky adapter ─────────────────────────────────────────────────────────

function createBlueskyAdapter(lexicon?: CaseLexicon): SocialPlatform {
  const handle = process.env.BLUESKY_HANDLE;
  const password = process.env.BLUESKY_PASSWORD;
  const enabled = Boolean(handle && password);

  return {
    name: 'bluesky',
    enabled,

    async postVideo(videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      if (!handle || !password) {
        console.warn('[bluesky] Missing BLUESKY_HANDLE or BLUESKY_PASSWORD — skipping');
        return null;
      }

      const agent = new BskyAgent({ service: 'https://bsky.social' });
      await agent.login({ identifier: handle, password });
      console.log(`[bluesky] Logged in as ${handle}`);

      const postText = buildBlueskyPostText(meta, VIDEO_TYPE, lexicon);
      const link = blueskyLeadLink(postText, { date: meta.date, trackers: meta.trackers }, briefKind(VIDEO_TYPE));
      const altText = VIDEO_TYPE === 'deepdive'
        ? `Watchboard explainer video for ${meta.date}, narrated in English: ${meta.trackers[0]?.headline ?? ''} (${meta.trackers[0]?.name ?? ''}).`
        : `Watchboard ${kindLabel(VIDEO_TYPE)} video for ${meta.date}, narrated in English. Covers: ${meta.trackers.map(t => t.name).join(', ')}.`;

      // Attempt video upload, fall back to text-only
      const videoEmbed = await uploadAndProcessVideo(agent, videoPath, altText);

      if (videoEmbed) {
        return createBlueskyPost(agent, handle, postText, videoEmbed, link);
      }

      // Fallback: post with external link card
      console.warn('[bluesky] Video upload failed — falling back to link card');
      const linkEmbed = await createLinkCardEmbed(agent, meta);
      return createBlueskyPost(agent, handle, postText, linkEmbed, link);
    },
  };
}

/**
 * The SEPARATE Spanish Bluesky account (`--lang es`). Its credentials only;
 * it is disabled (with a warning) when they are missing or when the handle is
 * the English account's.
 */
function createSpanishBlueskyAdapter(): SocialPlatform {
  const es = spanishChannels(process.env).bluesky;
  const problem = spanishBlueskyProblem(process.env);
  if (!es) console.log(`::warning::BLUESKY_HANDLE_ES/BLUESKY_PASSWORD_ES not set — the Spanish video was not posted to the Spanish Bluesky account (setup: ${RUNBOOK})`);
  if (problem) console.log(`::error::${problem}`);
  return {
    name: 'bluesky-es',
    enabled: Boolean(es) && !problem,
    async postVideo(videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      if (!es) return null;
      const brief = { date: meta.date, trackers: meta.trackers };
      const postText = buildBlueskyVideoTextEs(brief, briefKind(VIDEO_TYPE));
      if (!postText) return null;
      const agent = new BskyAgent({ service: 'https://bsky.social' });
      await agent.login({ identifier: es.handle, password: es.password });
      console.log(`[bluesky-es] Logged in as ${es.handle}`);
      const link = blueskyLeadLinkEs(postText, brief, briefKind(VIDEO_TYPE));
      const altText = `Video del resumen ${VIDEO_TYPE === 'progress' ? 'de avances' : 'diario'} de Watchboard del ${displayDateEs(meta.date)}, narrado en español. Incluye: ${spanishLines(meta).map(t => t.name).join(', ')}.`;
      const videoEmbed = await uploadAndProcessVideo(agent, videoPath, altText);
      if (videoEmbed) return createBlueskyPost(agent, es.handle, postText, videoEmbed, link, 'es');
      console.warn('[bluesky-es] Video upload failed — falling back to link card');
      const first = spanishItemsOf(meta)[0];
      const card: Record<string, unknown> = {
        $type: 'app.bsky.embed.external',
        external: {
          uri: first ? itemUrlEs(first) : 'https://watchboard.dev/es/',
          title: `Resumen ${VIDEO_TYPE === 'progress' ? 'de avances' : 'diario'} de Watchboard \u2014 ${displayDateEs(meta.date)}`,
          description: first && cleanHeadline(first.headlineEs ?? '').length <= 300 ? cleanHeadline(first.headlineEs ?? '') : 'Resumen diario de Watchboard',
        },
      };
      return createBlueskyPost(agent, es.handle, postText, card, link, 'es');
    },
  };
}

const spanishItemsOf = (meta: VideoMeta) => meta.trackers.filter((t) => (t.headlineEs ?? '').trim());

/**
 * The Bluesky post text (scripts/lib/video-caption.ts `buildBlueskyVideoText`):
 * "📊 Today's brief: <lead headline>. Also: <A> and <B>." with the lead's
 * most specific page and the short AI label line (E6-01) under it. It used
 * to list every headline in full and cut the last one mid-word at 300
 * graphemes ("• Iran His…", audit 2026-12-14 item 2).
 */
export function buildBlueskyPostText(meta: VideoMeta, type: VideoType = VIDEO_TYPE, lexicon?: CaseLexicon): string {
  return buildBlueskyVideoText({ date: meta.date, trackers: meta.trackers }, briefKind(type), lexicon);
}

async function uploadAndProcessVideo(
  agent: BskyAgent,
  videoPath: string,
  altText: string,
): Promise<Record<string, unknown> | null> {
  try {
    const fileSize = statSync(videoPath).size;
    if (fileSize > BLUESKY_VIDEO_MAX_BYTES) {
      console.warn(`[bluesky] Video too large (${(fileSize / 1024 / 1024).toFixed(1)}MB > 50MB limit) — skipping video upload`);
      return null;
    }

    const videoBuffer = readFileSync(videoPath);
    const did = agent.session?.did;
    const accessJwt = agent.session?.accessJwt;
    if (!did || !accessJwt) {
      console.warn('[bluesky] No active session — cannot upload video');
      return null;
    }

    const filename = basename(videoPath);
    console.log(`[bluesky] Uploading video (${(fileSize / 1024 / 1024).toFixed(1)}MB)...`);

    // Get the PDS service endpoint DID for service auth
    // Error said: aud should be the user's PDS DID (e.g. did:web:jellybaby.us-east.host.bsky.network)
    // We get it from the session's serviceUrl or didDoc
    const pdsUrl = agent.pdsUrl ?? agent.service.toString();
    const pdsHost = new URL(pdsUrl).hostname;
    const pdsAud = `did:web:${pdsHost}`;
    console.log(`[bluesky] Service auth aud: ${pdsAud}`);

    // Get service auth token for video upload
    const serviceAuth = await agent.com.atproto.server.getServiceAuth({
      aud: pdsAud,
      lxm: 'com.atproto.repo.uploadBlob',
      exp: Math.floor(Date.now() / 1000) + 60 * 30,
    });
    const videoToken = serviceAuth.data.token;

    const uploadUrl = `https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(did)}&name=${encodeURIComponent(filename)}`;
    const uploadRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${videoToken}`,
        'Content-Type': 'video/mp4',
      },
      body: videoBuffer,
    });

    if (!uploadRes.ok) {
      const errorBody = await uploadRes.text().catch(() => '');
      console.warn(`[bluesky] Video upload failed (${uploadRes.status}): ${errorBody}`);
      return null;
    }

    const uploadData = await uploadRes.json() as { jobId: string };
    const jobId = uploadData.jobId;
    if (!jobId) {
      console.warn('[bluesky] Video upload response missing jobId');
      return null;
    }

    console.log(`[bluesky] Video uploaded, processing job ${jobId}...`);

    // Poll for processing completion (use service auth token, not session JWT)
    const blobRef = await pollVideoJob(videoToken, jobId);
    if (!blobRef) return null;

    return {
      $type: 'app.bsky.embed.video',
      video: blobRef,
      alt: altText,
      aspectRatio: BLUESKY_VIDEO_ASPECT_RATIO,
    };
  } catch (err) {
    console.warn('[bluesky] Video upload error:', err);
    return null;
  }
}

async function pollVideoJob(
  videoToken: string,
  jobId: string,
): Promise<unknown | null> {
  for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
    await sleep(POLL_INTERVAL_MS);

    try {
      const statusUrl = `https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(jobId)}`;
      const statusRes = await fetch(statusUrl, {
        headers: { 'Authorization': `Bearer ${videoToken}` },
      });

      if (!statusRes.ok) {
        console.warn(`[bluesky] Job status check failed (${statusRes.status})`);
        continue;
      }

      const statusData = await statusRes.json() as { jobStatus: { state: string; blob?: unknown; error?: string; message?: string } };
      const state = statusData.jobStatus?.state;

      if (state === 'JOB_STATE_COMPLETED') {
        console.log('[bluesky] Video processing complete');
        return statusData.jobStatus.blob;
      }

      if (state === 'JOB_STATE_FAILED') {
        const errMsg = statusData.jobStatus.error || statusData.jobStatus.message || 'unknown';
        console.warn(`[bluesky] Video processing failed: ${errMsg}`);
        return null;
      }

      // Still processing
      if (attempt % 5 === 0) {
        console.log(`[bluesky] Video processing... (attempt ${attempt + 1}/${POLL_MAX_ATTEMPTS}, state: ${state})`);
      }
    } catch (err) {
      console.warn(`[bluesky] Job status poll error (attempt ${attempt + 1}):`, err);
    }
  }

  console.warn('[bluesky] Video processing timed out');
  return null;
}

async function createLinkCardEmbed(
  agent: BskyAgent,
  meta: VideoMeta,
): Promise<Record<string, unknown>> {
  const first = meta.trackers[0];
  const embed: Record<string, unknown> = {
    $type: 'app.bsky.embed.external',
    external: {
      uri: first ? itemUrl(first) : 'https://watchboard.dev/',
      title: `Watchboard ${kindLabel(VIDEO_TYPE)} \u2014 ${meta.date}`,
      // A card description is a whole headline or the fallback line; one
      // over 300 characters is left out rather than cut.
      description: first && cleanHeadline(first.headline).length <= 300
        ? cleanHeadline(first.headline)
        : 'Daily intelligence brief from Watchboard',
    },
  };

  // Attempt to fetch a thumbnail from breaking data
  try {
    const data = loadBreakingData();
    const trackerWithThumb = data.trackers.find(
      (t: Record<string, unknown>) => t.thumbnailUrl && typeof t.thumbnailUrl === 'string',
    );
    if (trackerWithThumb) {
      const thumbUrl = (trackerWithThumb as Record<string, unknown>).thumbnailUrl as string;
      const thumbRes = await fetch(thumbUrl);
      if (thumbRes.ok) {
        const thumbBuffer = Buffer.from(await thumbRes.arrayBuffer());
        if (thumbBuffer.length <= 1_000_000) {
          const mimeType = thumbRes.headers.get('content-type') ?? 'image/jpeg';
          const uploaded = await agent.uploadBlob(thumbBuffer, { encoding: mimeType });
          (embed.external as Record<string, unknown>).thumb = uploaded.data.blob;
        }
      }
    }
  } catch (err) {
    console.warn('[bluesky] Thumbnail upload for fallback failed:', err);
  }

  return embed;
}

type Facet = NonNullable<RichText['facets']>[number];

/**
 * The post's facets with the shown link (`watchboard.dev/<slug>/events/…`)
 * pointing at the full event URL: any facet detection put over the same
 * bytes is replaced, the others are kept.
 */
export function withLinkFacet(
  text: string,
  facets: Facet[] | undefined,
  link: { display: string; url: string } | null,
): Facet[] | undefined {
  if (!link) return facets;
  const own = blueskyLinkFacet(text, link.display, link.url);
  if (!own) return facets;
  const kept = (facets ?? []).filter((f) => f.index.byteEnd <= own.index.byteStart || f.index.byteStart >= own.index.byteEnd);
  return [...kept, own as unknown as Facet].sort((a, b) => a.index.byteStart - b.index.byteStart);
}

async function createBlueskyPost(
  agent: BskyAgent,
  handle: string,
  text: string,
  embed: Record<string, unknown> | null,
  link: { display: string; url: string } | null = null,
  lang: 'en' | 'es' = 'en',
): Promise<{ url: string } | null> {
  try {
    const rt = new RichText({ text });
    await rt.detectFacets(agent);
    rt.facets = withLinkFacet(text, rt.facets, link);

    const record: Record<string, unknown> = {
      text: rt.text,
      facets: rt.facets,
      // Language tag, so feeds and translation filters treat the post as
      // what it is (accesibilidad-traducciones.md T10): English, or Spanish
      // on the separate Spanish account.
      langs: [lang],
      createdAt: new Date().toISOString(),
    };
    if (embed) {
      record.embed = embed;
    }

    // createRecord with an rkey chosen up front instead of agent.post(): a
    // retry after a lost response can then check whether the post landed
    // before creating it again (see scripts/lib/bsky-retry.ts).
    const did = agent.session?.did;
    if (!did) throw new Error('no active session');
    const collection = 'app.bsky.feed.post';
    const postRkey = makeTid();
    const result = await createWithRetry(
      async () => (await agent.com.atproto.repo.createRecord({
        repo: did,
        collection,
        rkey: postRkey,
        record: { $type: collection, ...record },
      })).data,
      async () => {
        try {
          const r = await agent.com.atproto.repo.getRecord({ repo: did, collection, rkey: postRkey });
          return { uri: r.data.uri, cid: r.data.cid ?? '' };
        } catch {
          return null;
        }
      },
      { sleep, log: (line) => console.warn(`[bluesky] post: ${line}`) },
    );
    // Convert AT URI to web URL: at://did/app.bsky.feed.post/rkey -> https://bsky.app/profile/handle/post/rkey
    const rkey = result.uri.split('/').pop();
    const url = `https://bsky.app/profile/${handle}/post/${rkey}`;
    console.log(`[bluesky] Video post created: ${url}`);
    return { url };
  } catch (err) {
    console.error('[bluesky] Post creation failed:', err);
    return null;
  }
}

// ── Meta adapters: Instagram Reels + Facebook Page (scripts/lib/meta-publish.ts)

function metaEnabled(kind: 'instagram' | 'facebook'): { enabled: boolean; reason?: string } {
  const cfg = metaConfigFromEnv();
  if (!cfg) return { enabled: false, reason: 'META_PAGE_ACCESS_TOKEN not set' };
  const id = kind === 'instagram' ? cfg.igUserId : cfg.fbPageId;
  if (!id) return { enabled: false, reason: `${kind === 'instagram' ? 'META_IG_USER_ID' : 'META_FB_PAGE_ID'} not set` };
  // Facebook fetches the file from a public URL; Instagram is sent the file itself.
  if (kind === 'facebook' && !cfg.videoUrl) return { enabled: false, reason: 'META_VIDEO_URL not set — Meta needs a public URL for the MP4 (see host-release-asset.ts)' };
  return { enabled: true };
}

/** Videos a platform published cut short: recorded as posted, and the run fails at the end. */
const cutPosts: string[] = [];

/** What is wrong with the copy a platform shows, or null: 0 seconds means it could not be measured. */
export function shownShort(sent: number, shown: number): string | null {
  if (!shown || !sent || shown >= sent - 2) return null;
  return `${shown} of ${sent} seconds`;
}

function createInstagramAdapter(lexicon?: CaseLexicon): SocialPlatform {
  const gate = metaEnabled('instagram');
  if (!gate.enabled) console.log(`[instagram] disabled: ${gate.reason}`);
  return {
    name: 'instagram',
    enabled: gate.enabled,
    async postVideo(videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      const cfg = metaConfigFromEnv();
      if (!cfg) return null;
      const caption = buildIgCaption(buildCaptionEn(meta, VIDEO_TYPE, lexicon), videoHashtags());
      const result = await publishInstagramReel(cfg, { file: new Uint8Array(readFileSync(videoPath)), caption }, {
        fetch: fetch as never,
        sleep,
        log: (l) => console.log(l),
      });
      const short = shownShort(meta.duration, result.mediaUrl ? getVideoDuration(result.mediaUrl) : 0);
      if (short) {
        cutPosts.push(short);
        console.log(`::error::Instagram shows ${short} (${result.url}) — delete it there by hand`);
      }
      return { url: result.url };
    },
  };
}

function createFacebookAdapter(lexicon?: CaseLexicon): SocialPlatform {
  const gate = metaEnabled('facebook');
  if (!gate.enabled) console.log(`[facebook] disabled: ${gate.reason}`);
  return {
    name: 'facebook',
    enabled: gate.enabled,
    async postVideo(_videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      const cfg = metaConfigFromEnv();
      if (!cfg?.videoUrl) return null;
      const description = buildIgCaption(buildCaptionEn(meta, VIDEO_TYPE, lexicon), videoHashtags());
      const title = VIDEO_TYPE === 'progress' ? `Watchboard Progress Brief — ${meta.date}` : VIDEO_TYPE === 'deepdive' ? `Watchboard Explained — ${meta.trackers[0]?.headline ?? meta.date}` : `Watchboard Daily Brief — ${meta.date}`;
      const result = await publishFacebookVideo(cfg, { videoUrl: cfg.videoUrl, description, title }, { fetch: fetch as never, log: (l) => console.log(l) });
      return { url: result.url };
    },
  };
}

// ── YouTube Shorts adapter (scripts/lib/youtube-publish.ts, #234) ────────────

function createYouTubeAdapter(lexicon?: CaseLexicon): SocialPlatform {
  const cfg = youtubeConfigFromEnv();
  if (!cfg) {
    console.log(
      '[youtube] disabled: YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN not all set',
    );
  }
  return {
    name: 'youtube',
    enabled: Boolean(cfg),
    async postVideo(videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      if (!cfg) return null;
      // The title shows the lead tracker's headline, matching what is on
      // screen — the same rule the Telegram caption follows.
      const lead = meta.trackers[0];
      const result = await publishYouTubeShort(
        cfg,
        {
          videoPath,
          durationSeconds: meta.duration,
          meta: {
            title: buildShortTitle(lead?.headline || `Watchboard daily brief ${meta.date}`),
            description: buildShortDescription(buildCaptionEn(meta, VIDEO_TYPE, lexicon), videoHashtags()),
            tags: videoHashtags().map((h) => h.replace(/^#/, '')),
          },
        },
        {
          fetch: fetch as never,
          readFile: async (path: string) => new Uint8Array(readFileSync(path)),
          log: (l) => console.log(l),
        },
      );
      return { url: result.url };
    },
  };
}

// ── Reddit stub ──────────────────────────────────────────────────────────────

function createRedditAdapter(): SocialPlatform {
  return {
    name: 'reddit',
    enabled: false,
    async postVideo(): Promise<{ url: string } | null> {
      return null;
    },
  };
}

// ── Main ─────────────────────────────────────────────────────────────────────

/**
 * `--lang en` (the default) posts to the English platforms; `--lang es` to
 * the separate Spanish Bluesky account only. Any other language is refused.
 */
export function parseVideoArgs(argv: string[]): { videoPath?: string; dryRun: boolean; lang: 'en' | 'es' } {
  const langAt = argv.indexOf('--lang');
  const rawLang = langAt === -1 ? 'en' : argv[langAt + 1];
  if (rawLang !== 'en' && rawLang !== 'es') {
    throw new Error(`--lang ${rawLang}: video posts are English (English channels) or Spanish (the separate Spanish channels)`);
  }
  const videoPath = argv.find((a, i) => !a.startsWith('--') && !(langAt !== -1 && i === langAt + 1));
  return { videoPath, dryRun: argv.includes('--dry-run'), lang: rawLang };
}

/** The platforms a run posts to: the English ones, or only the Spanish Bluesky account. */
export function platformNamesFor(lang: 'en' | 'es'): string[] {
  return lang === 'es' ? ['bluesky-es'] : ['bluesky', 'instagram', 'facebook', 'youtube', 'reddit'];
}

function platformsFor(lexicon?: CaseLexicon, lang: 'en' | 'es' = 'en'): SocialPlatform[] {
  if (lang === 'es') return [createSpanishBlueskyAdapter()];
  return [
    createBlueskyAdapter(lexicon),
    createInstagramAdapter(lexicon),
    createFacebookAdapter(lexicon),
    createYouTubeAdapter(lexicon),
    createRedditAdapter(),
  ];
}

async function main(): Promise<void> {
  const { videoPath, dryRun, lang } = parseVideoArgs(process.argv.slice(2));

  if (!videoPath) {
    console.error('Usage: post-video-social.ts <video-path> [--dry-run]');
    process.exit(1);
  }

  if (!existsSync(videoPath)) {
    console.error(`[video-social] Video file not found: ${videoPath}`);
    process.exit(1);
  }

  console.log(`[video-social] Video: ${videoPath}`);
  console.log(`[video-social] Dry run: ${dryRun}`);

  const meta = buildVideoMeta(videoPath);
  console.log(`[video-social] Date: ${meta.date}, Trackers: ${meta.trackers.length}, Duration: ${meta.duration}s`);

  // Casing evidence for the sentence-case headlines: the trackers' own prose.
  const lexicon = loadCaseLexicon(join(ROOT, 'trackers'));
  if (lang === 'es' && spanishItemsOf(meta).length === 0) {
    console.log('::notice::No tracker in the brief has a current Spanish headline — nothing to post in Spanish');
    return;
  }
  const platforms = platformsFor(lexicon, lang);

  // Load or create the post record for idempotency
  const existingRecord = loadPostRecord(meta.date);
  // The Telegram step (scripts/telegram-video-post.ts) may have created the
  // record first with only {date, posted}; fill the rest from the initial shape.
  const initial = buildInitialRecord(meta, platforms, lexicon);
  const record: VideoPostRecord = existingRecord
    ? { ...initial, ...existingRecord, posted: existingRecord.posted ?? {} }
    : initial;
  for (const p of platforms) {
    if (p.enabled) record.platforms[p.name] = 'auto';
  }

  // Merge any existing posted entries
  if (existingRecord) {
    console.log(`[video-social] Found existing record for ${meta.date}`);
  }

  if (dryRun) {
    console.log('\n[DRY RUN] Would post to:');
    for (const platform of platforms) {
      const alreadyPosted = record.posted[platform.name];
      if (alreadyPosted) {
        console.log(`  ${platform.name}: SKIP (already posted at ${alreadyPosted.postedAt} -> ${alreadyPosted.url})`);
      } else if (platform.enabled) {
        console.log(`  ${platform.name}: WOULD POST`);
      } else {
        console.log(`  ${platform.name}: DISABLED (stub)`);
      }
    }
    console.log(`\nPost text (Bluesky${lang === 'es' ? ', Spanish account' : ''}):`);
    const text = lang === 'es'
      ? buildBlueskyVideoTextEs({ date: meta.date, trackers: meta.trackers }, briefKind(VIDEO_TYPE)) ?? ''
      : buildBlueskyPostText(meta, VIDEO_TYPE, lexicon);
    console.log(`  ${text.replace(/\n/g, '\n  ')}`);
    console.log(`  (${graphemeLength(text)} graphemes)`);
    console.log(`\nCaption (EN):`);
    console.log(`  ${record.caption_en.replace(/\n/g, '\n  ')}`);

    // Still save the record so manual platforms have the queue file
    savePostRecord(record);
    console.log(`\n[video-social] Queue file saved: ${postRecordPath(meta.date)}`);
    return;
  }

  // Post to each enabled platform
  for (const platform of platforms) {
    if (!platform.enabled) {
      console.log(`[video-social] ${platform.name}: disabled — skipping`);
      continue;
    }

    // Idempotency: skip if already posted today
    if (record.posted[platform.name]) {
      console.log(`[video-social] ${platform.name}: already posted at ${record.posted[platform.name].postedAt} — skipping`);
      continue;
    }

    console.log(`[video-social] ${platform.name}: posting...`);
    try {
      const result = await platform.postVideo(videoPath, meta);
      if (result) {
        record.posted[platform.name] = {
          url: result.url,
          postedAt: new Date().toISOString(),
        };
        console.log(`[video-social] ${platform.name}: success -> ${result.url}`);
      } else {
        console.warn(`[video-social] ${platform.name}: returned null (no post created)`);
      }
    } catch (err) {
      console.warn(`[video-social] ${platform.name}: failed —`, err);
    }

    // Rate limit delay between platforms
    await sleep(PLATFORM_DELAY_MS);
  }

  // Always save the record (even on partial failure)
  savePostRecord(record);
  console.log(`\n[video-social] Record saved: ${postRecordPath(meta.date)}`);

  // Summary — count only this script's enabled platforms: the record can also
  // hold posted.telegram from an earlier run.
  const enabled = platforms.filter(p => p.enabled);
  const missing = enabled.filter(p => !record.posted[p.name]).map(p => p.name);
  console.log(`[video-social] Done. ${enabled.length - missing.length}/${enabled.length} platforms posted.`);
  if (missing.length > 0) {
    // Exit 2 after the record is saved: the workflow step is continue-on-error,
    // and its final gate turns the job red and alerts the private ops chat.
    // A re-run retries only these platforms (the record skips the rest).
    console.log(`::error::Video not posted to: ${missing.join(', ')}`);
    process.exit(2);
  }
  if (cutPosts.length > 0) process.exit(2);
}

// Only when run as a script. Importing this module used to run the whole
// posting pipeline — which is why it had no tests: the first one that imported
// it published a video and then exited the test runner with
// `process.exit unexpectedly called with "1"`.
const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch(err => {
    console.error('[video-social] Fatal error:', err);
    process.exit(1);
  });
}
