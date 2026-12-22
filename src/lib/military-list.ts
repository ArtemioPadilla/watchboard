/**
 * military-list.ts — the three lists of a topic's military section, newest
 * first and with the heading the topic gave each.
 *
 * `time` is free text ("Jun 6, 07:00", "Apr 8, 2022", "2023–2025", "Ongoing
 * since Mar 2024"), so the order it was filed in is what readers saw: strikes
 * of February above those of June.
 */
import type { Asset, StrikeItem } from './schemas';
import type { Locale } from '../i18n/translations';
import { dataDate } from './kpi-freshness';

export type MilitaryKind = 'strikes' | 'retaliation' | 'assets';
const KINDS: readonly MilitaryKind[] = ['strikes', 'retaliation', 'assets'];

const DEFAULT_LABEL: Record<Locale, Record<MilitaryKind, string>> = {
  en: { strikes: 'Attacks', retaliation: 'Responses', assets: 'Forces and equipment' },
  es: { strikes: 'Ataques', retaliation: 'Respuestas', assets: 'Fuerzas y equipo' },
  fr: { strikes: 'Attaques', retaliation: 'Ripostes', assets: 'Forces et matériel' },
  pt: { strikes: 'Ataques', retaliation: 'Respostas', assets: 'Forças e equipamento' },
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?!\d))?/i;

/** A sortable day for a free-text time; the year of an undated one is the last that fits when it was written. */
export function itemDay(time: string, lastUpdated?: string): string {
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(time);
  if (iso) return iso[0];
  const m = MONTH.exec(time);
  const year = /\b(\d{3,4})\b(?!:)/.exec(time)?.[1];
  if (!m && !year) return '';
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 1;
  const day = m?.[2] ? Number(m[2]) : 1;
  let y = year ? Number(year) : NaN;
  if (!year) {
    if (!lastUpdated || !/^\d{4}-\d{2}/.test(lastUpdated)) return '';
    y = Number(lastUpdated.slice(0, 4));
    if (month > Number(lastUpdated.slice(5, 7))) y -= 1;
  }
  return `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface MilitaryRow { id: string; name: string; detail: string; when?: string; whenLang?: 'en'; kind?: string; tier?: StrikeItem['tier'] }
export interface MilitaryList { kind: MilitaryKind; label: string; labelLang?: 'en'; rows: MilitaryRow[] }

export function militaryLists(
  data: { strikes: readonly StrikeItem[]; retaliation: readonly StrikeItem[]; assets: readonly Asset[] },
  tabs: readonly { id: string; label: string }[] | undefined,
  locale: Locale,
): MilitaryList[] {
  const dated = (items: readonly StrikeItem[]): MilitaryRow[] => items
    .map((s) => ({ s, day: itemDay(s.time, s.lastUpdated) }))
    .sort((a, b) => b.day.localeCompare(a.day))
    .map(({ s }) => {
      const local = /^\d{4}-\d{2}-\d{2}$/.test(s.time) ? dataDate(s.time, locale) : null;
      return { id: s.id, name: s.name, detail: s.detail, when: local ?? s.time, ...(local || locale === 'en' ? {} : { whenLang: 'en' as const }), tier: s.tier };
    });
  const rows: Record<MilitaryKind, MilitaryRow[]> = {
    strikes: dated(data.strikes),
    retaliation: dated(data.retaliation),
    assets: data.assets.map((a) => ({ id: a.id, name: a.name, detail: a.detail, kind: a.type })),
  };
  return KINDS.filter((k) => rows[k].length > 0).map((kind) => {
    // Some topics gave their tabs other ids ("exercises", "basing"): the place in the list says which it is.
    const at = tabs?.[KINDS.indexOf(kind)];
    const own = tabs?.find((x) => x.id === kind) ?? (at && !(KINDS as readonly string[]).includes(at.id) ? at : undefined);
    return { kind, label: own?.label ?? DEFAULT_LABEL[locale][kind], ...(own && locale !== 'en' ? { labelLang: 'en' as const } : {}), rows: rows[kind] };
  });
}
