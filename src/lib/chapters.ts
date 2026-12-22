/**
 * chapters.ts — a topic's eras as chapters to read in order (plan 2.3). Each
 * has a name, the days it covers and the map's window for them, in the same
 * model as the map's own bar (time-window.ts).
 *
 * The days come from how people write dates: 3,089 of 7,400 events say only a
 * year, and hundreds a month or a range ("Aug 15–31, 2021", "Oct 2025–Mar
 * 2026"), so `resolveEventDate`, which needs a day, leaves half the chapters
 * out. Years before 1000 give no window: nothing on the maps is that old.
 *
 * Pure: the page computes the chapters, the island reads them.
 */
import type { Locale } from '../i18n/translations';
import type { TimelineEra } from './schemas';
import type { TimeWindow } from './time-window';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

interface Part { y?: number; m?: number; d?: number; decade?: boolean }

function part(text: string): Part {
  const out: Part = {};
  const decade = /\b(\d{3})0s\b/.exec(text);
  if (decade) return { y: Number(`${decade[1]}0`), decade: true };
  const y = /(?<!\d)(\d{4})(?!\d)/.exec(text);
  if (y) out.y = Number(y[1]);
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(text);
  if (m) out.m = MONTHS.indexOf(m[1].toLowerCase()) + 1;
  const d = /(?<![\d,])(\d{1,2})(?!\d)/.exec(text);
  if (d) out.d = Number(d[1]);
  return out;
}

/** First and last day an event's date can mean, or null when it is too old or not a date. */
export function dateSpan(text: string, today: string): TimeWindow | null {
  const s = text.trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (iso) return { start: s, end: s };
  // An hour after the day ("Oct 17, 2019 — 6:49 PM") says nothing about the days.
  const day = s.replace(/\s+[—–-]\s+~?(\d{1,2}:\d{2}|[A-Za-z ]+$).*$/, (tail) => (/present/i.test(tail) ? tail : ''));
  // Before our era ('551 BCE', '-2600') or in its first centuries ('600', '~300 CE').
  if (/\bB\.?C\.?E?\b/i.test(day) || /^[-−]/.test(day) || /^[~c.\s]*\d{1,3}(?!\d)(\s*C\.?E\.?)?$/i.test(day)) return null;
  const [a, b] = day.split(/\s*[–—-]\s*/, 2);
  const from = part(a);
  if (b !== undefined && /present|today|ongoing/i.test(b)) return from.y && from.y >= 1000 ? { start: `${from.y}-${pad(from.m ?? 1)}-${pad(from.d ?? 1)}`, end: today } : null;
  let to = b === undefined ? from : part(b);
  if (b !== undefined) {
    // "1980–88": two digits after a bare year finish that year, not a month.
    if (from.y && !from.m && !to.y && to.d) to = { y: Math.floor(from.y / 100) * 100 + to.d };
    if (!from.y) from.y = to.y;
    if (!to.y) to.y = from.y;
    if (!to.m && to.d) to.m = from.m;
  }
  if (!from.y || !to.y || from.y < 1000) return null;
  const endYear = to.decade ? to.y + 9 : to.y;
  const endMonth = to.m ?? 12;
  const start = `${from.y}-${pad(from.m ?? 1)}-${pad(from.m && from.d ? from.d : 1)}`;
  const end = `${endYear}-${pad(endMonth)}-${pad(to.m && to.d ? to.d : lastDay(endYear, endMonth))}`;
  const until = end > today ? today : end;
  return start <= until ? { start, end: until } : null;
}

/** "Civil War (1975–1990)" → its name and the dates the topic itself gives. */
export function splitEra(label: string): { name: string; when?: string } {
  const m = /^(.*\S)\s*\(([^()]*\d[^()]*)\)$/.exec(label.trim()) ?? /^(.*\S)\s+[—–]\s+([^—]*\d{4}[^—]*)$/.exec(label.trim());
  return m ? { name: m[1], when: m[2].trim() } : { name: label.trim() };
}

