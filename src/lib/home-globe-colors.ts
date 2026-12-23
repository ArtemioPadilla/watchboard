/**
 * home-globe-colors.ts — the colours the home map's globe draws with.
 * globe.gl paints on a canvas and cannot read a CSS custom property, so they
 * live here, once, and not in the component (DESIGN.md: a colour that is data
 * belongs in `src/lib/`).
 */

/** A topic without a colour of its own: the site's blue (`--accent-blue`). */
export const TOPIC_FALLBACK_COLOR = '#3498db';
const BLUE = '52,152,219';

export const GLOBE_TRANSPARENT = 'rgba(0,0,0,0)';
export const GLOBE_ATMOSPHERE = TOPIC_FALLBACK_COLOR;
/** The radio layer's stations and its button while it is on. */
export const RADIO_COLOR = '#ff66cc';

export type CountryState = 'hovered' | 'active' | 'idle';

/** A country's fill: stronger the more topics it holds, strongest under the pointer. */
export function countryFill(state: CountryState, topics: number, maxTopics: number): string {
  if (state === 'hovered') return `rgba(${BLUE},0.35)`;
  if (state === 'active') return `rgba(${BLUE},0.28)`;
  if (topics > 0) return `rgba(${BLUE},${(0.04 + 0.22 * (topics / Math.max(1, maxTopics))).toFixed(3)})`;
  return `rgba(${BLUE},0.04)`;
}

export function countryStroke(state: CountryState, topics: number): string {
  if (state !== 'idle') return `rgba(${BLUE},0.6)`;
  return topics > 0 ? `rgba(${BLUE},0.18)` : 'rgba(255,255,255,0.06)';
}
