#!/usr/bin/env tsx
/**
 * bluesky-post.ts
 *
 * Posts Watchboard updates to Bluesky via AT Protocol.
 * Reads today's social queue (same format as Twitter poster) and posts
 * due entries to Bluesky. Replaces the banned Twitter posting pipeline.
 *
 * Can also read directly from the site RSS feed for standalone use.
 *
 * Queue mode publishes by rules (owner decision O5, 2026-12-15): entries the
 * rules approved go out, anything still waiting for a human is settled
 * (`settlePending`), and right before posting `blueskyPostGate` drops what is
 * not English, a second contested post of the day, or a post that contradicts
 * or repeats the tracker's recent posts. At most one post per 45 minutes
 * (`BLUESKY_MIN_GAP_MS`); the rest wait for the next slot. Every post says
 * `langs: ['en']` and shows the most specific link (the event page) with a
 * link facet that carries the full UTM URL.
 *
 * `--account es` (2026-12-15) runs the same loop for the SEPARATE Spanish
 * account: only `lang: 'es'` entries, `langs: ['es']`, its own spacing,
 * contested cap and consistency history (`platform: 'bluesky_es'`), the
 * Spanish AI label. The English run takes only `lang: 'en'` entries, so
 * neither account ever posts or drops the other's. Without the Spanish
 * secrets the Spanish run is a warning and touches nothing.
 *
 * Usage:
 *   npx tsx scripts/bluesky-post.ts [--dry-run] [--from-rss] [--account es]
 *
 * Environment:
 *   BLUESKY_HANDLE   — Bluesky handle (e.g. watchboard.bsky.social)
 *   BLUESKY_PASSWORD  — App password (not account password)
 *   BLUESKY_HANDLE_ES / BLUESKY_PASSWORD_ES — the Spanish account (--account es)
 */
import {
  loadBudget, saveBudget, loadHistory, saveHistory,
  loadQueue, saveQueue, todayDateString,
  type QueueEntry,
} from './social-types.js';
import {
  markPostedOn, markDroppedOn, queueDatesToRead, selectDueAcross, selectMissedAcross, CATCH_UP_MS,
  lastPostedAt, spacingWaitMs, BLUESKY_MIN_GAP_MS,
  type TrackedEntry, type QueueFile,
} from './lib/social-due.js';
import { loadUnverifiedEventPaths } from './lib/unverified-events-node.js';
import { blueskyPostGate, settlePending, stripLeadingEmoji, fitWhole, linkDisplay, SOCIAL_LANGUAGE } from './lib/social-judge.js';
import { recordBlueskyPost } from './lib/social-budget.js';
import { platformLink } from './lib/social-links.js';
import { labelLine, withBlueskyLabel } from './lib/social-disclosure.js';
import { stripDisclosure } from '../src/lib/ai-disclosure.js';
import { BskyAgent, RichText } from '@atproto/api';
import { readFileSync, existsSync, statSync } from 'fs';
import { join, basename } from 'path';
import { pathToFileURL } from 'url';
import { postKey, recentOwnPostIndex, duplicateOfPosted, postedRefs, type FeedAgentLike } from './lib/bluesky-feed-dedupe.js';
import { missingSpanishWarning, spanishBlueskyProblem, spanishChannels } from './lib/spanish-channels.js';

// ── Constants ─────────────────────────────────────────────────────────────────

const BLUESKY_MAX_LENGTH = 300;
const BLUESKY_MAX_GRAPHEMES = 300;
const THREAD_DELAY_MS = 2000;
const POST_DELAY_MS = 3000;
/** English-account posts are English (owner decision 2026-12-14); --from-rss uses it. */
const POST_LANGS = [SOCIAL_LANGUAGE];

/** Which Bluesky account a queue run posts as. */
export type QueueAccount = 'en' | 'es';
const PLATFORM: Record<QueueAccount, 'bluesky' | 'bluesky_es'> = { en: 'bluesky', es: 'bluesky_es' };

// ── RSS types (for --from-rss mode) ──────────────────────────────────────────

interface RSSItem {
  title: string;
  link: string;
  description: string;
  category: 'breaking' | 'daily';
  pubDate: string;
  slug: string;
}

// ── Bluesky client ────────────────────────────────────────────────────────────

