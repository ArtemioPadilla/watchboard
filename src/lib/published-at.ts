/**
 * published-at.ts — at what time the source a story cites was published
 * (plan 9.2). Events carry a day; a reader who has to act on them needs to
 * know whether the news is of the morning or of last night.
 *
 * The time is the source's own (`publishedAt` on an event's source, written
 * by scripts/settle-published.ts from the feed or the page, never by a model)
 * and shows for 48 hours: after that the day is enough.
 *
 * Pure but for `installPublished`, which rewrites the UTC time of the page in
 * the reader's own zone.
 */
import type { Locale } from '../i18n/translations';
import type { Source } from './schemas';

const HOUR = 3_600_000;
export const PUBLISHED_HOURS = 48;

const WORD: Record<Locale, string> = { en: 'published', es: 'publicado', fr: 'publié', pt: 'publicado' };
const YOUR_TIME: Record<Locale, string> = { en: 'In your time zone', es: 'En tu zona horaria', fr: 'Dans votre fuseau horaire', pt: 'No seu fuso horário' };
const TAG: Record<Locale, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

/**
 * When the first of an event's sources came out, if that was on the event's
 * day or the one after. An older page is background, not the news of that day.
 */
export function firstPublished(sources: readonly Pick<Source, 'publishedAt'>[], day: string): string | undefined {
  const from = Date.parse(`${day}T00:00:00Z`) - 14 * HOUR; // the day starts 14 hours earlier in the Pacific
  return sources.map((s) => s.publishedAt)
    .filter((p): p is string => !!p && Date.parse(p) >= from && Date.parse(p) < from + 14 * HOUR + PUBLISHED_HOURS * HOUR)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

export function isRecent(iso: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(iso);
  return age >= -HOUR && age <= PUBLISHED_HOURS * HOUR;
}

/** "published 14:10 UTC"; with the day when it is not the event's: "publicado 24 dic, 01:05 UTC". Without `zone`, the reader's own. */
export function publishedLabel(iso: string, day: string, locale: Locale, zone?: string): string {
  const at = new Date(iso);
  const part = (o: Intl.DateTimeFormatOptions, tag: string) => new Intl.DateTimeFormat(tag, { ...o, timeZone: zone }).format(at);
  const time = part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en-GB');
  const own = part({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA');
  const date = own === day ? '' : `${part({ day: 'numeric', month: 'short' }, TAG[locale]).replace(/\bde /, '').replace(/\./g, '')}, `;
  return `${WORD[locale]} ${date}${time}${zone === 'UTC' ? ' UTC' : ''}`;
}

/** In the browser: the reader's own time, and nothing once it is two days old (the page may be older than that). */
export function installPublished(doc: Document, now: Date = new Date()): void {
  for (const el of doc.querySelectorAll<HTMLTimeElement>('time[data-published]')) {
    const iso = el.dateTime;
    if (!isRecent(iso, now)) { el.parentElement!.hidden = true; continue; }
    const locale = (doc.documentElement.lang.slice(0, 2) in WORD ? doc.documentElement.lang.slice(0, 2) : 'en') as Locale;
    el.title = `${YOUR_TIME[locale]} · ${publishedLabel(iso, el.dataset.published!, locale, 'UTC')}`;
    el.textContent = publishedLabel(iso, el.dataset.published!, locale);
  }
}
