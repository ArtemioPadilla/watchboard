#!/usr/bin/env tsx
/**
 * economic-calendar.ts — the days central banks decide and statistics come
 * out, from the calendars their own publishers keep (plan 9.3). No model.
 *
 * No topic had the next Fed meeting. These days are known a year ahead and
 * move rarely, so they are read, not searched for: for each calendar below the
 * dates of the next AHEAD_DAYS go into `data/upcoming.json` (ADR-0006) of its
 * topics as `<calendar>-<day>` rows. Those rows are this script's: a day its
 * publisher moved is moved, one it dropped goes. Every other row, and a row
 * whose day has come, is left alone (scripts/settle-upcoming.ts takes it from
 * there). A calendar that cannot be read, or shows no day ahead, changes
 * nothing.
 *
 * Usage: npx tsx scripts/economic-calendar.ts [--dry-run] [--files-out f.txt]
 * Runs daily in kpi-refresh.yml's `data-feeds` job. Exit 1 only when none
 * could be read.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UpcomingSchema, type UpcomingItem } from '../src/lib/schemas';
import { UA } from './ci/prefetch-sources';
import { pageText } from './lib/evidence-check';

export const AHEAD_DAYS = 100;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: string | number, m: string | number, d: string | number): string => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const monthNo = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

export interface Calendar {
  key: string;
  title: string;
  titleEs: string;
  topics: string[];
  /** The page a reader opens. */
  source: { name: string; url: string };
  /** Where the days are read, when it is not that page: one address, or one per month. */
  read?: string | ((year: number, month: number) => string);
  days: (body: string) => string[];
}

/** Start days of the entries of an .ics whose summary matches. */
export function icsDays(body: string, summary: RegExp): string[] {
  return body.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').flatMap((e) => {
    const day = /^DTSTART[^:\n]*:(\d{4})(\d{2})(\d{2})/m.exec(e);
    return day && summary.test(/^SUMMARY[^:\n]*:(.*)$/m.exec(e)?.[1].trim() ?? '') ? [iso(day[1], day[2], day[3])] : [];
  });
}

/** Days written without their year under a heading that has it: "2027 FOMC Meetings January 26-27 …". */
function underYear(body: string, heading: RegExp, day: RegExp): string[] {
  const text = pageText(body);
  const starts = [...text.matchAll(heading)];
  return starts.flatMap((h, i) => [...text.slice(h.index + h[0].length, starts[i + 1]?.index).matchAll(day)]
    .flatMap((m) => (m.groups && monthNo(m.groups.month) ? [iso(h[1], monthNo(m.groups.month), m.groups.day)] : [])));
}

const MONTH = '(?<month>January|February|March|April|May|June|July|August|September|October|November|December)';
const BLS = (year: number): string => `https://www.bls.gov/schedule/${year}/home.htm`;
/** "Friday, January 08, 2027 08:30 AM Employment Situation for December 2026" */
const blsDays = (release: string) => (body: string): string[] =>
  [...pageText(body).matchAll(new RegExp(`${MONTH} (?<day>\\d{2}), (?<year>\\d{4}) \\d{2}:\\d{2} [AP]M ${release} for `, 'g'))].map(({ groups: g }) => iso(g!.year, monthNo(g!.month), g!.day));
const US = ['markets', 'global-recession-risk', 'united-states'];