async function getBlueskyAgent(account: QueueAccount = 'en'): Promise<BskyAgent | null> {
  const es = account === 'es' ? spanishChannels(process.env).bluesky : null;
  const handle = account === 'es' ? es?.handle : process.env.BLUESKY_HANDLE;
  const password = account === 'es' ? es?.password : process.env.BLUESKY_PASSWORD;
  if (!handle || !password) {
    console.log(account === 'es' ? missingSpanishWarning('bluesky', 'queue posts') : '[bluesky] Missing BLUESKY_HANDLE or BLUESKY_PASSWORD — skipping');
    return null;
  }
  const agent = new BskyAgent({ service: 'https://bsky.social' });
  await agent.login({ identifier: handle, password });
  console.log(`[bluesky] Logged in as ${handle}`);
  return agent;
}

// ── Text formatting ───────────────────────────────────────────────────────────

/**
 * Counts graphemes (Bluesky's char unit) using Intl.Segmenter.
 */
function graphemeLength(text: string): number {
  const segmenter = new Intl.Segmenter();
  return [...segmenter.segment(text)].length;
}

/**
 * Truncate text to fit within a grapheme budget, appending '…' if truncated.
 */
function truncateToGraphemes(text: string, maxGraphemes: number): string {
  const segmenter = new Intl.Segmenter();
  const segments = [...segmenter.segment(text)];
  if (segments.length <= maxGraphemes) return text;
  return segments.slice(0, maxGraphemes - 1).map(s => s.segment).join('') + '…';
}

// fitWhole and linkDisplay live with the judge, which checks what Bluesky will really show.
export { fitWhole, linkDisplay };

/** UTF-8 byte offsets, as Bluesky facets count them. */
const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: Array<Record<string, unknown>>;
}

/**
 * Make "🔗 <display>" in `text` link to `uri`. Facet detection would link a
 * shortened display to a truncated URL (and drop the UTM parameters), so any
 * facet overlapping it is replaced.
 */
export function withLinkFacet(text: string, facets: readonly Facet[] | undefined, display: string, uri: string): Facet[] {
  const marker = `🔗 ${display}`;
  const at = text.lastIndexOf(marker);
  const kept = [...(facets ?? [])];
  if (at < 0) return kept;
  const byteStart = utf8Length(text.slice(0, at + '🔗 '.length));
  const byteEnd = byteStart + utf8Length(display);
  return [
    ...kept.filter((f) => f.index.byteEnd <= byteStart || f.index.byteStart >= byteEnd),
    { index: { byteStart, byteEnd }, features: [{ $type: 'app.bsky.richtext.facet#link', uri }] },
  ].sort((a, b) => a.index.byteStart - b.index.byteStart);
}

/**
 * Extract the tracker slug from a watchboard.dev URL.
 */
