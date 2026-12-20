/**
 * spanish-channels.ts — the Spanish social channels, kept apart from the
 * English ones (owner, 2026-12-15: "¿podemos tener tanto canales en español
 * como en inglés?").
 *
 * The existing channels — Telegram @watchboard_dev (TELEGRAM_CHANNEL_ID) and
 * Bluesky @watchboard.bsky.social (BLUESKY_HANDLE) — stay English-only: their
 * audience came for English content (owner decision 2026-12-14). Spanish goes
 * to separate accounts, configured with three secrets:
 *
 *   TELEGRAM_CHANNEL_ID_ES   the Spanish Telegram channel (the same bot,
 *                            TELEGRAM_BOT_TOKEN, must be an admin of it)
 *   BLUESKY_HANDLE_ES        the Spanish Bluesky account
 *   BLUESKY_PASSWORD_ES      an app password of that account
 *
 * Until they exist every Spanish path is a no-op with a `::warning::`
 * (`missingSpanishWarning`). Routing rules, enforced by every caller:
 *   - Spanish text goes only to the Spanish channels, English only to the
 *     English ones (`isSameDestination` refuses a Spanish id equal to an
 *     English one, so a mis-set secret cannot cross languages);
 *   - infra alerts still go only to TELEGRAM_ALERT_CHAT_ID.
 *
 * Copy: Mexican/neutral Spanish, sentence case, "tracker" as the product term
 * (the site's translation glossary). Figures stay the tracker's own.
 *
 * Setup: docs/runbooks/secrets-and-variables.md, "Canales en español".
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordedTranslationHash, servedLocaleData } from '../../src/lib/locale-data.js';
import { extractFigures, figureSet, isGrounded } from './social-judge.js';
import { toSpanishLink } from './social-links.js';

export const SITE = 'https://watchboard.dev';

/** The secrets the Spanish channels read (names only; values never logged). */
export const SPANISH_SECRETS = {
  telegram: 'TELEGRAM_CHANNEL_ID_ES',
  blueskyHandle: 'BLUESKY_HANDLE_ES',
  blueskyPassword: 'BLUESKY_PASSWORD_ES',
} as const;

export const RUNBOOK = 'docs/runbooks/secrets-and-variables.md, "Canales en español"';

type Env = Record<string, string | undefined>;

export interface SpanishChannels {
  /** Chat id of the Spanish Telegram channel, or null when not configured. */
  telegramChatId: string | null;
  /** Credentials of the Spanish Bluesky account, or null when not configured. */
  bluesky: { handle: string; password: string } | null;
}

const val = (env: Env, k: string) => (env[k] ?? '').trim();

/** Which Spanish channels are configured. Never the English secrets. */
export function spanishChannels(env: Env): SpanishChannels {
  const chat = val(env, SPANISH_SECRETS.telegram);
  const handle = val(env, SPANISH_SECRETS.blueskyHandle);
  const password = val(env, SPANISH_SECRETS.blueskyPassword);
  return {
    telegramChatId: chat || null,
    bluesky: handle && password ? { handle, password } : null,
  };
}

/**
 * Why a Spanish destination must not be used, or null. A Spanish channel
 * that is the English channel or the private ops chat would send Spanish to
 * English readers (or posts to ops): refused, whatever else is configured.
 */
export function spanishTelegramProblem(env: Env): string | null {
  const es = val(env, SPANISH_SECRETS.telegram);
  if (!es) return null;
  for (const other of ['TELEGRAM_CHANNEL_ID', 'TELEGRAM_CHAT_ID', 'TELEGRAM_ALERT_CHAT_ID']) {
    if (val(env, other) && val(env, other) === es) return `${SPANISH_SECRETS.telegram} equals ${other} — refusing to post Spanish there`;
  }
  return null;
}

export function spanishBlueskyProblem(env: Env): string | null {
  const es = val(env, SPANISH_SECRETS.blueskyHandle).toLowerCase().replace(/^@/, '');
  const en = val(env, 'BLUESKY_HANDLE').toLowerCase().replace(/^@/, '');
  if (es && en && es === en) return `${SPANISH_SECRETS.blueskyHandle} equals BLUESKY_HANDLE — refusing to post Spanish to the English account`;
  return null;
}

/** The one warning line for a Spanish channel that is not configured. */
export function missingSpanishWarning(channel: 'telegram' | 'bluesky', what: string): string {
  const names = channel === 'telegram'
    ? SPANISH_SECRETS.telegram
    : `${SPANISH_SECRETS.blueskyHandle}/${SPANISH_SECRETS.blueskyPassword}`;
  return `::warning::${names} not set — ${what} not posted to the Spanish ${channel === 'telegram' ? 'Telegram channel' : 'Bluesky account'} (setup: ${RUNBOOK})`;
}

// ── Copy ─────────────────────────────────────────────────────────────────────

