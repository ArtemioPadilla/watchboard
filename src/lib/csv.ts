/**
 * csv.ts — a topic's figures and events as spreadsheets, made in the browser
 * from the data the page already serves (/api/data/{slug}.json). Pure.
 */
import type { FlatEvent } from './timeline-utils';
import type { KpiItem } from './schemas';

/** A plain number may start with a sign ("-0.2%", "+1,300"); anything else that does could be a formula. */
const NUMBER = /^[+-]?[\d.,]+\s?%?$/;

/**
 * One cell. The text comes from pages of the whole world and a spreadsheet
 * runs what starts with = + - @ (or a tab or a return): those get an
 * apostrophe in front, which it shows as text (OWASP, "CSV injection").
 */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !NUMBER.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180, with the mark Excel needs to read accents. */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export const FIGURE_COLUMNS = ['figure', 'value', 'change', 'last_checked', 'source', 'disputed', 'note'] as const;
export const EVENT_COLUMNS = ['date', 'title', 'detail', 'type', 'status', 'sources', 'source_urls', 'best_tier', 'id'] as const;

export function figuresCsv(kpis: readonly KpiItem[]): string {
  return toCsv([FIGURE_COLUMNS, ...kpis.map((k) => [k.label, k.value, k.delta ?? '', (k.lastUpdated ?? '').slice(0, 10), k.source, k.contested ? 'yes' : 'no', k.contestNote ?? ''])]);
}

type CsvEvent = Pick<FlatEvent, 'id' | 'year' | 'title' | 'detail' | 'type' | 'sources' | 'status'>;

/** Every event of the chapters, with the date as the topic writes it when it is no exact day. */
export function eventsCsv(eras: readonly { events: readonly CsvEvent[] }[], dayOf: (year: string) => string | null): string {
  const rows = eras.flatMap((era) => era.events).map((e) => {
    const tiers = (e.sources ?? []).map((s) => s.tier).filter((t): t is NonNullable<typeof t> => typeof t === 'number');
    return [dayOf(e.year) ?? e.year, e.title, e.detail, e.type, e.status ?? '', (e.sources ?? []).map((s) => s.name).join('; '), (e.sources ?? []).map((s) => s.url).filter(Boolean).join(' '), tiers.length ? Math.min(...tiers) : '', e.id];
  });
  return toCsv([EVENT_COLUMNS, ...rows]);
}
