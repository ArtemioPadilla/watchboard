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
 * An update at or above this goes out on its own message.
 *
 * 40 from 22 to 25 December 2026; still 15 to 27 messages a day, and the owner
 * asked for fewer, without a hard cap. 55 comes from replaying the 700 updates
 * of 8-25 December (the figures are in the PR that raised it): what is lost
 * between 40 and 54 is told by two or three outlets ("EU fines TikTok…",
 * "Four drones intercepted over Riyadh…") and stays in the evening roundup.
 * Nine independent outlets reach it whatever the headline says; two outlets
 * need MANY_DEATHS; one outlet needs MASS_DEATHS.
 */
export const RELEVANCE_MIN = 55;

/** This many deaths in one event reach the bar on the first outlet's word: waiting for a second would be late. */
export const MASS_DEATHS = 50;

/**
 * This many deaths in one event reach the bar once two independent outlets tell
 * it. A van in a ravine in Chiapas with 11 dead stayed one point short, and the
 * owner asked for such an accident to have its message (25 Dec 2026).
 */
export const MANY_DEATHS = 10;
export const MANY_DEATHS_OUTLETS = 2;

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
  /** "for the first time", "completing the first double catch". */
  first: 10,
  /** Statement, meeting or reaction with no completed event in the headline. */
  statement: -15,
  feature: -30,
  unverified: -15,
  /** Per post of the same tracker within the window, at most two counted. The same story is telegram-stories.ts's to stop. */
  repeat: -4,
  /** The headline places the fact in another month or year ("in October 2023"): not something that just happened. */
  otherTime: -20,
} as const;