const ES_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "12 dic", or "12 dic 2025" outside the current year (null for a non-date). */
export function esShortDate(iso: string | undefined, now: Date): string | null {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const label = `${Number(m[3])} ${ES_MONTHS[Number(m[2]) - 1]}`;
  return Number(m[1]) === now.getUTCFullYear() ? label : `${label} ${m[1]}`;
}

/** "14 dic 2026" — the full date, for captions. */
export function esLongDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${Number(m[3])} ${ES_MONTHS[Number(m[2]) - 1]} ${m[1]}` : date;
}

/** The tier scale in Spanish (src/lib/source-tiers.ts TIER_SCALE). */
export const TIER_WORD_ES: Readonly<Record<number, string>> = {
  1: 'oficial',
  2: 'medio principal',
  3: 'institucional',
  4: 'sin verificar',
};

/** `/es/<slug>/` — every non-draft tracker has it (src/pages/es/[tracker]/index.astro). */
export function spanishTrackerUrl(slug: string, query?: string): string {
  return `${SITE}/es/${slug}/${query ? `?${query}` : ''}`;
}

/** A tracker dashboard link → its /es/ page (social-links.ts, re-exported here). */
export { toSpanishLink };

/** Whether a link is an English-only event page (`/<slug>/events/<…>`). */
export function isEnglishEventPage(link: string): boolean {
  try {
    const u = new URL(link);
    return `${u.protocol}//${u.host}` === SITE && /^\/[a-z0-9-]+\/events\//.test(u.pathname);
  } catch {
    return false;
  }
}

// ── Is it Spanish? ───────────────────────────────────────────────────────────

const ES_WORDS = /\b(el|la|los|las|del|de|que|por|para|con|una|un|tras|según|sobre|ante|entre|sus|más|año|años|también|en|se|al|es|fue|han|ha)\b/gi;
const EN_WORDS = /\b(the|of|and|to|is|for|on|with|after|as|by|from|at|says|said|over|into|its|was|were|has|have|in)\b/gi;

/** A sentence that reads as Spanish: Spanish function words clearly ahead of English ones. */
export function looksSpanish(text: string): boolean {
  const es = (text.match(ES_WORDS) ?? []).length + (/[áéíóúñ¿¡]/i.test(text) ? 1 : 0);
  const en = (text.match(EN_WORDS) ?? []).length;
  return es >= 3 && es > en * 2;
}

/** Longest Spanish summary kept on a digest (the English one is cut at 280). */
export const SUMMARY_ES_MAX = 320;
export const SUMMARY_ES_MIN = 30;

/**
 * The agent's Spanish summary, if it can be published: a string of
 * SUMMARY_ES_MIN..SUMMARY_ES_MAX characters that reads as Spanish, is not the
 * English text, and asserts no figure the English summary does not have
 * (12,484 and 12.484 are the same figure). Anything else is refused with the
 * reason — no Spanish post rather than a wrong one.
 */
export function checkSpanishSummary(raw: unknown, english: string): { ok: true; text: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, reason: 'no Spanish summary' };
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length < SUMMARY_ES_MIN) return { ok: false, reason: `Spanish summary too short (${text.length} chars)` };
  if (text.length > SUMMARY_ES_MAX) return { ok: false, reason: `Spanish summary too long (${text.length} > ${SUMMARY_ES_MAX})` };
  if (text.toLowerCase() === english.replace(/\s+/g, ' ').trim().toLowerCase()) return { ok: false, reason: 'Spanish summary equals the English one' };
  if (!looksSpanish(text)) return { ok: false, reason: 'Spanish summary does not read as Spanish' };
  const known = figureSet(english);
  const extra = extractFigures(text).filter((f) => !isGrounded(f, known));
  if (extra.length) return { ok: false, reason: `Spanish summary has figures the English one does not: ${extra.join(', ')}` };
  return { ok: true, text };
}

// ── Served translations ──────────────────────────────────────────────────────

/**
 * What the site serves for a tracker's `data-es/<rel>` (the same rule as
 * src/lib/data.ts, see src/lib/locale-data.ts: the translation of today's
 * English text, with today's values spliced in), else null. Read errors are
 * null.
 */
export function servedSpanishFile(trackerDir: string, rel: string): unknown {
  try {
    const enPath = join(trackerDir, 'data', rel);
    const esPath = join(trackerDir, 'data-es', rel);
    const hashesPath = join(trackerDir, 'translation-hashes.json');
    if (!existsSync(enPath) || !existsSync(esPath) || !existsSync(hashesPath)) return null;
    const enBytes = readFileSync(enPath);
    const recorded = recordedTranslationHash(JSON.parse(readFileSync(hashesPath, 'utf8')), 'es', rel);
    const enData = JSON.parse(enBytes.toString('utf8'));
    const localeData = JSON.parse(readFileSync(esPath, 'utf8'));
    const served = servedLocaleData({
      rel,
      recorded,
      englishBytesHash: () => createHash('sha256').update(enBytes).digest('hex'),
      enData,
      localeData,
    });
    return served === undefined ? null : served;
  } catch {
    return null;
  }
}
