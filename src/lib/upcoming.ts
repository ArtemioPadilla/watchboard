/**
 * upcoming.ts — the dates ahead of a topic (plan 4.2): which still count, in
 * what order, how they are written and the calendar file of each.
 *
 * Pure: no I/O. upcoming-node.ts reads `data/upcoming.json`.
 */
import type { Locale } from '../i18n/translations';
import { effectiveTier } from './event-verification';
import { titleWords } from './latest-events';
import { outletName } from './outlet-name';
import type { UpcomingItem } from './schemas';

/** Rows a topic's page shows before the rest is folded. */
export const TOPIC_DATES_SHOWN = 5;
/** How far ahead the edition's own list looks, and how many it holds. */
export const EDITION_DATES_DAYS = 14;
export const EDITION_DATES_MAX = 14;
export const EDITION_DATES_SHOWN = 3;

export const UPCOMING_TEXT: Record<Locale, { save: string; tentative: string; tentativeTitle: string; more: (n: number) => string; source: string; none: string }> = {
  en: { save: 'Add to calendar', tentative: 'may move', tentativeTitle: 'Announced, not confirmed: the date can still change', more: (n) => `${n} more dates`, source: 'Source', none: 'We have no confirmed dates for this topic.' },
  es: { save: 'Guardar en el calendario', tentative: 'puede moverse', tentativeTitle: 'Anunciado, sin confirmar: la fecha todavía puede cambiar', more: (n) => `${n} fechas más`, source: 'Fuente', none: 'No tenemos fechas confirmadas para este tema.' },
  fr: { save: 'Ajouter à l’agenda', tentative: 'peut changer', tentativeTitle: 'Annoncé, non confirmé : la date peut encore changer', more: (n) => `${n} autres dates`, source: 'Source', none: 'Nous n’avons aucune date confirmée pour ce sujet.' },
  pt: { save: 'Salvar no calendário', tentative: 'pode mudar', tentativeTitle: 'Anunciado, não confirmado: a data ainda pode mudar', more: (n) => `mais ${n} datas`, source: 'Fonte', none: 'Não temos datas confirmadas para este tema.' },
};

/** The last day a row is about: its end, its day, or the end of its month. */
export function lastDay(r: Pick<UpcomingItem, 'date' | 'until'>): string {
  if (r.until) return r.until;
  if (r.date.length === 10) return r.date;
  const [y, m] = r.date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Rows not over on `today`, soonest first; a month without a day goes after the days of that month. */
export function datesAhead<T extends Pick<UpcomingItem, 'date' | 'until' | 'id'>>(rows: readonly T[], today: string, withinDays?: number): T[] {
  const limit = withinDays === undefined ? undefined : new Date(Date.parse(today) + withinDays * 86_400_000).toISOString().slice(0, 10);
  const order = (r: T) => (r.date.length === 10 ? r.date : `${r.date}-99`);
  return rows
    .filter((r) => lastDay(r) >= today && (limit === undefined || (r.date.length === 10 && r.date <= limit)))
    .sort((a, b) => order(a).localeCompare(order(b)) || a.id.localeCompare(b.id));
}

const TAG: Record<Locale, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };
const LONG_MONTH = { year: 'numeric', month: 'long' } as const;

/** "Thu, Dec 24" / "jue 24 dic" when it is near, "Dec 24–26" / "24–26 dic", "Jun 6, 2027" / "6 jun 2027", "April 2027" / "abril de 2027". */
export function whenLabel(r: Pick<UpcomingItem, 'date' | 'until'>, locale: Locale, today: string): string {
  const at = (day: string) => new Date(`${day}T12:00:00Z`);
  if (r.date.length === 7) return new Intl.DateTimeFormat(TAG[locale], { ...LONG_MONTH, timeZone: 'UTC' }).format(at(`${r.date}-01`));
  const ahead = (Date.parse(r.date) - Date.parse(today)) / 86_400_000;
  const far = r.date.slice(0, 4) !== today.slice(0, 4) && ahead > 60;
  const near = !r.until && ahead <= EDITION_DATES_DAYS;
  const f = new Intl.DateTimeFormat(TAG[locale], { day: 'numeric', month: 'short', ...(near ? { weekday: 'short' as const } : {}), ...(far ? { year: 'numeric' as const } : {}), timeZone: 'UTC' });
  // Across New Year `formatRange` adds both years: "Dec 31 – Jan 2" says enough.
  const text = !r.until ? f.format(at(r.date))
    : r.until.slice(0, 4) !== r.date.slice(0, 4) ? `${f.format(at(r.date))}-${f.format(at(r.until))}` : f.formatRange(at(r.date), at(r.until));
  // Mexican and Brazilian Spanish/Portuguese: "24 de dic. de 2026" → "24 dic 2026".
  const plain = locale === 'es' || locale === 'pt' ? text.replace(/\bde\s/g, '').replace(/[.,]/g, '') : text;
  return plain.replace(/[\u2009\u202f\u00a0]/g, ' ').replace(/\s*[–-]\s*/, r.until && r.until.slice(0, 7) === r.date.slice(0, 7) ? '–' : ' – ');
}

/** The title in the page's language; only Spanish is written with the row. */
export function dateTitle(r: Pick<UpcomingItem, 'title' | 'titleEs'>, locale: Locale): { text: string; lang?: 'en' } {
  if (locale === 'es' && r.titleEs) return { text: r.titleEs };
  return { text: r.title, ...(locale === 'en' ? {} : { lang: 'en' as const }) };
}

/** `/dates/nigeria/presidential-election.ics`; none for a month without a day. */
export function calendarPath(slug: string, r: Pick<UpcomingItem, 'id' | 'date'>, locale: Locale, basePath: string): string | undefined {
  return r.date.length === 10 ? `${basePath}dates/${slug}/${r.id}${locale === 'es' ? '.es' : ''}.ics` : undefined;
}

