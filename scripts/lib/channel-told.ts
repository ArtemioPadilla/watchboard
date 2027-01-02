/**
 * channel-told.ts — whether an alert repeats a message its Telegram channel
 * already has from the tracker updates.
 *
 * told-stories.ts compares an alert with the events on file, by a title that
 * may word the fact another way, and only in English. On 28 Dec 2026 two
 * alerts got past it: "Ukraine strikes inside Russia using its own ballistic
 * missile…" twenty minutes after the update that said so, and in the Spanish
 * channel the attack on Cuba an hour and a quarter after its message. Here the
 * comparison is with what the channel was told, in its own language, for the
 * TOLD_HOURS after it.
 *
 * Read by hand on the 111 alerts of 7-28 December (those since the 18th have a
 * sent log to compare with): six match. Five are the same story told again, one
 * is a later Houthi missile seven hours after a message about four drones. The
 * Cuba headline scores 0.41, so a repeat worded further away still gets through.
 * Pure: no I/O.
 */
import { similarity, type Pool } from '../../src/lib/coverage/cluster.js';
import { cleanHeadline, tokens } from '../../src/lib/coverage/text.js';
import { reportedDeaths } from './telegram-relevance.js';
import type { SentLog } from './telegram-updates.js';

export const TOLD_HOURS = 24;
export const TOLD_SCORE = 0.4;
export const TOLD_MIN_COMMON = 4;

export interface ChannelTold { key: string; messageId: number | null; score: number }

export function toldInChannel(
  title: string, log: SentLog, lang: 'en' | 'es', pool: Pick<Pool, 'idf' | 'distinctiveIdf'>, now: Date = new Date(),
): ChannelTold | null {
  const head = tokens(cleanHeadline(title));
  const deaths = reportedDeaths(title);
  const since = new Date(now.getTime() - TOLD_HOURS * 3_600_000).toISOString();
  let best: ChannelTold | null = null;
  for (const e of log.entries) {
    if (e.status !== 'sent' || !e.post || e.sentAt < since) continue;
    // A Spanish message keeps English titles for the story rules; only its text is what the channel read.
    const texts = [...(lang === 'es' ? [] : [...e.post.titles, ...e.post.said]), e.post.text, ...e.post.updates.map((u) => u.text)];
    // A higher toll is news about the story, not the story again.
    if (deaths > 0 && deaths > Math.max(0, ...texts.map(reportedDeaths))) continue;
    for (const text of texts) {
      const s = similarity(head, tokens(text), pool);
      if (s.common < TOLD_MIN_COMMON || s.score < TOLD_SCORE || (best && s.score <= best.score)) continue;
      best = { key: e.key, messageId: e.telegramMessageId ?? null, score: s.score };
    }
  }
  return best;
}
