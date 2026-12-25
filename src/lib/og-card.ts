/**
 * Layout rules of the tracker OG card (`src/pages/og/[tracker].png.ts`),
 * pure so they are tested. Audit round 3 (SEO #10) found, on the cards #679
 * produced: a long KPI value running over the next row and the chips (2 of
 * 12, iran-conflict included), "DAY 256317" on Mexico and CDMX and "DAY 78696"
 * on Venezuela, a vertical seam at x≈696, and the description cut mid-word.
 */
import { showsDayCount } from './day-count';
import { kpiAsOfLabel, type Temporal } from './kpi-freshness';
import { clipAtWord } from './event-page';

/** A value this long fits the 420 px KPI box at 40 px on one line. */
export const OG_KPI_VALUE_MAX = 14;
export const OG_DESCRIPTION_MAX = 70;

export function ogDescription(description: string, max = OG_DESCRIPTION_MAX): string {
  return clipAtWord(description, max);
}

/** Up to `n` KPIs, in order, skipping any whose value would not fit its box. */
export function ogCardKpis<K extends { value: string }>(kpis: readonly K[], n = 3): K[] {
  return kpis.filter((k) => String(k.value ?? '').trim().length > 0 && String(k.value).length <= OG_KPI_VALUE_MAX).slice(0, n);
}

/** The "DAY N" badge: live trackers only, and only for a count that is a story's age. */
export function ogDayBadge(temporal: string | undefined, dayCount: number | null | undefined, locale: 'en' | 'es' = 'en'): string | null {
  if (temporal !== 'live' || !showsDayCount(dayCount)) return null;
  return `${locale === 'es' ? 'DÍA' : 'DAY'} ${dayCount}`;
}

/** "Current detention population", on a picture people keep and pass around, is a figure of July. */
const CURRENT = /\s*\(?\b(?:current(?:ly)?|actual(?:es|mente)?)\b\)?\s*/i;

/** What a figure is called on that picture: never "current", and with its day once it is a live one nobody checked in KPI_AS_OF_DAYS. */
export function ogKpiLabel(label: string, kpi: Parameters<typeof kpiAsOfLabel>[0], now: Date, temporal: Temporal, locale: 'en' | 'es'): string {
  const asOf = kpiAsOfLabel(kpi, now, temporal, locale);
  const bare = label.replace(CURRENT, ' ').trim();
  return `${bare.charAt(0).toUpperCase()}${bare.slice(1)}${asOf ? `, ${asOf}` : ''}`;
}

export interface Strip {
  left: number;
  width: number;
  opacity: number;
}

/**
 * The dark-to-light transition between the left panel (opacity 0.92, to
 * x = 504) and the right overlay (0.35, from x = 696). The strips used to
 * fade to 0 across 504-744, on top of the right overlay from 696: two layers
 * between 696 and 744, hence the seam. Now they end at the overlay's opacity
 * where it begins.
 */
export const OG_LEFT_PANEL_END = 504;
export const OG_RIGHT_OVERLAY_START = 696;
export const OG_LEFT_OPACITY = 0.92;
export const OG_RIGHT_OPACITY = 0.35;

export function ogGradientStrips(stripWidth = 8): Strip[] {
  const count = Math.round((OG_RIGHT_OVERLAY_START - OG_LEFT_PANEL_END) / stripWidth);
  return Array.from({ length: count }, (_, i) => ({
    left: OG_LEFT_PANEL_END + i * stripWidth,
    width: stripWidth,
    opacity: Number((OG_LEFT_OPACITY - (OG_LEFT_OPACITY - OG_RIGHT_OPACITY) * ((i + 1) / (count + 1))).toFixed(3)),
  }));
}
