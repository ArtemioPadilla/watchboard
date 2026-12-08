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
 *   npx tsx scripts/post-video-social.ts <narrated-es.mp4> --lang es [--dry-run]
 *
 * `--lang es` publishes the Spanish cut (the brief with the Spanish narration)
 * to Bluesky only, as its own post tagged `langs: ['es']`, recorded under
 * `posted['bluesky-es']` in the same post record. Meta, YouTube and Telegram
 * stay English: one account each, and the decision on Meta/YouTube (review
 * 2026-12, V-f) is still open. Review 2026-12, V-04: the Spanish narration
 * was synthesised every night and published nowhere.
 *
 * Environment:
 *   BLUESKY_HANDLE           — Bluesky handle (e.g. watchboard.bsky.social)
 *   BLUESKY_PASSWORD         — App password (not account password)
 *   META_PAGE_ACCESS_TOKEN   — long-lived Page token (instagram_content_publish + pages_manage_posts)
 *   META_IG_USER_ID          — Instagram professional account id (enables the instagram adapter)
 *   META_FB_PAGE_ID          — Facebook Page id (enables the facebook adapter)
 *   META_VIDEO_URL           — public URL of this run's MP4; Meta fetches it (no file upload API for Reels).
 *                              daily-video.yml sets it from scripts/ci/host-release-asset.ts.
 */
import { BskyAgent, RichText } from '@atproto/api';
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { join, basename, resolve } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { todayDateString, PATHS } from './social-types.js';
import { buildIgCaption, metaConfigFromEnv, publishFacebookVideo, publishInstagramReel } from './lib/meta-publish.js';
import { createWithRetry, makeTid } from './lib/bsky-retry.js';
import { disclosureLine, shortDisclosureLine } from '../src/lib/ai-disclosure.js';
import {
  buildShortDescription,
  buildShortTitle,
  publishYouTubeShort,
  youtubeConfigFromEnv,
} from './lib/youtube-publish.js';

// ── Types ────────────────────────────────────────────────────────────────────

export type PostLang = 'en' | 'es';

export interface VideoMeta {
  date: string;
  trackers: Array<{ name: string; slug: string; headline: string; headlineEs?: string }>;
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
  caption_es: string;
  hashtags: string[];
  trackerSlugs: string[];
  trackerHeadlines: Record<string, string>;
  platforms: Record<string, 'auto' | 'manual' | 'stub'>;
  posted: Record<string, { url: string; postedAt: string }>;
}

// ── Constants ────────────────────────────────────────────────────────────────

const BLUESKY_MAX_GRAPHEMES = 300;
const BLUESKY_VIDEO_MAX_BYTES = 50 * 1024 * 1024; // 50MB
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_ATTEMPTS = 60; // 3 minutes max
const PLATFORM_DELAY_MS = 2000;

const ROOT = process.cwd();
const BREAKING_JSON_PATH = join(ROOT, 'video', 'src', 'data', 'breaking.json');
const SOCIAL_DIR = PATHS.socialDir;

// ── Text utilities ───────────────────────────────────────────────────────────

function graphemeLength(text: string): number {
  const segmenter = new Intl.Segmenter();
  return [...segmenter.segment(text)].length;
}

