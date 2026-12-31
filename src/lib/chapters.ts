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

/** Nothing on the maps' time bar is older: before it a year may be of the other era, or none known. */
const FIRST_YEAR = 1000;

/** What a date written by hand can mean, as numbers that sort (yyyymmdd; negative before our era). */
export interface DateBounds {
  from: number;
  to: number;
  /** It has no day, only a year or a month (a range, its first one): it began somewhere up to `by`. */
  vague?: 'year' | 'month';
  by?: number;
}

const SEASONS: Record<string, [number, number]> = { winter: [1, 3], spring: [3, 5], summer: [6, 8], autumn: [9, 11], fall: [9, 11] };
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
const BEFORE = /\bB\.?C\.?(?:E\b|\B|$)/i;

interface Part { y?: number; m1?: number; m2?: number; d1?: number; d2?: number; decade?: boolean }

/** One side of a date: "Late Feb 2026", "Aug 15", "1990s", "551 BCE", "31". */
function part(text: string): Part {
  const s = text.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/(\d+(?:\.\d+)?)M\b/, (_, n: string) => String(Number(n) * 1e6));
  const out: Part = {};
  const decade = /\b(\d{3})0s\b/.exec(s);
  if (decade) return { y: Number(`${decade[1]}0`), decade: true };
  const month = MONTH.exec(s);
  const season = /\b(winter|spring|summer|autumn|fall)\b/i.exec(s);
  const quarter = /\bQ([1-4])\b/i.exec(s);
  const rest = s.replace(/\bQ[1-4]\b/i, '');
  if (month) {
    out.m1 = out.m2 = MONTHS.indexOf(month[1].toLowerCase()) + 1;
    const day = /(?<!\d)(\d{1,2})(?!\d)/.exec(rest);
    if (day) out.d1 = out.d2 = Number(day[1]);
    const year = /(?<!\d)(\d{3,})(?!\d)/.exec(rest);
    if (year) out.y = Number(year[1]);
  } else {
    const year = /(\d+)/.exec(rest);
    if (year) out.y = Number(year[1]);
    if (season) [out.m1, out.m2] = SEASONS[season[1].toLowerCase()];
    if (quarter) [out.m1, out.m2] = [Number(quarter[1]) * 3 - 2, Number(quarter[1]) * 3];
  }
  const third = ['early', 'mid', 'late'].indexOf(/\b(early|mid|late)\b/i.exec(s)?.[1].toLowerCase() ?? '');
  if (third >= 0 && month && !out.d1) [out.d1, out.d2] = [[1, 10], [11, 20], [21, 31]][third];
  else if (third >= 0 && !out.m1) [out.m1, out.m2] = [[1, 4], [5, 8], [9, 12]][third];
  return out;
}

/** Reads a date as the topics write them; null when there is none in it. */
export function dateBounds(text: string): DateBounds | null {
  const s = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) { const n = Number(iso.slice(1).join('')); return { from: n, to: n }; }
  // An hour after the day ("Oct 17, 2019 — 6:49 PM") and a note ("(reported Mar 2026)") say nothing about the days.
  const day = s.replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s+[—–-]\s+~?(\d{1,2}:\d{2}|[A-Za-z][A-Za-z /]*$).*$/, (tail) => (/present|today|ongoing/i.test(tail) ? tail : ''))
    .replace(/\bMid-(?=\d)/gi, 'Mid ');
  if (!/\d/.test(day)) return null;
  const minus = /^[-−]\s*(?=\d)/.test(day);
  const [a, b] = day.replace(/^[-−]\s*(?=\d)/, '').split(/\s*[–—-]\s*/, 2);
  const x = part(a);
  if (minus && b === undefined) return { from: -x.y! * 10000 + 101, to: -x.y! * 10000 + 1231, vague: 'year', by: -x.y! * 10000 + 1231 };
  const open = b !== undefined && (b === '' || /present|today|ongoing/i.test(b));
  const z = b === undefined || open ? { ...x } : part(b);
  if (b !== undefined && !open) {
    // "1980–88": two digits after a bare year finish that year; "Aug 15–31" and "May 3–4" are days.
    if (!z.m1 && z.y !== undefined && z.y < 100 && !/^\D*\d+\s*(B\.?C|C\.?E)/i.test(b)) {
      if (x.m1 && x.d1) z.d2 = z.y, z.y = Number(/\b(\d{4})\b/.exec(b)?.[1]) || undefined, z.m2 = x.m1;
      else if (x.y && x.y >= 100) z.y = Math.floor(x.y / 100) * 100 + z.y;
    }
    // "27–28 Aug 2026": the month and the year come after the second day.
    if (!x.m1 && z.m1 && x.y !== undefined && x.y <= 31) {
      x.d1 = x.d2 = x.y;
      x.y = z.y;
      x.m1 = x.m2 = z.m1;
    }
    x.y ??= z.y;
    z.y ??= x.y;
    // "Winter 1998–99" goes from one year into the next.
    if (/winter/i.test(a)) [x.m1, z.m2] = [12, 2];
  }
  if (x.y === undefined || z.y === undefined) return null;
  const bceEnd = BEFORE.test(b ?? a);
  const bceStart = BEFORE.test(a) || (bceEnd && !/\bC\.?E\b/i.test(a));
  const fromYear = bceStart ? -x.y : x.y;
  const toYear = (bceEnd ? -z.y : z.y) + (z.decade ? 9 : 0);
  const m2 = z.m2 ?? 12;
  const end = toYear > 0 ? lastDay(toYear, m2) : 31;
  const from = fromYear * 10000 + (x.m1 ?? 1) * 100 + (x.m1 && x.d1 ? x.d1 : 1);
  const to = open ? 99991231 : toYear * 10000 + m2 * 100 + Math.min(z.m2 && z.d2 ? z.d2 : end, end);
  if (from > to) return null;
  const exact = x.d1 !== undefined && x.d1 === x.d2;
  if (exact) return { from, to };
  return { from, to, vague: x.m1 ? 'month' : 'year', by: Math.min(to, fromYear * 10000 + (x.m2 ?? 12) * 100 + (x.d2 ?? 31)) };
}

