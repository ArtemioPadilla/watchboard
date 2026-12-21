/**
 * kpi-chip.ts — a KPI as one line on the 3D globe (audit F3).
 *
 * The globe's KPI strip showed value, label and delta in three rows, and a
 * value like "23 (Pentagon tally, per Oct 30 reports)" with its delta note
 * took a third of the top of the screen on iran-conflict. A chip now shows
 * the figure and the label on one line; everything else goes in its
 * tooltip and its screen-reader text.
 */

/** Longest figure a chip shows; the whole value is in the tooltip. */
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
 * KPI_CHIP_VALUE_MAX.
 */
export function kpiChipValue(value: string, max = KPI_CHIP_VALUE_MAX): string {
  let v = value.split(/\s+\(|\s+[—–]\s+/)[0].trim() || value.trim();
  if (v.length <= max) return v;
  const cut = v.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  v = space > max / 2 ? cut.slice(0, space) : cut;
  return `${v.replace(/[\s,;:-]+$/, '')}…`;
}

/** The tooltip: label, the whole value, the change and the as-of date. */
export function kpiChipDetail(k: KpiChipInput): string {
  const parts = [`${k.label}: ${k.value}`];
  if (k.delta) parts.push(k.delta);
  if (k.lastUpdated) parts.push(k.lastUpdated);
  return parts.join(' · ');
}
