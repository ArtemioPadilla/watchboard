/**
 * telegram-relevance.ts — how much a tracker update matters to somebody who
 * follows the public channel, 0-100, from what can be measured.
 *
 * Until 2026-12-22 an update went out on its own message whenever its event
 * had a tier 1-2 source, whatever it said, because the daily cap of ten had
 * dropped good news and was lifted for that tier (#707). Nearly every update
 * has such a source: 68 messages on 21 December, "Vox confirms it will vote…"
 * beside "Strike on a camp kills at least 17". A source's tier says whether to
 * believe a story, not whether it matters. The owner's answer (2026-12-22):
 * raise the bar, no hard maximum. A quiet day posts little, a heavy one more.
 *
 * What the score counts:
 *   - how many independent outlets carry the story (a wire story reprinted by
 *     three papers is one). It grows during the day, so an update under the
 *     bar is scored again on every run and goes out when others pick it up;
 *   - the deaths the headline reports, on a log scale;
 *   - a completed event (arrested, sentenced, sank…) and other figures, by the
 *     rules the public alerts already use (alert-worthiness.ts);
 *   - against: meetings, statements and reactions (whatever deaths or events a
 *     speech mentions are its background, not the news), features, an
 *     "unverified" mark, and a tracker that already had a post in the last
 *     hours.
 *
 * What stays under the bar is not lost: the evening roundup lists it.
 *
 * Pure: no I/O, no model.
 */
import { worthinessSignals } from './alert-worthiness.js';

/**
 * An update at or above this goes out on its own message. Chosen by hand on
 * the 259 updates of 20-22 December 2026 (telegram-relevance.test.ts
 * keeps labelled ones): at 40, 24 people killed is posted on one outlet's word,
 * a drone hitting two tankers needs a second outlet, an appointment needs five.
 */
export const RELEVANCE_MIN = 40;

export const RELEVANCE = {
  /** Points per doubling of the independent outlets: 2 → 18, 4 → 36, 8 → 54. */
  outletsPerDoubling: 18,
  outletsMax: 55,
  /** Reported deaths: base + perTenfold × log10(n): 1 → 20, 10 → 35, 100 → 50. */
  deathsBase: 20,
  deathsPerTenfold: 15,
  deathsMax: 60,
  event: 20,
  figure: 10,
  /** Statement, meeting or reaction with no completed event in the headline. */
  statement: -15,
  feature: -30,
  unverified: -15,
  /** Per post of the same tracker within the window, at most two counted. */
  repeat: -8,
} as const;