const isoDay = (n: number) => `${pad(Math.floor(n / 10000), 4)}-${pad(Math.floor(n / 100) % 100)}-${pad(n % 100)}`;

/** First and last day an event's date can mean, or null when it is too old or not a date. */
export function dateSpan(text: string, today: string): TimeWindow | null {
  const d = dateBounds(text);
  if (!d || d.from < FIRST_YEAR * 10000) return null;
  const [start, end] = [isoDay(d.from), isoDay(d.to)];
  return start <= today ? { start, end: end > today ? today : end } : null;
}

/**
 * A chapter's events in the order they happened. Files keep the order they
 * were filed in, and many dates have no day: such an event stays after the one
 * it was filed after when both can be of the same days; else a month goes
 * after what has a day in it ("Late Feb 2026 · CJNG splits" came of Feb 22), and a
 * bare year opens it.
 */
export function inOrder<E extends { year: string }>(events: readonly E[]): E[] {
  let before = -Infinity;
  const keyed = events.map((ev, i) => {
    const d = dateBounds(ev.year);
    if (!d) return { ev, i, key: before };
    const by = d.by ?? d.from;
    const key = !d.vague ? d.from : before >= d.from && before <= by ? before : d.vague === 'year' && before < d.from ? d.from : by;
    before = key;
    return { ev, i, key };
  });
  return keyed.sort((a, b) => a.key - b.key || a.i - b.i).map((k) => k.ev);
}

/** "Civil War (1975–1990)" → its name and the dates the topic itself gives. */
export function splitEra(label: string): { name: string; when?: string } {
  const m = /^(.*\S)\s*\(([^()]*\d[^()]*)\)$/.exec(label.trim()) ?? /^(.*\S)\s+[—–]\s+([^—]*\d{4}[^—]*)$/.exec(label.trim());
  return m ? { name: m[1], when: m[2].trim() } : { name: label.trim() };
}

