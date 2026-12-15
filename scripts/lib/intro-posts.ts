/**
 * intro-posts.ts — the pinned intro of each public channel (2026-12-15).
 *
 * One short post per channel says what Watchboard is, what tiers 1–4 mean,
 * that summaries are AI-written from cited sources, and links the methodology
 * page. The texts live in src/data/intro-posts.json so the owner can edit
 * them; scripts/pin-intro.ts (pin-intro.yml, manual) posts and pins them:
 *
 *   Telegram  sendMessage (plain text) + pinChatMessage (disable_notification)
 *   Bluesky   app.bsky.feed.post, then `pinnedPost` on the profile record
 *             (app.bsky.actor.profile/self), keeping every other field
 *
 * Idempotent: when the channel's pinned message already has the same text,
 * nothing is sent. A changed text is posted and pinned anew; on Telegram the
 * older pin stays until someone unpins it (Telegram keeps several pins, and
 * the bot cannot tell an older intro from a pin a person made).
 *
 * Destinations: the public channels only — TELEGRAM_CHANNEL_ID and
 * BLUESKY_HANDLE in English, TELEGRAM_CHANNEL_ID_ES and BLUESKY_HANDLE_ES in
 * Spanish. Never TELEGRAM_ALERT_CHAT_ID (the private ops chat): a channel id
 * equal to it is refused, as is a Spanish id equal to an English one.
 */
import { readFileSync } from 'node:fs';
import { graphemeLength, BSKY_MAX_GRAPHEMES, type BskyLinkFacet } from './alert-format.js';
import { createPostOnce, type BskyRecordClient, type RetryDeps } from './bsky-retry.js';

export type IntroLang = 'en' | 'es';
export interface IntroTexts { telegram: string; bluesky: string }
export type IntroPosts = Record<IntroLang, IntroTexts>;

export const INTRO_POSTS_PATH = 'src/data/intro-posts.json';
/** Telegram's limit for a text message. */
export const TELEGRAM_TEXT_MAX = 4096;
export const METHODOLOGY_URL: Readonly<Record<IntroLang, string>> = {
  en: 'https://watchboard.dev/methodology/',
  es: 'https://watchboard.dev/es/methodology/',
};

/** Problems with the texts, or [] when they can be published. */
export function introProblems(data: unknown): string[] {
  const out: string[] = [];
  const d = data as Partial<Record<IntroLang, Partial<IntroTexts>>> | null;
  for (const lang of ['en', 'es'] as const) {
    for (const platform of ['telegram', 'bluesky'] as const) {
      const text = d?.[lang]?.[platform];
      const where = `${lang}.${platform}`;
      if (typeof text !== 'string' || !text.trim()) { out.push(`${where}: missing`); continue; }
      if (!text.includes(METHODOLOGY_URL[lang])) out.push(`${where}: does not link ${METHODOLOGY_URL[lang]}`);
      if (/<\/?[a-z][^>]*>/i.test(text)) out.push(`${where}: contains HTML (the posts are plain text)`);
      if (platform === 'bluesky' && graphemeLength(text) > BSKY_MAX_GRAPHEMES) {
        out.push(`${where}: ${graphemeLength(text)} graphemes, Bluesky allows ${BSKY_MAX_GRAPHEMES}`);
      }
      if (platform === 'telegram' && text.length > TELEGRAM_TEXT_MAX) out.push(`${where}: ${text.length} characters, Telegram allows ${TELEGRAM_TEXT_MAX}`);
    }
  }
  return out;
}

export function loadIntroPosts(path: string = INTRO_POSTS_PATH): IntroPosts {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const problems = introProblems(data);
  if (problems.length) throw new Error(`${path}: ${problems.join('; ')}`);
  return { en: data.en, es: data.es };
}

/** Same post: equal after trimming and collapsing whitespace (Telegram trims). */
export function sameText(a: string | undefined | null, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return typeof a === 'string' && norm(a) === norm(b);
}

const utf8 = (s: string) => Buffer.byteLength(s, 'utf8');