const NUMBER_WORD: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, dozens: 24, scores: 40, hundreds: 200, thousands: 2000,
};
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+|${Object.keys(NUMBER_WORD).join('|')})`;
/** Not an age, a share, a date or money: "16-year-old", "17%", "24 hours". */
const NOT_A_COUNT = String.raw`(?![\d.,]*\d|-year|-day|-hour|\s*(?:%|percent|per cent|years?|days?|hours?|months?|weeks?|km|miles|times)\b)`;
const QUALIFIER = String.raw`(?:at least |more than |over |about |around |nearly |some |up to )?`;
const DEATH_VERB = String.raw`(?:kill(?:s|ed|ing)?|dead|deaths?|die[sd]?|dying|fatalit(?:y|ies)|bodies)`;
const DEATH_COUNTS: readonly RegExp[] = [
  // "kills at least 17", "killing at least four", "killing a further 12"
  new RegExp(String.raw`\bkill(?:s|ed|ing)? (?:another |a further )?${QUALIFIER}${NUM}\b${NOT_A_COUNT}`, 'gi'),
  // "24 civilians killed", "75 dead", "three Palestinian children die": up to three words between
  new RegExp(String.raw`\b${NUM}\b${NOT_A_COUNT}(?: (?!and\b|injur|wound|missing|arrest)[\w'’-]+){0,3} ${DEATH_VERB}\b`, 'gi'),
  // "death toll rises to 1,200", "toll reaches 75"
  new RegExp(String.raw`\btoll (?:\w+ ){0,3}?${QUALIFIER}${NUM}\b${NOT_A_COUNT}`, 'gi'),
];
const NO_DEATH = /\b(?:death (?:penalty|sentences?|row|threats?)|dead ?(?:sea|line|lock|heat|end)|kill switch)\b/gi;
const REPORTS_DEATH = /\b(?:kill(?:s|ed|ing)?|dead|deaths?|dies|died|slain|assassinated|massacred?)\b/i;

/** The largest number of deaths the headline reports; 1 for a death without a figure, 0 for none. */
export function reportedDeaths(title: string): number {
  const text = title.replace(NO_DEATH, ' ');
  let best = 0;
  for (const re of DEATH_COUNTS) {
    for (const m of text.matchAll(re)) {
      const raw = m[1].toLowerCase();
      best = Math.max(best, NUMBER_WORD[raw] ?? Number(raw.replace(/,/g, '')));
    }
  }
  return best || (REPORTS_DEATH.test(text) ? 1 : 0);
}

/** "…, France 24 reports", "…, citing Anadolu Agency": who says so, not what happened ("24" is not a figure). */
export function withoutAttribution(title: string): string {
  return title.replace(/,\s+(?:citing\s+[^,;]{2,60}|[^,;]{2,60}?\s(?:reports?|says?|said))\s*$/u, '');
}

/**
 * Independent outlets of tier 1-3 among a story's coverage items: each outlet
 * once, and the copies of one wire story (same `syndicate`) once.
 */
export function independentOutlets(items: ReadonlyArray<{ outlet: string; tier: number; syndicate?: string }>): number {
  const outlets = new Set<string>();
  const wires = new Set<string>();
  for (const i of items) {
    if (i.tier > 3 || outlets.has(i.outlet)) continue;
    if (i.syndicate) {
      if (wires.has(i.syndicate)) continue;
      wires.add(i.syndicate);
    }
    outlets.add(i.outlet);
  }
  return outlets.size;
}

export interface RelevanceInput {
  title: string;
  tracker: { slug: string; name?: string; shortName?: string };
  /** Independent outlets of tier 1-3 on the story, the event's own sources included. */
  outlets: number;
  unverified?: boolean;
  /** Public posts of the same tracker within the last hours. */
  recentPosts?: number;
}

export interface Relevance {
  score: number;
  /** The parts that added up, for the log. */
  why: string;
}

export function relevanceOf(input: RelevanceInput): Relevance {
  const R = RELEVANCE;
  const parts: Array<[string, number]> = [];
  const title = withoutAttribution(input.title);
  const s = worthinessSignals(title, input.tracker);
  const outlets = Math.max(1, input.outlets);
  if (outlets > 1) parts.push([`${outlets} outlets`, Math.min(R.outletsMax, Math.round(R.outletsPerDoubling * Math.log2(outlets)))]);
  const deaths = reportedDeaths(title);
  if (s.reactionLead.length) {
    parts.push([`reaction "${s.reactionLead[0]}"`, R.statement]);
  } else if (deaths > 0) {
    parts.push([`${deaths} dead`, Math.min(R.deathsMax, Math.round(R.deathsBase + R.deathsPerTenfold * Math.log10(deaths)))]);
  } else {
    if (s.eventWords.length) parts.push([`"${s.eventWords[0]}"`, R.event]);
    if (s.figures.length) parts.push([`figure ${s.figures[0]}`, R.figure]);
    if (!s.eventWords.length && s.statementWords.length) parts.push([`statement "${s.statementWords[0]}"`, R.statement]);
  }
  if (s.feature) parts.push(['feature', R.feature]);
  if (input.unverified) parts.push(['unverified', R.unverified]);
  const repeats = Math.min(2, input.recentPosts ?? 0);
  if (repeats) parts.push([`${repeats} recent post(s) of the tracker`, R.repeat * repeats]);
  const score = Math.max(0, Math.min(100, parts.reduce((n, [, p]) => n + p, 0)));
  return { score, why: parts.map(([l, p]) => `${l} ${p > 0 ? '+' : ''}${p}`).join(', ') || 'nothing measurable' };
}