/** The days a chapter's own name gives it, or null when it gives none. */
export function eraBounds(label: string): DateBounds | null {
  // "July 2026 — Wildfires Explode Across Iberia" gives them first.
  const when = splitEra(label).when ?? /^(\p{L}+ \d{4})(?= [—–-] )/u.exec(label)?.[1];
  const d = when ? dateBounds(when) : null;
  return d && /\bbefore\b/i.test(when!) ? { from: -Infinity, to: d.to } : d;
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

/**
 * The chapter that is open at first. A story still going on opens where it is
 * now, not in 2009: its last named chapter, because the days being filed are
 * already at the top of the page ("What changed"). A country opens on those
 * days; a story that ended, at its start.
 */
export function openChapter(list: readonly Pick<Chapter, 'daily'>[], o: { live: boolean; country?: boolean }): number {
  if (!o.live || !list.length) return 0;
  const last = list.length - 1;
  return o.country || !list[last].daily ? last : Math.max(0, last - 1);
}

const CHAPTER_HASH = /^#?chapter-(\d{1,3})$/;

/** The chapter an address names (`#chapter-3`), from 0; null when it names none of these. */
export function chapterFromHash(hash: string, total: number): number | null {
  const n = Number(CHAPTER_HASH.exec(hash)?.[1]);
  return n >= 1 && n <= total ? n - 1 : null;
}
export const chapterHash = (i: number): string => `#chapter-${i + 1}`;

/** A year from a topic's start date, which may be before our era ("-3100-01-01"): "3100 BCE", "3100 a. C.". */
export function yearLabel(iso: string, locale: Locale): string {
  const year = Number(/^-?\d+/.exec(iso)?.[0]);
  return year < 0 ? eventWhen(`${-year} BCE`, locale) : String(year);
}

/** Words beside a date: [English, es, fr, pt]. */
const DATE_WORDS: readonly [RegExp, string, string, string][] = [
  [/\bEarly (?=[A-Z\d])/g, 'principios de ', 'début ', 'início de '],
  [/\bMid[- ](?=[A-Z\d])/g, 'mediados de ', 'mi-', 'meados de '],
  [/\bLate (?=[A-Z\d])/g, 'fines de ', 'fin ', 'fim de '],
  [/\bSpring (?=\d)/g, 'primavera de ', 'printemps ', 'primavera de '],
  [/\bSummer (?=\d)/g, 'verano de ', 'été ', 'verão de '],
  [/\b(Autumn|Fall) (?=\d)/g, 'otoño de ', 'automne ', 'outono de '],
  [/\bWinter (?=\d)/g, 'invierno de ', 'hiver ', 'inverno de '],
  [/\bFY (?=\d)/g, 'año fiscal ', 'exercice ', 'ano fiscal '],
  [/\bQ(?=[1-4] \d)/g, 'T', 'T', 'T'],
  [/\b(?=\d{3}0s\b)/g, 'años ', 'années ', 'anos '],
  [/(?<=\b\d{3}0)s\b/g, '', '', ''],
  [/\bEarly Morning\b/g, 'madrugada', 'au petit matin', 'madrugada'],
  [/\bAfternoon\/Evening\b/g, 'tarde y noche', 'après-midi et soir', 'tarde e noite'],
  [/\bMorning\b/g, 'mañana', 'matin', 'manhã'],
  [/\bAfternoon\b/g, 'tarde', 'après-midi', 'tarde'],
  [/\bEvening\b/g, 'noche', 'soir', 'noite'],
  [/\b(Daytime|All Day)\b/g, 'todo el día', 'toute la journée', 'o dia todo'],
  [/ onward\b/g, ' en adelante', ' et après', ' em diante'],
];

const MONTH_WORDS = String.raw`(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?`;
/** An event's date as its topic wrote it ("Aug 15–31, 2021", "551 BCE"), in the page's language. */
export function eventWhen(text: string, locale: Locale): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return windowWords({ start: text, end: text }, locale);
  // "-2600" is how some files write 2600 BCE.
  text = text.replace(/^[-−]\s*(\d+)$/, '$1 BCE');
  if (locale === 'en') return text;
  const month = (m: string) => new Date(Date.UTC(2026, MONTHS.indexOf(m.slice(0, 3).toLowerCase()), 1)).toLocaleDateString(locale === 'es' ? 'es-MX' : locale === 'pt' ? 'pt-BR' : 'fr', { month: 'short', timeZone: 'UTC' });
  const before = { es: 'a. C.', fr: 'av. J.-C.', pt: 'a.C.' }[locale];
  const col = { es: 1, fr: 2, pt: 3 }[locale] as 1 | 2 | 3;
  return DATE_WORDS.reduce((s, row) => s.replace(row[0], row[col]), text)
    // The day goes before the month everywhere but in English, and no comma before the year.
    .replace(new RegExp(String.raw`\b${MONTH_WORDS}\s+(\d{1,2}(?:\s*[–-]\s*\d{1,2})?)\b(?!\d)`, 'g'), (_, m: string, d: string) => `${d} ${month(m)}`)
    .replace(new RegExp(String.raw`\b${MONTH_WORDS}(?=\s*(?:\d{4}|[–-]))`, 'g'), (_, m: string) => month(m))
    .replace(/,\s*(?=\d{4}\b)/g, ' ')
    .replace(/\bBCE?\b/g, before)
    .replace(/\s*\bCE\b/g, '').replace(/^~\s*/, 'c. ')
    .replace(/\bPresent\b/i, { es: 'hoy', fr: 'aujourd’hui', pt: 'hoje' }[locale]);
}
