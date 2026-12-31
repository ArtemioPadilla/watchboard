/**
 * kpi-chip.ts — a KPI as one line on the 3D globe (audit F3).
 *
 * The globe's KPI strip showed value, label and delta in three rows, and a
 * value like "23 (Pentagon tally, per Oct 30 reports)" with its delta note
 * took a third of the top of the screen on iran-conflict. A chip now shows
 * the figure and the label on one line; everything else goes in its
 * tooltip and its screen-reader text.
 */

import type { Locale } from '../i18n/translations';
import { dataDate } from './kpi-freshness';

/** How many chips have room for their whole label beside the globe's title; the rest are behind "+N". */
export const kpiChipsThatFit = (width: number): number => Math.max(1, Math.min(4, Math.floor(width / 640)));

/** Longest value a chip shows whole; past it, whole words. The rest is in the tooltip. */
export const KPI_CHIP_VALUE_MAX = 14;

export interface KpiChipInput {
  label: string;
  value: string;
  delta?: string;
  lastUpdated?: string;
}

/**
 * The figure before any parenthesis or dash ("23 (Pentagon tally…)" → "23",
 * "~7,039+ — HRANA" → "~7,039+"), cut at a word with "…" past
 * KPI_CHIP_VALUE_MAX. A figure is never cut: "525,000–625,0…" is another one.
 */
export function kpiChipValue(value: string, max = KPI_CHIP_VALUE_MAX): string {
  let v = value.split(/\s+\(|\s+[—–]\s+/)[0].trim() || value.trim();
  if (v.length <= max) return v;
  const cut = v.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  if (space <= max / 2 && /\d/.test(cut)) return v;
  v = space > max / 2 ? cut.slice(0, space) : cut;
  return `${v.replace(/[\s,;:-]+$/, '')}…`;
}

/** Days after which a chip shows its date beside the figure, not only in the tooltip: Bab el-Mandeb's 27 ships were of September. */
export const KPI_CHIP_DATED_DAYS = 30;

/** "Sep 24" beside a figure that may have moved since; undefined for a fresh one, a closed fact or a day count. */
export function kpiChipDate(k: KpiChipInput & { static?: boolean; dayCounter?: unknown }, now: Date, locale: Locale): string | undefined {
  const at = Date.parse(k.lastUpdated ?? '');
  if (k.static || k.dayCounter || Number.isNaN(at) || (now.getTime() - at) / 86_400_000 <= KPI_CHIP_DATED_DAYS) return undefined;
  return dataDate(k.lastUpdated, locale) ?? undefined;
}

/** The tooltip: label, the whole value, the change and the as-of date. */
export function kpiChipDetail(k: KpiChipInput): string {
  const parts = [`${k.label}: ${k.value}`];
  if (k.delta) parts.push(k.delta);
  if (k.lastUpdated) parts.push(k.lastUpdated);
  return parts.join(' · ');
}