/** A date as the page writes it, whatever list it is in. */
export interface DateRow {
  day: string;
  when: string;
  text: string;
  lang?: 'en';
  href?: string;
  /** Its topic, where the list mixes several. */
  topic?: { name: string; href: string };
  /** The other topics that wait for the same thing, told once. */
  also?: { name: string; href: string }[];
  source?: { name: string; url: string; tier: number };
  tentative?: boolean;
  calendar?: string;
}

export function dateRow(slug: string, r: UpcomingItem, o: { locale: Locale; basePath: string; today: string; href?: string; topic?: DateRow['topic'] }): DateRow {
  const { text, lang } = dateTitle(r, o.locale);
  const calendar = calendarPath(slug, r, o.locale, o.basePath);
  const [s] = r.sources;
  return {
    day: r.date, when: whenLabel(r, o.locale, o.today), text, ...(lang ? { lang } : {}),
    ...(o.href ? { href: o.href } : {}), ...(o.topic ? { topic: o.topic } : {}),
    source: { name: outletName(s.name), url: s.url, tier: effectiveTier(s) },
    ...(r.tentative ? { tentative: true } : {}), ...(calendar ? { calendar } : {}),
  };
}

/** Two dates of one day that are the same thing in other words ("the New Year truce", "a second holiday truce, for New Year"): half the words of the shorter one. Read in English. */
function sameDate(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const shared = [...a].filter((w) => b.has(w)).length;
  if (shared && shared === a.size && shared === b.size) return true;
  return shared >= 3 && shared / Math.min(a.size, b.size) >= 0.5;
}

/**
 * Dates of every topic and of the edition in one list by day; a date the
 * edition tells itself lends it its calendar file. What several topics tell in
 * their own words is one row that names them: the New Year truce was in the
 * list four times and read as four truces (30 Dec 2026). `english`: the
 * English text, when the row's is another.
 */
export function editionDates(
  next: readonly { day: string; text: { text: string; lang?: 'en' }; href: string; topic: { slug: string; name: string; href: string }; english?: string }[],
  ahead: readonly { slug: string; row: DateRow; english?: string; until?: string }[],
  o: { locale: Locale; today: string },
): DateRow[] {
  interface Told { day: string; /** The days it ends on, as each topic counts them. */ ends: string[]; words: Set<string>[]; row: DateRow; slugs: string[]; topics: NonNullable<DateRow['topic']>[] }
  const told: Told[] = [];
  const list = [...ahead].sort((a, b) => a.row.day.localeCompare(b.row.day)).map((a) => ({ ...a, words: titleWords(a.english ?? a.row.text) }));
  for (const n of next.filter((x) => x.day >= o.today)) {
    const own = titleWords(n.english ?? n.text.text);
    const mine = list.filter((a) => a.slug === n.topic.slug && a.row.day === n.day);
    const known = mine.find((a) => sameDate(a.words, own)) ?? mine[0];
    const topic = { name: n.topic.name, href: n.topic.href };
    told.push({
      day: n.day, ends: [known?.until ?? n.day], slugs: [n.topic.slug], topics: [topic], words: [own, ...(known ? [known.words] : [])],
      row: { ...known?.row, day: n.day, when: known?.row.when ?? whenLabel({ date: n.day }, o.locale, o.today), text: n.text.text, lang: n.text.lang, href: n.href, topic },
    });
  }
  for (const { slug, row, words, until = row.day } of list) {
    // One topic counts a truce from the night before and another from its first day: they end together.
    const same = told.find((t) => (t.day === row.day || t.ends.includes(until)) && t.words.some((w) => sameDate(w, words)));
    if (same) {
      same.words.push(words);
      same.ends.push(until);
      if (!same.slugs.includes(slug)) { same.slugs.push(slug); if (row.topic) same.topics.push(row.topic); }
    } else if (told.length < EDITION_DATES_MAX) told.push({ day: row.day, ends: [until], slugs: [slug], topics: row.topic ? [row.topic] : [], words: [words], row });
  }
  // The edition's own came first and unexplained: 28 Dec, 31 Dec, 1 Jan in sight, and today's truce folded under them.
  return told.map((t) => ({ ...t.row, ...(t.topics.length > 1 ? { also: t.topics.slice(1) } : {}) })).sort((a, b) => a.day.localeCompare(b.day));
}

const icsText = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** RFC 5545: no line over 75 octets; the next one starts with a space. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch;
    size += n;
  }
  return [...out, cur].join('\r\n ');
}

/** One all-day entry. DTEND is the day after the last one, as the format asks. */
export function calendarFile(o: { slug: string; topic: string; row: UpcomingItem; locale: Locale; url: string; stamp: string }): string {
  const compact = (d: string) => d.replace(/-/g, '');
  const next = new Date(Date.parse(`${lastDay(o.row)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const w = UPCOMING_TEXT[o.locale];
  const source = o.row.sources[0];
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Watchboard//watchboard.dev//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${o.slug}-${o.row.id}@watchboard.dev`,
    `DTSTAMP:${compact(o.stamp.slice(0, 10))}T000000Z`,
    `DTSTART;VALUE=DATE:${compact(o.row.date)}`,
    `DTEND;VALUE=DATE:${compact(next)}`,
    `SUMMARY:${icsText(dateTitle(o.row, o.locale).text)}`,
    `DESCRIPTION:${icsText(`${o.topic}${o.row.tentative ? ` · ${w.tentativeTitle}` : ''}\n${source.name}: ${source.url}\n${o.url}`)}`,
    `URL:${o.url}`,
    `STATUS:${o.row.tentative ? 'TENTATIVE' : 'CONFIRMED'}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}