/** A count of deaths this large in a toll, a study or an estimate adds up months; it is a figure, not today's deaths. */
export const CUMULATIVE_DEATHS = 1000;
const CUMULATIVE = /\b(?:toll|confirmed|cumulative|total|estimates?|estimated|study|since)\b/i;
/** Who holds a high office changed: news like a completed event, whatever verb tells it. */
const HIGH_OFFICE = /\b(?:president|prime minister|chancellor|king|queen|pope)\b/i;
/** Verdicts the event words miss ("votes 15 guilty, 4 not guilty"). */
const VERDICT = /\b(?:found guilty|convicts?|votes? \d+ guilty|guilty verdict|acquit(?:s|ted))\b/i;
/** Deaths added up over a time ("in three days", "over past day"): not one event. */
const OVER_A_TIME = /\b(?:in|over|during|within)(?: the)?(?: past| last)?(?: [\w-]+)? (?:day|days|weeks?|months?|hours)\b|\bthis (?:week|month|winter|year)\b/i;
const TAKES_OR_LEAVES = /\b(?:confirmed as|succeeds|appointed|named|sworn|swears in|elected|resigns|resigned|ousted|steps down|remov(?:es|ed|ing))\b/i;
/** "Ukraine strikes Kerch rail bridge": strikes as what somebody did, which alert-worthiness leaves out because it is mostly a noun. */
const STRIKES_VERB = /^(?:\p{Lu}[\p{L}'’-]+ ){1,3}(?:strikes|attacks|invades|bombards) (?!on\b|in\b|at\b|kill|hit|leav|forc|continu|injur|wound)|\bcarr(?:ies|ied) out (?:\w+ )?(?:air ?)?strikes?\b/u;
/** Somebody said it, with nothing done in the headline ("Musk says…", "officials suspect…"). */
const REPORTED_SPEECH = /\b(?:says|said|claims?|claimed|suspects?|laments?|vows?|believes?|rules? out)\b/i;
const FIRST = /\bfirst[- ]ever\b|\bfor the first time\b|\bworld['’]s first\b|\b(?:complet|achiev|mark)(?:es?|ed|ing) (?:the|its|their|his|her) first\b/i;
/**
 * What somebody said in a speech ("In Pope Leo XIV's Christmas address, he
 * pointed out civilian deaths in Ukraine…"): the deaths in it are its subject.
 * Not "to address", the verb.
 */
const IN_A_SPEECH = /^in (?:\S+ ){0,7}(?:address|speech|message|homily|sermon|blessing|interview|letter|remarks)\b|\b(?:delivers?|delivered|gives?|gave) (?:\S+ ){0,5}(?:address|speech|message|homily|sermon|blessing)\b|\b(?:pointed out|points out|laments?|lamented|decries|decried|denounces|denounced|prays for|prayed for)\b/i;
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const IN_MONTH = new RegExp(String.raw`\bin (${MONTH_NAMES.join('|')})\b(?: ((?:19|20)\d\d))?`, 'i');
const IN_YEAR = /\b(?:in|over) (?:the )?((?:19|20)\d\d)\b/i;

/** "in October 2023", "in 2023", "in October" when that is neither this month nor the last one. */
export function tellsAnotherTime(title: string, now: Date): boolean {
  const month = title.match(IN_MONTH);
  if (month) {
    if (month[2] && Number(month[2]) !== now.getUTCFullYear()) return true;
    const back = (now.getUTCMonth() - MONTH_NAMES.indexOf(month[1].toLowerCase()) + 12) % 12;
    return back > 1;
  }
  const year = title.match(IN_YEAR);
  return !!year && Number(year[1]) < now.getUTCFullYear();
}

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

/** Every number of deaths a text gives; 1 for a death without a figure. */
function deathCounts(text: string): number[] {
  const plain = text.replace(NO_DEATH, ' ');
  const counts = DEATH_COUNTS.flatMap((re) => [...plain.matchAll(re)].map((m) => {
    const raw = m[1].toLowerCase();
    return NUMBER_WORD[raw] ?? Number(raw.replace(/,/g, ''));
  })).filter((n) => n > 0);
  return counts.length ? counts : REPORTS_DEATH.test(plain) ? [1] : [];
}

/** The largest number of deaths the headline reports; 1 for a death without a figure, 0 for none. */
export const reportedDeaths = (title: string): number => Math.max(0, ...deathCounts(title));

/**
 * The same without a running total: "11 killed… 74,944 since October 2023" is
 * 11. A story's toll is compared with this one: that total read as a toll that
 * had doubled, and sent the same message again.
 */
export const deathsOfTheStory = (text: string): number =>
  Math.max(0, ...deathCounts(text).filter((n) => n < CUMULATIVE_DEATHS || !CUMULATIVE.test(text)));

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
  /** False for an update with no recorded event: it tells a situation ("heavy rains have… left more than 100 dead"), and one outlet's word is not enough for its toll. */
  recorded?: boolean;
  /** Public posts of the same tracker within the last hours. */
  recentPosts?: number;
  /** For "in October 2023": when it is being judged; default today. */
  now?: Date;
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
  const cumulative = deaths >= CUMULATIVE_DEATHS && CUMULATIVE.test(title);
  const office = HIGH_OFFICE.test(title) && TAKES_OR_LEAVES.test(title);
  const speech = IN_A_SPEECH.test(title);
  if (s.reactionLead.length || speech) {
    parts.push([speech ? 'speech' : `reaction "${s.reactionLead[0]}"`, R.statement]);
  } else if (cumulative) {
    parts.push([`running total ${deaths}`, R.figure]);
  } else if (deaths > 0) {
    parts.push([`${deaths} dead`, Math.min(R.deathsMax, Math.round(R.deathsBase + R.deathsPerTenfold * Math.log10(deaths)))]);
  } else {
    const event = s.eventWords.length > 0 || office || VERDICT.test(title) || STRIKES_VERB.test(title);
    if (event) parts.push([s.eventWords.length ? `"${s.eventWords[0]}"` : office ? 'high office' : VERDICT.test(title) ? 'verdict' : 'strikes', R.event]);
    if (s.figures.length) parts.push([`figure ${s.figures[0]}`, R.figure]);
    if (!event && s.statementWords.length) parts.push([`statement "${s.statementWords[0]}"`, R.statement]);
    else if (!event && !s.figures.length && REPORTED_SPEECH.test(title)) parts.push(['reported speech', R.statement]);
  }
  if (FIRST.test(title)) parts.push(['a first', R.first]);
  const past = tellsAnotherTime(title, input.now ?? new Date());
  if (past) parts.push(['another time', R.otherTime]);
  if (s.feature) parts.push(['feature', R.feature]);
  if (input.unverified) parts.push(['unverified', R.unverified]);
  const repeats = Math.min(2, input.recentPosts ?? 0);
  if (repeats) parts.push([`${repeats} recent post(s) of the tracker`, R.repeat * repeats]);
  let score = Math.max(0, Math.min(100, parts.reduce((n, [, p]) => n + p, 0)));
  const today = !cumulative && !past && !input.unverified && !s.feature && !s.reactionLead.length && !speech;
  const floor = !today ? null
    : deaths >= MASS_DEATHS && (input.recorded !== false || outlets > 1) ? 'mass deaths, first report'
    : deaths >= MANY_DEATHS && outlets >= MANY_DEATHS_OUTLETS && !OVER_A_TIME.test(title) ? `${MANY_DEATHS} dead or more, ${MANY_DEATHS_OUTLETS} outlets or more` : null;
  if (floor && score < RELEVANCE_MIN) {
    parts.push([floor, RELEVANCE_MIN - score]);
    score = RELEVANCE_MIN;
  }
  return { score, why: parts.map(([l, p]) => `${l} ${p > 0 ? '+' : ''}${p}`).join(', ') || 'nothing measurable' };
}