export const CALENDARS: Calendar[] = [
  {
    key: 'fomc', title: 'The Federal Reserve decides its interest rate', titleEs: 'La Reserva Federal decide su tasa de interés', topics: US,
    source: { name: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    // The decision is announced on the second day; the year ends where the notes begin.
    days: (b) => underYear(b, /(\d{4}) FOMC Meetings/g, new RegExp(`${MONTH} \\d{1,2}-(?<day>\\d{1,2})(?!\\d|, \\d{4})`, 'g')),
  },
  {
    key: 'ecb', title: 'The ECB decides its interest rates', titleEs: 'El BCE decide sus tasas de interés', topics: ['markets', 'global-recession-risk', 'european-union'],
    source: { name: 'European Central Bank', url: 'https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html' },
    days: (b) => [...pageText(b).matchAll(/(\d{2})\/(\d{2})\/(\d{4}) Governing Council of the ECB: monetary policy meeting (?:(?!\d{2}\/\d{2}\/\d{4}).)*?\(Day 2\)/g)].map((m) => iso(m[3], m[2], m[1])),
  },
  {
    key: 'boj', title: 'The Bank of Japan decides its interest rate', titleEs: 'El Banco de Japón decide su tasa de interés', topics: ['markets', 'global-recession-risk', 'japan'],
    source: { name: 'Bank of Japan', url: 'https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm' },
    // "Jan. 21 (Thurs.), 22 (Fri.)": the only cell with two days.
    days: (b) => underYear(b, /Table : (\d{4})/g, /(?<month>[A-Z][a-z]{2,4})\.? \d{1,2} \([A-Za-z]+\.?\), (?<day>\d{1,2}) \(/g),
  },
  {
    key: 'boe', title: 'The Bank of England decides Bank Rate', titleEs: 'El Banco de Inglaterra decide su tasa', topics: ['markets', 'united-kingdom'],
    source: { name: 'Bank of England', url: 'https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates' },
    days: (b) => underYear(b, /(\d{4}) (?:confirmed|provisional) dates/g, new RegExp(`Thursday (?<day>\\d{1,2}) ${MONTH} \\k<month> MPC Summary`, 'g')),
  },
  {
    key: 'banxico', title: 'The Bank of Mexico decides its interest rate', titleEs: 'El Banco de México decide su tasa de interés', topics: ['markets', 'mexico'],
    source: { name: 'Banco de México', url: 'https://www.banxico.org.mx/viewers2/JSP/calendarioDifusion_es.jsp' },
    read: (y, m) => `https://www.banxico.org.mx/canales/canal_1_${String(m).padStart(2, '0')}${y}_es.json`,
    days: (b) => [...b.matchAll(/"referenceDate":"(\d{2})\/(\d{2})\/(\d{4})","title":"Anuncio de la Decisi/g)].map((m) => iso(m[3], m[2], m[1])),
  },
  {
    key: 'us-cpi', title: 'The US publishes its consumer inflation (CPI)', titleEs: 'Estados Unidos publica su inflación al consumidor (IPC)', topics: US,
    source: { name: 'Bureau of Labor Statistics', url: 'https://www.bls.gov/schedule/news_release/cpi.htm' }, read: BLS, days: blsDays('Consumer Price Index'),
  },
  {
    key: 'us-jobs', title: 'The US publishes its monthly jobs report', titleEs: 'Estados Unidos publica su informe mensual de empleo', topics: US,
    source: { name: 'Bureau of Labor Statistics', url: 'https://www.bls.gov/schedule/news_release/empsit.htm' }, read: BLS, days: blsDays('Employment Situation'),
  },
  {
    key: 'us-gdp', title: 'The US publishes a GDP estimate', titleEs: 'Estados Unidos publica una estimación de su PIB', topics: US,
    source: { name: 'Bureau of Economic Analysis', url: 'https://www.bea.gov/news/schedule' }, read: 'https://apps.bea.gov/API/signup/release_dates.json',
    days: (b) => ((JSON.parse(b) as Record<string, { release_dates?: string[] }>)['Gross Domestic Product']?.release_dates ?? []).map((d) => d.slice(0, 10)),
  },
  {
    key: 'mx-cpi', title: "Mexico's INEGI publishes monthly inflation", titleEs: 'El INEGI publica la inflación mensual de México', topics: ['markets', 'mexico'],
    source: { name: 'INEGI', url: 'https://www.inegi.org.mx/app/saladeprensa/calendario/' }, read: 'https://www.inegi.org.mx/contenidos/saladeprensa/doc/inegi.ics',
    days: (b) => icsDays(b, /Precios al Consumidor.*\bMensual\b/),
  },
];

export type ReadText = (url: string) => Promise<string>;
const readText: ReadText = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
};

/** The days of a calendar between `today` and AHEAD_DAYS later, or why there is none. */
export async function calendarDays(c: Calendar, today: string, read: ReadText): Promise<string[]> {
  const end = new Date(Date.parse(today) + AHEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  const urls = new Set<string>();
  if (typeof c.read === 'function') {
    for (let [y, m] = today.split('-').map(Number); iso(y, m, 1) <= end; [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1]) urls.add(c.read(y, m));
  } else urls.add(c.read ?? c.source.url);
  const bodies = await Promise.all([...urls].map((u) => read(u)));
  const days = [...new Set(bodies.flatMap(c.days))].filter((d) => d >= today && d <= end).sort();
  if (!days.length) throw new Error('no day ahead on it');
  return days;
}

const row = (c: Calendar, date: string): UpcomingItem => UpcomingSchema.parse({ id: `${c.key}-${date}`, date, title: c.title, titleEs: c.titleEs, sources: [{ ...c.source, tier: 1 }] });

/** A topic's rows with the calendar's days ahead put in the place of the ones it had. */
export function withCalendar(rows: readonly UpcomingItem[], c: Calendar, days: readonly string[], today: string): UpcomingItem[] {
  const own = new RegExp(`^${c.key}-\\d{4}-\\d{2}-\\d{2}$`);
  return [...rows.filter((r) => !(own.test(r.id) && r.date >= today)), ...days.map((d) => row(c, d))]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export async function updateCalendars(root: string, o: { today: string; read?: ReadText; dryRun?: boolean; calendars?: Calendar[] }): Promise<{ files: string[]; failed: string[]; read: number }> {
  const files = new Set<string>();
  const failed: string[] = [];
  let ok = 0;
  for (const c of o.calendars ?? CALENDARS) {
    let days: string[];
    try {
      days = await calendarDays(c, o.today, o.read ?? readText);
    } catch (e) {
      failed.push(`${c.key}: ${(e as Error).message.slice(0, 120)}`);
      continue;
    }
    ok++;
    for (const slug of c.topics) {
      const dir = join('trackers', slug, 'data');
      if (!existsSync(join(root, dir))) continue;
      const rel = join(dir, 'upcoming.json');
      const text = existsSync(join(root, rel)) ? readFileSync(join(root, rel), 'utf8') : '[]\n';
      let next: string;
      try { next = `${JSON.stringify(withCalendar(JSON.parse(text) as UpcomingItem[], c, days, o.today), null, 2)}\n`; } catch (e) { failed.push(`${rel}: ${(e as Error).message.slice(0, 120)}`); continue; }
      if (next === text) continue;
      files.add(rel);
      if (!o.dryRun) writeFileSync(join(root, rel), next);
    }
  }
  return { files: [...files].sort(), failed, read: ok };
}

async function main(argv: string[]): Promise<number> {
  const out = argv.includes('--files-out') ? argv[argv.indexOf('--files-out') + 1] : undefined;
  const r = await updateCalendars(process.cwd(), { today: new Date().toISOString().slice(0, 10), dryRun: argv.includes('--dry-run') });
  for (const f of r.failed) console.log(`::warning title=Economic calendar not read::${f}`);
  console.log(`[economic-calendar] ${r.read} of ${CALENDARS.length} calendars read; ${r.files.length} file(s) changed${r.files.length ? `: ${r.files.join(', ')}` : ''}`);
  if (out) appendFileSync(out, r.files.map((f) => `${f}\n`).join(''));
  return r.read === 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
