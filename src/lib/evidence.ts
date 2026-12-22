/**
 * evidence.ts — what the site may show of a quotation or a curve (plan 0.2).
 *
 * A quotation without a source, or a curve without dates, looks exactly like
 * one that has them. On 2026-12-22 the corpus held 3,177 quotations with no
 * source at all and 1,172 curves with no dates, 193 of which did not contain
 * the figure printed above them. They stay in the repo (somebody may source
 * them, scripts/settle-evidence.ts) and leave every published surface: the
 * loader (data.ts) applies this once, so the dashboard, `/api/data` and the
 * phone tabs cannot disagree.
 */
import type { Claim, EconItem, PolItem } from './schemas';

export function publishedPolitical(items: readonly PolItem[]): PolItem[] {
  return items.map((p) => {
    if (p.quote?.trim() && p.quoteSource) return p;
    const { quote: _quote, quoteSource: _source, ...rest } = p;
    return rest;
  });
}

export function publishedEcon(items: readonly EconItem[]): EconItem[] {
  return items.map((e) => {
    const { sparkData: _undated, series, seriesSource, ...rest } = e;
    return series && seriesSource ? { ...rest, series, seriesSource } : rest;
  });
}

export const claimHasSource = (c: Pick<Claim, 'sources'>): boolean => (c.sources?.length ?? 0) > 0;

/** A series date for people: "2026", "Dec 2026" or "Dec 22, 2026", in the page's locale. */
export function seriesDateLabel(date: string, locale = 'en'): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!m) return String(y);
  return new Date(Date.UTC(y, m - 1, d || 1)).toLocaleDateString(locale, {
    timeZone: 'UTC', year: 'numeric', month: 'short', ...(d ? { day: 'numeric' as const } : {}),
  });
}
