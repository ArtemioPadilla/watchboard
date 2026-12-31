/**
 * csv.ts — a topic's figures and events as spreadsheets, made in the browser
 * from the data the page already serves (/api/data/{slug}.json). Pure.
 */
import type { FlatEvent } from './timeline-utils';
import { dataDate } from './figure-date';
import type { EconItem, KpiItem } from './schemas';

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

/** `data_date`: the day or month the figure is of; `last_checked`: the day somebody looked. */
export const FIGURE_COLUMNS = ['figure', 'value', 'change', 'data_date', 'last_checked', 'source', 'source_url', 'disputed', 'note'] as const;
export const EVENT_COLUMNS = ['date', 'title', 'detail', 'type', 'status', 'sources', 'source_urls', 'best_tier', 'id'] as const;

/** A row of the economy as the file needs it; `dataDate` is the last day of its curve, when it has one. */
export type CsvEcon = Pick<EconItem, 'label' | 'value' | 'change' | 'source' | 'sourceUrl' | 'lastUpdated'> & { dataDate?: string };

/** The figures of the page: its key figures and its economy. The markets came out without a price (30 Dec 2026). */
export function figuresCsv(kpis: readonly KpiItem[], econ: readonly CsvEcon[] = []): string {
  const day = (iso: string | undefined): string => (iso ?? '').slice(0, 10);
  return toCsv([
    FIGURE_COLUMNS,
    ...kpis.map((k) => [k.label, k.value, k.delta ?? '', k.dayCounter ? '' : dataDate(k.source, k.lastUpdated) ?? '', day(k.lastUpdated), k.source, k.sourceUrl ?? '', k.contested ? 'yes' : 'no', k.contestNote ?? '']),
    ...econ.map((e) => [e.label, e.value, e.change, e.dataDate ?? dataDate(e.source, e.lastUpdated) ?? '', day(e.lastUpdated), e.source, e.sourceUrl ?? '', 'no', '']),
  ]);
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