/** Link facets for every http(s) URL in the text (UTF-8 byte offsets). */
export function linkFacets(text: string): BskyLinkFacet[] {
  const out: BskyLinkFacet[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s)]+/g)) {
    const uri = m[0].replace(/[.,;:!?]+$/, '');
    const byteStart = utf8(text.slice(0, m.index));
    out.push({ index: { byteStart, byteEnd: byteStart + utf8(uri) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri }] });
  }
  return out;
}

export type PinResult =
  | { status: 'unchanged' }
  | { status: 'would-post' }
  | { status: 'pinned'; id: string }
  | { status: 'failed'; error: string; posted?: string };

// ── Telegram ────────────────────────────────────────────────────────────────

/**
 * Post and pin the intro on a Telegram channel, unless its pinned message
 * already has this text. `dryRun` reads (getChat) but never writes.
 */
export async function pinTelegramIntro(opts: {
  token: string; chatId: string; text: string; dryRun: boolean; fetchFn?: typeof fetch; apiBase?: string;
}): Promise<PinResult> {
  const { token, chatId, text, dryRun, fetchFn = fetch, apiBase = 'https://api.telegram.org' } = opts;
  const call = async (method: string, body: Record<string, unknown>) => {
    const res = await fetchFn(`${apiBase}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const json = await res.json().catch(() => null) as { ok?: boolean; result?: Record<string, unknown>; description?: string } | null;
    if (!res.ok || json?.ok !== true) throw new Error(`${method}: HTTP ${res.status}${json?.description ? ` ${json.description}` : ''}`);
    return json.result ?? {};
  };
  let pinned: string | undefined;
  try {
    const chat = await call('getChat', { chat_id: chatId });
    pinned = (chat.pinned_message as { text?: string } | undefined)?.text;
  } catch (err) {
    return { status: 'failed', error: String(err instanceof Error ? err.message : err) };
  }
  if (sameText(pinned, text)) return { status: 'unchanged' };
  if (dryRun) return { status: 'would-post' };
  let messageId: number;
  try {
    const msg = await call('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
    if (typeof msg.message_id !== 'number') throw new Error('sendMessage: no message_id');
    messageId = msg.message_id;
  } catch (err) {
    return { status: 'failed', error: String(err instanceof Error ? err.message : err) };
  }
  try {
    await call('pinChatMessage', { chat_id: chatId, message_id: messageId, disable_notification: true });
  } catch (err) {
    return { status: 'failed', error: String(err instanceof Error ? err.message : err), posted: String(messageId) };
  }
  return { status: 'pinned', id: String(messageId) };
}

// ── Bluesky ─────────────────────────────────────────────────────────────────

/** The repo calls the pin needs (BskyAgent's com.atproto.repo fits). */
export interface IntroBskyClient extends BskyRecordClient {
  /** The record with its value; rejects when it does not exist. */
  getRecordValue(input: { repo: string; collection: string; rkey: string }): Promise<{ uri: string; cid?: string; value: Record<string, unknown> }>;
  putRecord(input: {
    repo: string; collection: string; rkey: string; record: Record<string, unknown>; swapRecord?: string;
  }): Promise<{ uri: string; cid: string }>;
}

const PROFILE = { collection: 'app.bsky.actor.profile', rkey: 'self' } as const;

/** `at://did/collection/rkey` → its parts, or null. */
export function parseAtUri(uri: unknown): { repo: string; collection: string; rkey: string } | null {
  const m = typeof uri === 'string' ? /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri) : null;
  return m ? { repo: m[1], collection: m[2], rkey: m[3] } : null;
}

/**
 * Post the intro and pin it on the profile, unless the pinned post already
 * has this text. The profile is rewritten with every field it had, only
 * `pinnedPost` changed, and `swapRecord` set so a concurrent profile edit
 * fails instead of being overwritten. `dryRun` reads but never writes.
 */
export async function pinBlueskyIntro(opts: {
  client: IntroBskyClient; text: string; lang: IntroLang; dryRun: boolean;
  now?: () => Date; retry?: RetryDeps;
}): Promise<PinResult> {
  const { client, text, lang, dryRun } = opts;
  let profile: { cid?: string; value: Record<string, unknown> } = { value: {} };
  try {
    profile = await client.getRecordValue({ repo: client.did, ...PROFILE });
  } catch {
    // No profile record yet: it is created with only the pin.
  }
  const pinned = parseAtUri((profile.value.pinnedPost as { uri?: unknown } | undefined)?.uri);
  if (pinned && pinned.repo === client.did && pinned.collection === 'app.bsky.feed.post') {
    try {
      const post = await client.getRecordValue(pinned);
      if (sameText(post.value.text as string | undefined, text)) return { status: 'unchanged' };
    } catch {
      // The pinned post was deleted: post a new one.
    }
  }
  if (dryRun) return { status: 'would-post' };
  let post: { uri: string; cid: string };
  try {
    post = await createPostOnce(client, {
      text, facets: linkFacets(text), langs: [lang], createdAt: (opts.now ?? (() => new Date()))().toISOString(),
    }, opts.retry ?? { sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
  } catch (err) {
    return { status: 'failed', error: String(err instanceof Error ? err.message : err) };
  }
  try {
    await client.putRecord({
      repo: client.did, ...PROFILE,
      record: { ...profile.value, $type: 'app.bsky.actor.profile', pinnedPost: { uri: post.uri, cid: post.cid } },
      ...(profile.cid ? { swapRecord: profile.cid } : {}),
    });
  } catch (err) {
    return { status: 'failed', error: String(err instanceof Error ? err.message : err), posted: post.uri };
  }
  return { status: 'pinned', id: post.uri };
}

// ── Destinations ────────────────────────────────────────────────────────────

type Env = Record<string, string | undefined>;
const val = (env: Env, k: string) => (env[k] ?? '').trim();

export interface IntroTarget {
  lang: IntroLang;
  platform: 'telegram' | 'bluesky';
  /** Telegram chat id, or the Bluesky handle. */
  dest: string | null;
  /** Bluesky app password. */
  password?: string;
  /** Why this target is skipped (missing secret) or refused (wrong destination). */
  skip?: string;
  refuse?: string;
}

/**
 * Where each intro goes, from the environment. Missing secrets are a skip
 * (warning); a destination equal to the private ops chat, or a Spanish one
 * equal to an English one, is refused.
 */
export function introTargets(env: Env): IntroTarget[] {
  const ops = val(env, 'TELEGRAM_ALERT_CHAT_ID');
  const tgEn = val(env, 'TELEGRAM_CHANNEL_ID');
  const tgEs = val(env, 'TELEGRAM_CHANNEL_ID_ES');
  const bsEn = val(env, 'BLUESKY_HANDLE').replace(/^@/, '');
  const bsEs = val(env, 'BLUESKY_HANDLE_ES').replace(/^@/, '');
  const hasToken = !!val(env, 'TELEGRAM_BOT_TOKEN');
  const tg = (lang: IntroLang, dest: string, name: string): IntroTarget => {
    const t: IntroTarget = { lang, platform: 'telegram', dest: dest || null };
    if (!dest || !hasToken) t.skip = `${dest ? 'TELEGRAM_BOT_TOKEN' : name} not set`;
    else if (ops && dest === ops) t.refuse = `${name} equals TELEGRAM_ALERT_CHAT_ID — the intro never goes to the private ops chat`;
    else if (lang === 'es' && dest === tgEn) t.refuse = 'TELEGRAM_CHANNEL_ID_ES equals TELEGRAM_CHANNEL_ID — refusing to post Spanish to the English channel';
    return t;
  };
  const bs = (lang: IntroLang, handle: string, pwName: string, name: string): IntroTarget => {
    const password = val(env, pwName);
    const t: IntroTarget = { lang, platform: 'bluesky', dest: handle || null, ...(password ? { password } : {}) };
    if (!handle || !password) t.skip = `${name}/${pwName} not set`;
    else if (lang === 'es' && handle.toLowerCase() === bsEn.toLowerCase()) t.refuse = 'BLUESKY_HANDLE_ES equals BLUESKY_HANDLE — refusing to post Spanish to the English account';
    return t;
  };
  return [
    tg('en', tgEn, 'TELEGRAM_CHANNEL_ID'),
    bs('en', bsEn, 'BLUESKY_PASSWORD', 'BLUESKY_HANDLE'),
    tg('es', tgEs, 'TELEGRAM_CHANNEL_ID_ES'),
    bs('es', bsEs, 'BLUESKY_PASSWORD_ES', 'BLUESKY_HANDLE_ES'),
  ];
}