function extractSlug(url: string): string {
  const match = url.match(/watchboard\.dev\/([^/#?]+)/);
  return match?.[1] ?? '';
}

/**
 * Get emoji for a tracker from its config, falling back to 📊.
 */
function getTrackerEmoji(slug: string): string {
  const trackerPath = join(process.cwd(), 'trackers', slug, 'tracker.json');
  try {
    if (existsSync(trackerPath)) {
      const config = JSON.parse(readFileSync(trackerPath, 'utf8'));
      return config.icon || config.emoji || '📊';
    }
  } catch { /* ignore */ }
  return '📊';
}

/**
 * Format a post for Bluesky from queue entry data.
 * Format: "{emoji} {title}\n\n{description}\n\n🔗 {link shown}\n{AI label}"
 *
 * The link and the AI label line (E6-01) are the skeleton, reserved before the
 * text is fitted: a long post loses whole sentences from the end, never the
 * label, and is never cut inside a word or a sentence (the video posts' "Iran
 * His…", audit 2026-12-14). The link shown is the entry's own — the event page
 * when there is one, not the tracker home (item 12).
 */
export function formatBlueskyPost(
  title: string,
  description: string,
  link: string,
  emoji: string,
  lang?: string,
): string {
  const linkText = `🔗 ${linkDisplay(link)}\n${labelLine(lang)}`;
  // RSS descriptions already end with the long label; the short one replaces it.
  description = stripDisclosure(description).trim();
  // Queue entries pass their first line as the title and the whole text as
  // the description, so a one-line entry repeated itself, cut short at the
  // grapheme budget ("Title.\n\nTitle…", 18 of 40 posts in Dec 2026). Only
  // what follows the title is description.
  if (description.startsWith(title)) description = description.slice(title.length).trim();

  // One leading emoji: the tracker's, unless the text already starts with one.
  const lead = stripLeadingEmoji(title) !== title ? '' : `${emoji} `;
  const body = description ? `${title}\n\n${description}` : title;
  const budget = BLUESKY_MAX_GRAPHEMES - graphemeLength(`${lead}\n\n${linkText}`);
  return `${lead}${fitWhole(body, budget)}\n\n${linkText}`;
}

/** Last post of a thread: the text, the link, and the AI label when it fits (E6-01). */
export function threadLastPost(text: string, link: string, lang?: string): string {
  return withBlueskyLabel(`${text}\n\n🔗 ${linkDisplay(link)}`, lang, BLUESKY_MAX_GRAPHEMES);
}

// ── Bluesky posting ───────────────────────────────────────────────────────────

/**
 * Create a RichText object with auto-detected links and mentions.
 */
async function createRichText(agent: BskyAgent, text: string): Promise<RichText> {
  const rt = new RichText({ text });
  await rt.detectFacets(agent);
  return rt;
}

/**
 * Fetch an image from URL and upload as a blob for embedding.
 */
async function uploadImageBlob(
  agent: BskyAgent,
  imageUrl: string,
): Promise<{ blob: any; mimeType: string } | null> {
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) {
      console.warn(`[bluesky] Image fetch failed (${res.status}): ${imageUrl}`);
      return null;
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    const mimeType = res.headers.get('content-type') ?? 'image/png';

    // Bluesky blob size limit is 1MB
    if (buffer.length > 1_000_000) {
      console.warn(`[bluesky] Image too large (${(buffer.length / 1024).toFixed(0)}KB), skipping`);
      return null;
    }

    const uploaded = await agent.uploadBlob(buffer, { encoding: mimeType });
    return { blob: uploaded.data.blob, mimeType };
  } catch (err) {
    console.warn(`[bluesky] Image upload failed:`, err);
    return null;
  }
}

/**
 * Create an external embed card (link preview with optional thumbnail).
 */
async function createExternalEmbed(
  agent: BskyAgent,
  url: string,
  title: string,
  description: string,
  imageUrl?: string | null,
): Promise<any> {
  let thumb: any = undefined;
  if (imageUrl) {
    const result = await uploadImageBlob(agent, imageUrl);
    if (result) thumb = result.blob;
  }

  return {
    $type: 'app.bsky.embed.external',
    external: {
      uri: url,
      title: title.slice(0, 300),
      description: description.slice(0, 300),
      ...(thumb ? { thumb } : {}),
    },
  };
}

/**
 * Post a single skeet to Bluesky.
 * Returns the URI and CID of the created post (needed for threading).
 */
async function postSkeet(
  agent: BskyAgent,
  text: string,
  options?: {
    root?: { uri: string; cid: string };
    parent?: { uri: string; cid: string };
    embed?: any;
    /** BCP-47 language of the text; Bluesky uses it for feeds and translation. */
    langs?: string[];
    /** The full URL behind the "🔗 <shown>" line (see withLinkFacet). */
    link?: string;
  },
): Promise<{ uri: string; cid: string } | null> {
  try {
    const rt = await createRichText(agent, text);
    const facets = options?.link
      ? withLinkFacet(rt.text, rt.facets as Facet[] | undefined, linkDisplay(options.link), options.link)
      : rt.facets;
    const record: Record<string, unknown> = {
      text: rt.text,
      facets,
      createdAt: new Date().toISOString(),
    };
    if (options?.parent) {
      record.reply = {
        root: options.root ?? options.parent,
        parent: options.parent,
      };
    }
    if (options?.embed) {
      record.embed = options.embed;
    }
    if (options?.langs && options.langs.length > 0) {
      record.langs = options.langs;
    }
    const result = await agent.post(record);
    return { uri: result.uri, cid: result.cid };
  } catch (err) {
    console.error('[bluesky] Post failed:', err);
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Video posting ────────────────────────────────────────────────────────────

const VIDEO_MAX_BYTES = 50 * 1024 * 1024; // 50MB
const VIDEO_POLL_INTERVAL_MS = 3000;
const VIDEO_POLL_MAX_ATTEMPTS = 60;

/**
 * Upload and post a video to Bluesky using service auth for video.bsky.app.
 * Handles: service auth token → upload → job polling → post creation.
 */
export async function postWithVideo(
  agent: BskyAgent,
  videoPath: string,
  text: string,
  altText?: string,
): Promise<{ uri: string; cid: string } | null> {
  const fileSize = statSync(videoPath).size;
  if (fileSize > VIDEO_MAX_BYTES) {
    console.warn(`[bluesky] Video too large (${(fileSize / 1024 / 1024).toFixed(1)}MB > 50MB)`);
    return null;
  }

  const did = agent.session?.did;
  if (!did) {
    console.warn('[bluesky] No active session — cannot upload video');
    return null;
  }

  // Service auth token (session accessJwt is rejected by video.bsky.app)
  const serviceAuth = await agent.com.atproto.server.getServiceAuth({
    aud: 'did:web:video.bsky.app',
    lxm: 'app.bsky.video.uploadVideo',
    exp: Math.floor(Date.now() / 1000) + 60 * 30,
  });
  const videoToken = serviceAuth.data.token;

  const videoBuffer = readFileSync(videoPath);
  const filename = basename(videoPath);
  const uploadUrl = `https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(did)}&name=${encodeURIComponent(filename)}`;

  console.log(`[bluesky] Uploading video (${(fileSize / 1024 / 1024).toFixed(1)}MB)...`);
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${videoToken}`,
      'Content-Type': 'video/mp4',
    },
    body: videoBuffer,
  });

  if (!uploadRes.ok) {
    const body = await uploadRes.text().catch(() => '');
    console.warn(`[bluesky] Video upload failed (${uploadRes.status}): ${body}`);
    return null;
  }

  const uploadData = await uploadRes.json() as { jobId: string };
  if (!uploadData.jobId) {
    console.warn('[bluesky] Video upload response missing jobId');
    return null;
  }

  console.log(`[bluesky] Video uploaded, polling job ${uploadData.jobId}...`);

  // Poll for processing completion
  let blobRef: unknown = null;
  for (let attempt = 0; attempt < VIDEO_POLL_MAX_ATTEMPTS; attempt++) {
    await sleep(VIDEO_POLL_INTERVAL_MS);
    try {
      const statusUrl = `https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(uploadData.jobId)}`;
      const statusRes = await fetch(statusUrl, {
        headers: { 'Authorization': `Bearer ${videoToken}` },
      });
      if (!statusRes.ok) continue;

      const statusData = await statusRes.json() as { jobStatus: { state: string; blob?: unknown; error?: string; message?: string } };
      const state = statusData.jobStatus?.state;

      if (state === 'JOB_STATE_COMPLETED') {
        blobRef = statusData.jobStatus.blob;
        break;
      }
      if (state === 'JOB_STATE_FAILED') {
        console.warn(`[bluesky] Video processing failed: ${statusData.jobStatus.error || statusData.jobStatus.message}`);
        return null;
      }
      if (attempt % 5 === 0) {
        console.log(`[bluesky] Processing... (${attempt + 1}/${VIDEO_POLL_MAX_ATTEMPTS}, state: ${state})`);
      }
    } catch (err) {
      console.warn(`[bluesky] Poll error (attempt ${attempt + 1}):`, err);
    }
  }

  if (!blobRef) {
    console.warn('[bluesky] Video processing timed out');
    return null;
  }

  const embed = {
    $type: 'app.bsky.embed.video',
    video: blobRef,
    alt: altText ?? '',
    aspectRatio: { width: 1920, height: 1080 },
  };

  return postSkeet(agent, truncateToGraphemes(text, BLUESKY_MAX_GRAPHEMES), { embed });
}

// ── RSS parsing (for --from-rss mode) ─────────────────────────────────────────

function parseRSSItems(xmlText: string): RSSItem[] {
  const items: RSSItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match;

  while ((match = itemRegex.exec(xmlText)) !== null) {
    const itemXml = match[1];
    const getTag = (tag: string): string => {
      const tagMatch = itemXml.match(new RegExp(`<${tag}>(.*?)</${tag}>`, 's'));
      return tagMatch ? tagMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
    };

    const link = getTag('link');
    const category = getTag('category') as 'breaking' | 'daily';

    // Decode XML entities
    const decodeEntities = (s: string): string =>
      s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
       .replace(/&quot;/g, '"').replace(/&apos;/g, "'");

    items.push({
      title: decodeEntities(getTag('title')),
      link,
      description: decodeEntities(getTag('description')),
      category,
      pubDate: getTag('pubDate'),
      slug: extractSlug(link),
    });
  }

  return items;
}

// ── Queue mode (main) ─────────────────────────────────────────────────────────

export interface PostFromQueueDeps {
  getAgent?: () => Promise<BskyAgent | null>;
  /** The English account (default) or the separate Spanish one. */
  account?: QueueAccount;
  /** Environment for the Spanish account check; process.env by default. */
  env?: Record<string, string | undefined>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Spacing between posts; BLUESKY_MIN_GAP_MS unless a test needs otherwise. */
  minGapMs?: number;
  /** Event-page paths of events marked unverified (default: read from trackers/). */
  unverifiedEvents?: ReadonlySet<string>;
}

export async function postFromQueue(dryRun: boolean, deps: PostFromQueueDeps = {}): Promise<void> {
  const wait = deps.sleep ?? sleep;
  const now = (deps.now ?? (() => new Date()))();
  const account = deps.account ?? 'en';
  const platform = PLATFORM[account];
  const lang = account === 'es' ? 'es' : SOCIAL_LANGUAGE;
  const postLangs = [lang];
  const tag = account === 'es' ? '[bluesky-es]' : '[bluesky]';
  if (account === 'es' && !dryRun) {
    // No Spanish account: nothing is read, settled or written.
    const env = deps.env ?? process.env;
    if (!spanishChannels(env).bluesky) {
      console.log(missingSpanishWarning('bluesky', 'queue posts'));
      return;
    }
    const problem = spanishBlueskyProblem(env);
    if (problem) {
      console.log(`::error::${problem}`);
      return;
    }
  }
  const budget = loadBudget();
  const history = loadHistory();
  const unverifiedEvents = deps.unverifiedEvents ?? loadUnverifiedEventPaths(now);
  // Yesterday's file too: a slot GitHub never ran (60 of 120 in November)
  // is posted by the next run instead of being lost at midnight.
  const files: QueueFile[] = queueDatesToRead(now).map(date => ({ date, entries: loadQueue(date) as TrackedEntry[] }));

  if (files.every(f => f.entries.length === 0)) {
    console.log(`${tag} No queue for ${files.map(f => f.date).join(' or ')}`);
    return;
  }

  // No budget gate: Bluesky is free. budget.json is X's (scripts/lib/social-budget.ts).

  // Normalize legacy field names
  for (const entry of files.flatMap(f => f.entries)) {
    const raw = entry as unknown as Record<string, unknown>;
    if (!raw.tracker && raw.trackerSlug) {
      raw.tracker = raw.trackerSlug;
      delete raw.trackerSlug;
    }
    delete raw.platform;
    delete raw.trackerName;
  }

  // Nothing waits for a human any more: an entry still in pending_review or
  // held (written before 2026-12-15, or edited in /social/) is approved by
  // the rules or dropped with the reason.
  const touched = new Set<QueueFile>();
  for (const f of files) {
    for (const e of f.entries) {
      if (settlePending(e)) {
        touched.add(f);
        console.log(`${tag} settled ${e.tracker}/${e.type}/${e.lang}: ${e.status}${e.dropReason ? ` (${e.dropReason})` : ''}`);
      }
    }
  }

  // Find due posts. Per-platform tracking (scripts/lib/social-due.ts): an
  // entry X already posted is still due here, and vice versa. Rule-approved
  // entries are Bluesky's to post; X waits for a human.
  // Each account takes only entries in its own language.
  const dueOpts = { allowAutoApproved: true, allowRulesApproved: true, maxLatenessMs: CATCH_UP_MS, languages: [lang] };
  for (const { file, entry } of selectMissedAcross(files, platform, now, dueOpts)) {
    const reason = `not posted within the ${CATCH_UP_MS / 3_600_000} h catch-up window (slot ${entry.publishAt})`;
    console.log(`::warning::${tag} ${entry.tracker}/${entry.type}/${entry.lang} (${file.date}): ${reason}`);
    markDroppedOn(entry, platform, reason);
    touched.add(file);
  }
  const due = selectDueAcross(files, platform, now, dueOpts);

  console.log(`${tag} ${due.length} posts due (${files.map(f => `${f.entries.length} in ${f.date}`).join(', ')})`);
  const saveTouched = () => { for (const f of touched) saveQueue(f.date, f.entries); };
  if (due.length === 0) {
    if (!dryRun) saveTouched();
    return;
  }

  let lastAt = lastPostedAt(files, history, platform);
  const gapMs = deps.minGapMs ?? BLUESKY_MIN_GAP_MS;
  // The week's queue files: an event page goes out once per account, and a
  // sibling tracker's copy of a story already posted is not posted again
  // (scripts/lib/bluesky-feed-dedupe.ts duplicateOfPosted).
  const olderEntries = Array.from({ length: 6 }, (_, i) => new Date(now.getTime() - (i + 2) * 86_400_000).toISOString().slice(0, 10))
    .flatMap((date) => loadQueue(date) as TrackedEntry[]);
  const repeatOf = (entry: QueueEntry) =>
    duplicateOfPosted(entry, postedRefs([...olderEntries, ...files.flatMap((f) => f.entries)], platform), now);
  const minutesSince = (t: number) => Math.round((now.getTime() - t) / 60_000);

  if (dryRun) {
    console.log('\n[DRY RUN] Would post:');
    for (const { entry } of due) {
      const gate = repeatOf(entry) ?? blueskyPostGate(entry, { priors: history, now, platform, unverifiedEvents });
      if (gate) {
        console.log(`\n  [drop ${entry.type}/${entry.lang}] ${entry.tracker}: ${gate}`);
        continue;
      }
      if (spacingWaitMs(lastAt, now, gapMs) > 0) {
        console.log(`\n  [wait ${entry.type}/${entry.lang}] ${entry.tracker}: last post ${lastAt === null ? '?' : minutesSince(lastAt)} min ago`);
        continue;
      }
      const emoji = getTrackerEmoji(entry.tracker);
      const formatted = formatBlueskyPost(
        entry.text.split('\n')[0],
        entry.text,
        entry.link,
        emoji,
        entry.lang,
      );
      console.log(`\n  [${entry.type}/${entry.lang}] ${entry.tracker}:`);
      console.log(`  ${formatted.replace(/\n/g, '\n  ')}`);
      console.log(`  (${graphemeLength(formatted)} graphemes)`);
      lastAt = now.getTime();
    }
    return;
  }

  const agent = await (deps.getAgent ?? (() => getBlueskyAgent(account)))();
  if (!agent) return;

  // Persist after every post: a crash or a cancelled job between two posts
  // must not lose the record of the first one (spec §6 F3c).
  const persist = (file: QueueFile) => { saveQueue(file.date, file.entries); saveBudget(budget); saveHistory(history); };
  saveTouched();

  // The account's own feed is the record of truth for "already posted": it
  // survives a failed push of queue-*.json, which the file state does not.
  // 48 h, because the catch-up reads yesterday's file as well.
  const feedIndex = await recentOwnPostIndex(
    agent as unknown as FeedAgentLike, agent.session?.did ?? '', Date.now(), 48 * 3600_000,
  );
  const linkFor = (entry: QueueEntry): string => platformLink(entry.link, platform, entry);
  const firstPostText = (entry: QueueEntry, emoji: string): string =>
    entry.threadTweets && entry.threadTweets.length > 0
      ? fitWhole(
        entry.threadTweets.length === 1 ? threadLastPost(entry.threadTweets[0], linkFor(entry), entry.lang) : entry.threadTweets[0],
        BLUESKY_MAX_GRAPHEMES,
      )
      : formatBlueskyPost(entry.text.split('\n')[0], entry.text, entry.link, emoji, entry.lang);

  // The injected clock in tests; the real one in production (they agree there).
  const stamp = () => (deps.now ? now : new Date()).toISOString();
  const record = (file: QueueFile, entry: TrackedEntry, uri: string) => {
    markPostedOn(entry, platform, { id: uri, at: stamp() });
    // The budget's Bluesky counter is the English account's (social-budget.ts).
    if (platform === 'bluesky') recordBlueskyPost(budget);
    history.push({
      tweetId: uri,
      date: file.date,
      tracker: entry.tracker,
      type: entry.type,
      voice: entry.voice,
      lang: entry.lang,
      text: entry.text,
      cost: 0,
      utmClicks: 0,
      publishedAt: entry.postedAt ?? stamp(),
      platform,
    });
    persist(file);
  };

  let posted = 0;
  let waiting = 0;

  for (const { file, entry } of due) {
    try {
      const emoji = getTrackerEmoji(entry.tracker);
      const imageUrl = entry.image || entry.memegenUrl;
      const link = linkFor(entry);

      const existing = feedIndex.get(postKey(firstPostText(entry, emoji)));
      if (existing) {
        // History was written by the run that published it; counting here
        // would double it.
        markPostedOn(entry, platform, { id: existing, at: new Date().toISOString() });
        console.log(`::notice::${tag} ${entry.tracker}/${entry.type}/${entry.lang} already on the feed (${existing}) — marked posted, not re-posted`);
        persist(file);
        continue;
      }

      const gate = repeatOf(entry) ?? blueskyPostGate(entry, { priors: history, now, platform, unverifiedEvents });
      if (gate) {
        markDroppedOn(entry, platform, gate);
        console.log(`::notice::${tag} dropped ${entry.tracker}/${entry.type}/${entry.lang}: ${gate}`);
        persist(file);
        continue;
      }

      if (spacingWaitMs(lastAt, now, gapMs) > 0) {
        waiting++;
        continue;
      }

      if (entry.threadTweets && entry.threadTweets.length > 0) {
        // Post thread
        let parentRef: { uri: string; cid: string } | undefined;
        let rootRef: { uri: string; cid: string } | undefined;
        let threadPosted = 0;

        for (let i = 0; i < entry.threadTweets.length; i++) {
          const isLast = i === entry.threadTweets.length - 1;
          const tweetText = isLast
            ? threadLastPost(entry.threadTweets[i], link, entry.lang)
            : entry.threadTweets[i];

          // Fit each thread post without cutting a sentence.
          const postText = fitWhole(tweetText, BLUESKY_MAX_GRAPHEMES);

          // Add embed card to first post if image available
          let embed: any = undefined;
          if (i === 0 && imageUrl) {
            embed = await createExternalEmbed(
              agent, link, entry.text.split('\n')[0],
              entry.text.slice(0, 200), imageUrl,
            );
          }

          const result = await postSkeet(agent, postText, {
            root: rootRef,
            parent: parentRef,
            embed,
            langs: postLangs,
            ...(isLast ? { link } : {}),
          });

          if (result) {
            if (!rootRef) {
              rootRef = result;
              entry.tweetId = result.uri; // store Bluesky URI in tweetId field
            }
            parentRef = result;
            threadPosted++;
          }
          await wait(THREAD_DELAY_MS);
        }

        if (threadPosted === 0) {
          console.error(`[bluesky] Thread failed entirely: ${entry.tracker}/${entry.type}`);
        } else if (threadPosted < entry.threadTweets.length) {
          console.warn(`[bluesky] Thread partial: ${entry.tracker}/${entry.type} (${threadPosted}/${entry.threadTweets.length})`);
        } else {
          console.log(`[bluesky] Thread posted: ${entry.tracker}/${entry.type} (${entry.threadTweets.length} posts)`);
        }

        // Only mark as posted if at least one thread post succeeded
        if (threadPosted > 0 && rootRef) {
          record(file, entry, rootRef.uri);
          posted++;
          lastAt = now.getTime();
        }
      } else {
        // Single post
        const formatted = formatBlueskyPost(
          entry.text.split('\n')[0],
          entry.text,
          entry.link,
          emoji,
          entry.lang,
        );

        // Create embed card with link preview
        let embed: any = undefined;
        try {
          embed = await createExternalEmbed(
            agent, link,
            entry.text.split('\n')[0],
            entry.text.slice(0, 200),
            imageUrl,
          );
        } catch (err) {
          console.warn(`[bluesky] Embed creation failed, posting without:`, err);
        }

        const result = await postSkeet(agent, formatted, { embed, langs: postLangs, link });
        console.log(`${tag} Posted: ${entry.tracker}/${entry.type}/${entry.lang} → ${result?.uri ?? 'FAILED'}${imageUrl ? ' (with image)' : ''}`);

        // Only mark as posted if the post succeeded
        if (result?.uri) {
          record(file, entry, result.uri);
          posted++;
          lastAt = now.getTime();
        }
      }
      await wait(POST_DELAY_MS);
    } catch (err) {
      console.error(`[bluesky] Failed: ${entry.tracker}/${entry.type}:`, err);
    }
  }

  // Save all state
  for (const f of files) if (f.entries.length > 0) saveQueue(f.date, f.entries);
  saveBudget(budget);
  saveHistory(history);

  if (waiting > 0) {
    console.log(`${tag} ${waiting} due entr${waiting === 1 ? 'y waits' : 'ies wait'} for a later slot: at most one post per ${gapMs / 60_000} min${lastAt === null ? '' : ` (last ${minutesSince(lastAt)} min ago)`}.`);
  }
  console.log(account === 'es'
    ? `${tag} Done. ${posted}/${due.length} posted.`
    : `${tag} Done. ${posted}/${due.length} posted (${budget.bluesky?.posts ?? 0} this month; Bluesky is not charged to the X budget).`);
}

// ── RSS mode ──────────────────────────────────────────────────────────────────

async function postFromRSS(dryRun: boolean): Promise<void> {
  const rssPath = join(process.cwd(), 'dist', 'rss.xml');
  if (!existsSync(rssPath)) {
    console.log('[bluesky] No RSS feed found at dist/rss.xml — run a build first');
    return;
  }

  const xml = readFileSync(rssPath, 'utf8');
  const items = parseRSSItems(xml);
  const today = todayDateString();

  // Filter to today's items only
  const todayItems = items.filter(item => {
    const itemDate = new Date(item.pubDate).toISOString().slice(0, 10);
    return itemDate === today;
  });

  if (todayItems.length === 0) {
    console.log(`[bluesky] No RSS items for ${today}`);
    return;
  }

  console.log(`[bluesky] Found ${todayItems.length} RSS items for ${today}`);

  // Breaking news gets individual posts; daily digests could be threaded
  const breaking = todayItems.filter(i => i.category === 'breaking');
  const daily = todayItems.filter(i => i.category === 'daily');

  if (dryRun) {
    console.log('\n[DRY RUN] Would post from RSS:');
    for (const item of breaking) {
      const emoji = getTrackerEmoji(item.slug);
      const post = formatBlueskyPost(item.title, item.description, item.link, emoji);
      console.log(`\n  [BREAKING] ${item.slug}:`);
      console.log(`  ${post.replace(/\n/g, '\n  ')}`);
      console.log(`  (${graphemeLength(post)} graphemes)`);
    }
    if (daily.length > 0) {
      console.log(`\n  [DAILY DIGEST THREAD] ${daily.length} tracker updates`);
      for (const item of daily) {
        const emoji = getTrackerEmoji(item.slug);
        const post = formatBlueskyPost(item.title, item.description, item.link, emoji);
        console.log(`\n  ${item.slug}:`);
        console.log(`  ${post.replace(/\n/g, '\n  ')}`);
        console.log(`  (${graphemeLength(post)} graphemes)`);
      }
    }
    return;
  }

  const agent = await getBlueskyAgent();
  if (!agent) return;

  let posted = 0;

  // Post breaking news as individual posts
  for (const item of breaking) {
    const emoji = getTrackerEmoji(item.slug);
    const text = formatBlueskyPost(item.title, item.description, item.link, emoji);

    let embed: any = undefined;
    try {
      embed = await createExternalEmbed(agent, item.link, item.title, item.description.slice(0, 200));
    } catch { /* post without embed */ }

    const result = await postSkeet(agent, text, { embed, langs: POST_LANGS, link: item.link });
    if (result) {
      console.log(`[bluesky] Breaking: ${item.slug} → ${result.uri}`);
      posted++;
    }
    await sleep(POST_DELAY_MS);
  }

  // Post daily digests as a thread
  if (daily.length > 0) {
    const headerText = `📊 Watchboard Daily Digest — ${today}\n\n${daily.length} tracker updates today.\n\n🔗 watchboard.dev`;
    let parentRef: { uri: string; cid: string } | undefined;
    let rootRef: { uri: string; cid: string } | undefined;

    const headerResult = await postSkeet(agent, headerText, { langs: POST_LANGS });
    if (headerResult) {
      rootRef = headerResult;
      parentRef = headerResult;
      console.log(`[bluesky] Digest thread header → ${headerResult.uri}`);
      posted++;
    }

    for (const item of daily) {
      if (!parentRef) break;
      const emoji = getTrackerEmoji(item.slug);
      const text = formatBlueskyPost(item.title, item.description, item.link, emoji);

      const result = await postSkeet(agent, text, { root: rootRef, parent: parentRef, langs: POST_LANGS, link: item.link });
      if (result) {
        parentRef = result;
        posted++;
      }
      await sleep(THREAD_DELAY_MS);
    }
    console.log(`[bluesky] Digest thread: ${daily.length} updates posted`);
  }

  console.log(`[bluesky] Done. ${posted} posts from RSS.`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const fromRSS = process.argv.includes('--from-rss');
  const i = process.argv.indexOf('--account');
  const account: QueueAccount = i >= 0 && process.argv[i + 1] === 'es' ? 'es' : 'en';

  if (fromRSS) {
    // The RSS feed is English: never the Spanish account.
    if (account === 'es') { console.log('::error::--from-rss posts English only; not with --account es'); process.exitCode = 1; return; }
    await postFromRSS(dryRun);
  } else {
    await postFromQueue(dryRun, { account });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error('[bluesky] Fatal error:', err);
    process.exit(1);
  });
}