/** "2011 – 2024", "Mar – Aug 2026", "26 Apr 1986": the days of a window, in the reader's words. */
export function windowWords(win: TimeWindow, locale: Locale): string {
  const date = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : locale === 'pt' ? 'pt-BR' : locale, { ...o, timeZone: 'UTC' });
  const [y1, y2] = [win.start.slice(0, 4), win.end.slice(0, 4)];
  if (win.start === win.end) return date(win.start, { day: 'numeric', month: 'short', year: 'numeric' });
  if (y1 !== y2) return `${y1} – ${y2}`;
  if (win.start.endsWith('-01-01') && win.end.endsWith('-12-31')) return y1;
  const [m1, m2] = [date(win.start, { month: 'short' }), date(win.end, { month: 'short', year: 'numeric' })];
  return win.start.slice(0, 7) === win.end.slice(0, 7) ? m2 : `${m1} – ${m2}`;
}

export interface Chapter {
  /** Absent on the chapter the daily files make, which the page names itself. */
  name?: string;
  when?: string;
  /** The map's window, when the dates are precise enough and recent enough to have one. */
  window: TimeWindow | null;
  events: number;
  /** The newest events, filed day by day: read from the newest back. */
  daily?: true;
  /** The name is English text on a page in another language. */
  lang?: 'en';
}

export function chapters(timeline: readonly TimelineEra[], o: { today: string; locale: Locale; englishEras?: readonly string[] }): Chapter[] {
  const english = new Set(o.englishEras ?? []);
  return timeline.map((era) => {
    const spans = era.events.map((ev) => dateSpan(ev.year, o.today)).filter((s): s is TimeWindow => !!s);
    const win: TimeWindow | null = spans.length ? { start: spans.map((s) => s.start).sort()[0], end: spans.map((s) => s.end).sort().at(-1)! } : null;
    const events = era.events.length;
    if (era.daily) return { window: win, when: win ? windowWords(win, o.locale) : undefined, events, daily: true };
    const { name, when } = splitEra(era.era);
    // On another language's page the dates in an English name are said again in the page's,
    // unless they are only years ("1933–1938"), which read the same.
    const lang = o.locale !== 'en' && english.has(era.era) ? { lang: 'en' as const } : {};
    const told = win ? windowWords(win, o.locale) : undefined;
    return { name, when: lang.lang && !/^[^a-z]+$/i.test(when ?? 'a') ? told ?? when : when ?? told, window: win, events, ...lang };
  });
}

/** Fewer than this is a list, not a story in parts: it gets no table of contents. */
export const MIN_CHAPTERS = 3;

const CHAPTER_HASH = /^#?chapter-(\d{1,3})$/;

/** The chapter an address names (`#chapter-3`), from 0; null when it names none of these. */
export function chapterFromHash(hash: string, total: number): number | null {
  const n = Number(CHAPTER_HASH.exec(hash)?.[1]);
  return n >= 1 && n <= total ? n - 1 : null;
}
export const chapterHash = (i: number): string => `#chapter-${i + 1}`;

const MONTH_WORDS = String.raw`(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?`;
/** An event's date as its topic wrote it ("Aug 15–31, 2021", "551 BCE"), in the page's language. */
export function eventWhen(text: string, locale: Locale): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return windowWords({ start: text, end: text }, locale);
  if (locale === 'en') return text;
  const month = (m: string) => new Date(Date.UTC(2026, MONTHS.indexOf(m.slice(0, 3).toLowerCase()), 1)).toLocaleDateString(locale === 'es' ? 'es-MX' : locale === 'pt' ? 'pt-BR' : 'fr', { month: 'short', timeZone: 'UTC' });
  const before = { es: 'a. C.', fr: 'av. J.-C.', pt: 'a.C.' }[locale];
  return text
    // The day goes before the month everywhere but in English, and no comma before the year.
    .replace(new RegExp(String.raw`\b${MONTH_WORDS}\s+(\d{1,2}(?:\s*[–-]\s*\d{1,2})?)\b(?!\d)`, 'g'), (_, m: string, d: string) => `${d} ${month(m)}`)
    .replace(new RegExp(String.raw`\b${MONTH_WORDS}(?=\s*(?:\d{4}|[–-]))`, 'g'), (_, m: string) => month(m))
    .replace(/,\s*(?=\d{4}\b)/g, ' ')
    .replace(/\bBCE?\b/g, before)
    .replace(/\s*\bCE\b/g, '')
    .replace(/\bPresent\b/i, { es: 'hoy', fr: 'aujourd’hui', pt: 'hoje' }[locale]);
}