function truncateToGraphemes(text: string, maxGraphemes: number): string {
  const segmenter = new Intl.Segmenter();
  const segments = [...segmenter.segment(text)];
  if (segments.length <= maxGraphemes) return text;
  return segments.slice(0, maxGraphemes - 1).map(s => s.segment).join('') + '\u2026';
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Video metadata ───────────────────────────────────────────────────────────

function loadBreakingData(): { date: string; trackers: Array<{ slug: string; name: string; headline: string; headlineEs?: string }> } {
  if (!existsSync(BREAKING_JSON_PATH)) {
    throw new Error(`Breaking data not found at ${BREAKING_JSON_PATH}`);
  }
  return JSON.parse(readFileSync(BREAKING_JSON_PATH, 'utf8'));
}

function getVideoDuration(videoPath: string): number {
  try {
    const output = execSync(
      `ffprobe -v error -show_entries format=duration -of csv=p=0 "${videoPath}"`,
      { encoding: 'utf8', timeout: 15000 },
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
    trackers: data.trackers.map(t => ({
      name: t.name,
      slug: t.slug,
      headline: t.headline,
      ...(t.headlineEs?.trim() ? { headlineEs: t.headlineEs.trim() } : {}),
    })),
    duration,
    videoPath,
  };
}

// ── Caption generation ───────────────────────────────────────────────────────

type VideoType = 'progress' | 'conflict';
const VIDEO_TYPE: VideoType = (process.env.VIDEO_TYPE === 'progress') ? 'progress' : 'conflict';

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
 */
export function buildCaptionEn(meta: VideoMeta, type: VideoType = VIDEO_TYPE): string {
  const headlines = meta.trackers.map(t => `${t.headline}`).join('\n');
  const label = disclosureLine({ locale: 'en' });
  if (type === 'progress') {
    return `\uD83C\uDF31 Watchboard Progress Brief \u2014 ${meta.date}\n\n${headlines}\n\nhttps://watchboard.dev\n\n${label}`;
  }
  return `Watchboard Daily Brief \u2014 ${meta.date}\n\n${headlines}\n\nhttps://watchboard.dev\n\n${label}`;
}

/**
 * The Spanish caption. It used to be the title and the link and nothing else
 * (`notificaciones.md`: "caption ES vacío"); it now carries every Spanish
 * headline the brief has, and stays empty of English ones.
 */
export function buildCaptionEs(meta: VideoMeta, type: VideoType = VIDEO_TYPE): string {
  const lines = spanishLines(meta).map((l) => l.headline);
  const body = lines.length > 0 ? `${lines.join('\n')}\n\n` : '';
  const label = disclosureLine({ locale: 'es' });
  if (type === 'progress') {
    return `\uD83C\uDF31 Resumen de Progreso Watchboard \u2014 ${meta.date}\n\n${body}https://watchboard.dev\n\n${label}`;
  }
  return `Resumen Diario Watchboard \u2014 ${meta.date}\n\n${body}https://watchboard.dev\n\n${label}`;
}

/** Hashtags for the post record and the Meta captions (same list, one place). */
function videoHashtags(): string[] {
  return VIDEO_TYPE === 'progress'
    ? ['#science', '#progress', '#breakthroughs', '#Watchboard']
    : ['#OSINT', '#geopolitics', '#Watchboard'];
}

// ── Post record (idempotency file) ───────────────────────────────────────────

function postRecordPath(date: string): string {
  if (VIDEO_TYPE === 'progress') {
    return join(SOCIAL_DIR, `video-post-progress-${date}.json`);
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

function buildInitialRecord(meta: VideoMeta, platforms: SocialPlatform[]): VideoPostRecord {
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

  return {
    date: meta.date,
    videoFile,
    narrationFile,
    caption_en: buildCaptionEn(meta),
    caption_es: buildCaptionEs(meta),
    hashtags: videoHashtags(),
    trackerSlugs: meta.trackers.map((t) => t.slug),
    trackerHeadlines: Object.fromEntries(meta.trackers.map((t) => [t.slug, t.headline])),
    platforms: platformMap,
    posted: {},
  };
}

// ── Bluesky adapter ─────────────────────────────────────────────────────────

/** The record key for a Bluesky post in `lang`: `bluesky` for English (as always), `bluesky-es` for Spanish. */
export function blueskyPlatformName(lang: PostLang): string {
  return lang === 'en' ? 'bluesky' : `bluesky-${lang}`;
}

function createBlueskyAdapter(lang: PostLang = 'en'): SocialPlatform {
  const handle = process.env.BLUESKY_HANDLE;
  const password = process.env.BLUESKY_PASSWORD;
  const enabled = Boolean(handle && password);

  return {
    name: blueskyPlatformName(lang),
    enabled,

    async postVideo(videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      if (!handle || !password) {
        console.warn('[bluesky] Missing BLUESKY_HANDLE or BLUESKY_PASSWORD — skipping');
        return null;
      }

      const agent = new BskyAgent({ service: 'https://bsky.social' });
      await agent.login({ identifier: handle, password });
      console.log(`[bluesky] Logged in as ${handle}`);

      const postText = buildBlueskyPostText(meta, lang);
      const altText = lang === 'es'
        ? `Resumen diario de Watchboard del ${meta.date}, narrado en español. Incluye: ${meta.trackers.map(t => t.name).join(', ')}.`
        : `Watchboard Daily Intelligence Brief for ${meta.date}. Covers: ${meta.trackers.map(t => t.name).join(', ')}.`;

      // Attempt video upload, fall back to text-only
      const videoEmbed = await uploadAndProcessVideo(agent, videoPath, altText);

      if (videoEmbed) {
        return createBlueskyPost(agent, handle, postText, videoEmbed, lang);
      }

      // Fallback: post with external link card
      console.warn('[bluesky] Video upload failed — falling back to link card');
      const linkEmbed = await createLinkCardEmbed(agent, meta, lang);
      return createBlueskyPost(agent, handle, postText, linkEmbed, lang);
    },
  };
}

/**
 * The Bluesky post text. Spanish uses only the Spanish headlines
 * (`spanishLines`). The footer carries the short AI label line (E6-01); it is
 * reserved before the headlines are fitted, so a long day drops headlines,
 * never the label.
 */
export function buildBlueskyPostText(meta: VideoMeta, lang: PostLang = 'en'): string {
  const header = lang === 'es' ? `\ud83d\udcca ${meta.date} \u00b7 en espa\u00f1ol` : `\ud83d\udcca ${meta.date}`;
  const footer = `\ud83d\udd17 watchboard.dev\n${shortDisclosureLine({ locale: lang })}`;
  const skeleton = `${header}\n\n\n\n${footer}`;
  const skeletonLen = graphemeLength(skeleton);

  // Budget for headlines: total limit minus skeleton
  let headlineBudget = BLUESKY_MAX_GRAPHEMES - skeletonLen;
  const lines: string[] = [];

  const items = lang === 'es' ? spanishLines(meta) : meta.trackers;
  for (const t of items) {
    const line = `\u2022 ${t.name}: ${t.headline}`;
    const lineLen = graphemeLength(line) + 1; // +1 for newline
    if (lineLen > headlineBudget) {
      // Try to fit a truncated version
      if (headlineBudget > 10) {
        lines.push(truncateToGraphemes(line, headlineBudget - 1));
      }
      break;
    }
    lines.push(line);
    headlineBudget -= lineLen;
  }

  return `${header}\n\n${lines.join('\n')}\n\n${footer}`;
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
      aspectRatio: { width: 1920, height: 1080 },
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
  lang: PostLang = 'en',
): Promise<Record<string, unknown>> {
  const first = lang === 'es' ? spanishLines(meta)[0] : meta.trackers[0];
  const embed: Record<string, unknown> = {
    $type: 'app.bsky.embed.external',
    external: {
      uri: lang === 'es' ? 'https://watchboard.dev/es/' : 'https://watchboard.dev',
      title: lang === 'es' ? `Resumen Diario Watchboard \u2014 ${meta.date}` : `Watchboard Daily Brief \u2014 ${meta.date}`,
      description: first
        ? first.headline.slice(0, 300)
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

async function createBlueskyPost(
  agent: BskyAgent,
  handle: string,
  text: string,
  embed: Record<string, unknown> | null,
  lang: PostLang = 'en',
): Promise<{ url: string } | null> {
  try {
    const rt = new RichText({ text });
    await rt.detectFacets(agent);

    const record: Record<string, unknown> = {
      text: rt.text,
      facets: rt.facets,
      // Language tag, so feeds and translation filters treat the English
      // and Spanish posts as what they are (accesibilidad-traducciones.md T10).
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
  if (!cfg.videoUrl) return { enabled: false, reason: 'META_VIDEO_URL not set — Meta needs a public URL for the MP4 (see host-release-asset.ts)' };
  return { enabled: true };
}

function createInstagramAdapter(): SocialPlatform {
  const gate = metaEnabled('instagram');
  if (!gate.enabled) console.log(`[instagram] disabled: ${gate.reason}`);
  return {
    name: 'instagram',
    enabled: gate.enabled,
    async postVideo(_videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      const cfg = metaConfigFromEnv();
      if (!cfg?.videoUrl) return null;
      const caption = buildIgCaption(buildCaptionEn(meta), videoHashtags());
      const result = await publishInstagramReel(cfg, { videoUrl: cfg.videoUrl, caption }, {
        fetch: fetch as never,
        sleep,
        log: (l) => console.log(l),
      });
      return { url: result.url };
    },
  };
}

function createFacebookAdapter(): SocialPlatform {
  const gate = metaEnabled('facebook');
  if (!gate.enabled) console.log(`[facebook] disabled: ${gate.reason}`);
  return {
    name: 'facebook',
    enabled: gate.enabled,
    async postVideo(_videoPath: string, meta: VideoMeta): Promise<{ url: string } | null> {
      const cfg = metaConfigFromEnv();
      if (!cfg?.videoUrl) return null;
      const description = buildIgCaption(buildCaptionEn(meta), videoHashtags());
      const title = VIDEO_TYPE === 'progress' ? `Watchboard Progress Brief — ${meta.date}` : `Watchboard Daily Brief — ${meta.date}`;
      const result = await publishFacebookVideo(cfg, { videoUrl: cfg.videoUrl, description, title }, { fetch: fetch as never, log: (l) => console.log(l) });
      return { url: result.url };
    },
  };
}

// ── YouTube Shorts adapter (scripts/lib/youtube-publish.ts, #234) ────────────

function createYouTubeAdapter(): SocialPlatform {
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
            description: buildShortDescription(buildCaptionEn(meta), videoHashtags()),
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

export function parseVideoArgs(argv: string[]): { videoPath?: string; dryRun: boolean; lang: PostLang } {
  const langAt = argv.indexOf('--lang');
  const rawLang = langAt === -1 ? 'en' : argv[langAt + 1];
  if (rawLang !== 'en' && rawLang !== 'es') throw new Error(`--lang must be en|es, got ${rawLang}`);
  const videoPath = argv.find((a, i) => !a.startsWith('--') && !(langAt !== -1 && i === langAt + 1));
  return { videoPath, dryRun: argv.includes('--dry-run'), lang: rawLang };
}

/**
 * Which adapters a run uses. English: every destination, as always. Spanish:
 * Bluesky alone — the other destinations are one English account each.
 */
function platformsFor(lang: PostLang): SocialPlatform[] {
  if (lang === 'es') return [createBlueskyAdapter('es')];
  return [
    createBlueskyAdapter('en'),
    createInstagramAdapter(),
    createFacebookAdapter(),
    createYouTubeAdapter(),
    createRedditAdapter(),
  ];
}

async function main(): Promise<void> {
  const { videoPath, dryRun, lang } = parseVideoArgs(process.argv.slice(2));

  if (!videoPath) {
    console.error('Usage: post-video-social.ts <video-path> [--lang en|es] [--dry-run]');
    process.exit(1);
  }

  if (!existsSync(videoPath)) {
    console.error(`[video-social] Video file not found: ${videoPath}`);
    process.exit(1);
  }

  console.log(`[video-social] Video: ${videoPath}`);
  console.log(`[video-social] Dry run: ${dryRun}`);

  const meta = buildVideoMeta(videoPath);
  console.log(`[video-social] Date: ${meta.date}, Trackers: ${meta.trackers.length}, Duration: ${meta.duration}s, Lang: ${lang}`);

  // A Spanish cut exists only when narrate-elevenlabs.ts found a current
  // Spanish headline in this same breaking.json. If none is here, the two
  // disagree: say so loudly rather than post Spanish audio under no Spanish text.
  if (lang === 'es' && spanishLines(meta).length === 0) {
    console.log('::error::Spanish cut given, but no tracker in breaking.json has a Spanish headline — not posting it');
    process.exit(2);
  }

  const platforms = platformsFor(lang);

  // Load or create the post record for idempotency
  const existingRecord = loadPostRecord(meta.date);
  // The Telegram step (scripts/telegram-video-post.ts) may have created the
  // record first with only {date, posted}; fill the rest from the initial shape.
  const initial = buildInitialRecord(meta, platforms);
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
    console.log(`\nPost text (Bluesky):`);
    console.log(`  ${buildBlueskyPostText(meta, lang).replace(/\n/g, '\n  ')}`);
    console.log(`  (${graphemeLength(buildBlueskyPostText(meta, lang))} graphemes)`);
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
