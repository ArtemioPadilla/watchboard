/**
 * outlet-name.ts — who published, out of what a source record calls itself.
 *
 * One source in seven carries more than its outlet: "Milenio — Marcha CNTE
 * CdMx HOY 26 mayo: avenidas cerradas EN VIVO", "Kyiv Independent (Bluesky)".
 * Where a page says who stands behind a story, only the outlet belongs. The
 * full name stays wherever the source itself is listed.
 */

import { outletBehindGoogleNews } from './source-tiers';

/** Long enough for "House Science, Space & Technology Committee". */
const NAME_MAX = 60;
const CHANNEL = /\s*\((?:(?:Bluesky|Telegram|X|Twitter)(?: post)?|aggregat[^)]*|(?:via|relaying) [^)]*|live(?:blog| updates)?)\)\s*$/i;

export function outletName(name: string): string {
  // "Google News (Arab News listing)" is Arab News, found there.
  const whole = outletBehindGoogleNews(name) ?? name.trim();
  // A dash between spaces, a colon with a phrase after it or a quote opens the title.
  const cut = whole.search(/\s+[—–-]\s+|:\s+(?=\S+\s+\S+)|,\s+['"‘“]/);
  const head = cut >= 2 && cut <= NAME_MAX ? whole.slice(0, cut) : whole;
  // "New England Journal of Medicine (RUBY Trial": the cut fell inside a parenthesis.
  return head.replace(/\s*\([^)]*$/, '').replace(CHANNEL, '').trim() || whole;
}
