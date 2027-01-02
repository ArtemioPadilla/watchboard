/**
 * push-notices.ts — what the browser alerts of "Urgent news" announce.
 *
 * The same decision as the English Telegram channel, taken once: a message
 * there is an alert here, and what is only written into a message alerts
 * nobody in either place. telegram-notify.yml writes push-notices.json beside
 * its sent logs (branch state/telegram, public) and the Worker's cron reads it
 * from there (worker/handlers/cron.ts), so no secret is involved and an alert
 * does not wait for the site's next deploy.
 *
 * Pure: no I/O.
 */
import type { SentEntry, SentLog } from './telegram-updates.js';
import { clipAtWord } from './breaking-digest.js';
import { deathsOfTheStory } from './telegram-relevance.js';

/** Older messages are no longer news to a phone. */
export const NOTICE_HOURS = 24;
export const NOTICE_MAX = 30;
export const NOTICE_BODY_LIMIT = 180;

export interface PushNotice {
  /** The update's key: one notice, one id. */
  id: string;
  at: string;
  /** Every topic whose readers it is for: the one that told it and those that brought the same story. */
  trackers: string[];
  /** Names its headline says that a reader can follow by themselves (Wikidata ids; headline-names.ts). */
  names?: string[];
  /** Guids of the site feed (rss.xml) for the same events, so "Every update" does not tell them again. */
  guids: string[];
  title: string;
  body: string;
  url: string;
  /** The photo of the first of its events that has one; without it the alert shows the topic's card. */
  image?: string;
}
export interface PushNoticesFile { version: 1; notices: PushNotice[] }

const trackerOf = (e: SentEntry) => e.key.split('::')[1] ?? '';
export const feedGuid = (tracker: string, eventId: string) => `https://watchboard.dev/${tracker}/#event-${eventId}`;

export function buildPushNotices(log: SentLog, now: Date, pictureOf: (tracker: string, eventId: string) => string | undefined = () => undefined, namesOf: (tracker: string, eventIds: readonly string[], title: string) => string[] = () => []): PushNoticesFile {
  const since = new Date(now.getTime() - NOTICE_HOURS * 3_600_000).toISOString();
  const notices = log.entries
    .filter((e) => e.status === 'sent' && e.post && e.sentAt >= since && e.key.startsWith('hourly::'))
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
    .slice(0, NOTICE_MAX)
    .map((e): PushNotice => {
      const post = e.post!;
      const also = log.entries
        .filter((o) => (o.status === 'merged' && o.telegramMessageId === e.telegramMessageId) || (o.status === 'duplicate' && o.reason === `same story as ${e.key}`))
        .map(trackerOf);
      const title = post.titles[0];
      const rest = post.text.startsWith(title) ? post.text.slice(title.length).replace(/^[.\s]+/, '') : post.text;
      // "kill at least 12" over "killed at least 10": two tolls of two moments. The headline alone is right.
      const clash = [deathsOfTheStory(title), deathsOfTheStory(rest)].every((n) => n > 1) && deathsOfTheStory(title) !== deathsOfTheStory(rest);
      const names = namesOf(post.tracker, post.eventIds, title);
      const image = post.eventIds.map((id) => pictureOf(post.tracker, id)).find(Boolean);
      return {
        id: e.key, at: e.sentAt, trackers: [...new Set([post.tracker, ...also])].filter(Boolean),
        ...(names.length ? { names } : {}),
        guids: post.eventIds.map((id) => feedGuid(post.tracker, id)),
        title, body: clash ? '' : clipAtWord(rest || title, NOTICE_BODY_LIMIT),
        url: `${post.url ?? `https://watchboard.dev/${post.tracker}/`}?utm_source=push&utm_medium=notification&utm_campaign=urgent`,
        ...(image ? { image } : {}),
      };
    });
  return { version: 1, notices };
}
