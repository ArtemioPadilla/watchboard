/**
 * Who hit whom, read from the event's own words. The brief of 2026-12-24
 * drew "Pakistani airstrikes kill at least 12 in eastern Afghanistan" as an
 * arrow from Afghanistan to Pakistan: every strike arrow left the place the
 * story is drawn at, which is where the strike lands. Now the arrow leaves
 * the attacker, and only when a text names it as one ("Pakistani airstrikes",
 * "blamed Saudi Arabia for both strikes", "struck by Russian drones"). With
 * no such words there is no arrow: a missing one costs a detail, a wrong one
 * accuses the victim.
 */

/** Other ways a text names a country (as the world map spells it) when it acts, its armed groups included. */
const ACTORS: Record<string, string[]> = {
  Afghanistan: ['Afghan', 'Taliban'],
  Armenia: ['Armenian'],
  Azerbaijan: ['Azerbaijani'],
  Belarus: ['Belarusian'],
  Cambodia: ['Cambodian'],
  China: ['Chinese'],
  Colombia: ['Colombian'],
  'Dem. Rep. Congo': ['Congolese', 'M23'],
  Egypt: ['Egyptian'],
  Eritrea: ['Eritrean'],
  Ethiopia: ['Ethiopian'],
  India: ['Indian'],
  Iran: ['Iranian', 'IRGC', 'Tehran'],
  Iraq: ['Iraqi'],
  Israel: ['Israeli', 'IDF'],
  Lebanon: ['Lebanese', 'Hezbollah'],
  Mali: ['Malian'],
  Myanmar: ['Burmese'],
  'North Korea': ['North Korean'],
  Pakistan: ['Pakistani'],
  Palestine: ['Palestinian', 'Hamas', 'Gaza'],
  Russia: ['Russian', 'Moscow'],
  Rwanda: ['Rwandan'],
  'Saudi Arabia': ['Saudi', 'Riyadh'],
  Somalia: ['Somali', 'al-Shabaab'],
  Sudan: ['Sudanese', 'RSF'],
  Syria: ['Syrian'],
  Thailand: ['Thai'],
  Turkey: ['Turkish', 'Türkiye', 'Ankara'],
  Ukraine: ['Ukrainian', 'Kyiv'],
  'United Arab Emirates': ['Emirati', 'UAE'],
  'United Kingdom': ['British', 'UK'],
  'United States of America': ['United States', 'US', 'U.S.', 'American'],
  Venezuela: ['Venezuelan'],
  Yemen: ['Yemeni', 'Houthi', 'Houthis'],
};

export interface Side {
  name: string;
  /** The country it is in, as the world map names it. */
  country: string | null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alt = (names: string[]) => `(?:${[...new Set(names)].sort((a, b) => b.length - a.length).map(esc).join('|')})`;
const namesOf = (x: Side) => [x.name, ...(x.country ? [x.country, ...(ACTORS[x.country] ?? [])] : [])];
/** Whole names, "U.S." included; case matters, or "US" would be found in "us". */
const word = (names: string[]) => `(?<![\\p{L}\\p{N}])${alt(names)}(?:['’]s)?(?![\\p{L}\\p{N}])`;

/** What may stand between who acts and the strike: its forces, its weapons, a count, "says it". Nothing that could be another party. */
const FORCES = `(?:led|coalition|backed|military|army|air|forces?|navy|naval|warplanes?|jets?|fighter|aircraft|artillery|drones?|missiles?|rockets?|ballistic|cruise|long-range|short-range|precision|cross-border|retaliatory|overnight|reportedly|evening|morning|nighttime|daytime|ground|new|more|fresh|deadly|massive|two|three|four|several|\\d+|a|an|the|has|have|had|also|says? (?:it|they)|said (?:it|they)|carried out|conducted|launched|approves?|approved)`;
const GAP = `(?:[\\s-]+${FORCES}){0,6}[\\s-]+`;
/** The act itself. "Hit by" and "struck by" are done to whoever comes before them; a strike of workers or of a deal is none. */
const ACT = `(?:air ?strikes?|strikes?|struck|attacks?|attacked|shells|shelled|shelling|bombs?|bombed|bombings?|bombardments?|raids?|hits?|fires?|fired|launche[sd]|target(?:s|ed|ing))(?![\\p{L}\\p{N}])(?!\\s+(?:by\\b|(?:a |an |the )?(?:\\p{L}+ )?(?:deal|agreement|accord|pact|balance|tone)\\b))`;
const DONE = `(?:struck|hit|attacked|bombed|shelled|targeted|killed|wounded|injured|destroyed|damaged|carried out|launched|fired|strikes?|attacks?|raids?|shelling|bombing)`;

/** True when `text` names `from` as the one who struck. */
export function namesAttacker(text: string, from: Side): boolean {
  const who = word(namesOf(from));
  const re = [
    `${who}${GAP}${ACT}`,
    `(?<![\\p{L}])[Bb]lam(?:ed|es|ing) (?:the )?${who}(?=[^.;]*(?:strike|attack|raid|shelling|bombing))`,
    `(?<![\\p{L}])${DONE}(?:\\s[\\p{L}\\d,-]+){0,3}? by (?:an? |the |two |suspected )?${who}`,
    `(?<![\\p{L}])(?:launched|fired) from (?:the )?${who}`,
  ];
  return re.some((r) => new RegExp(r, 'u').test(text));
}

const mentions = (text: string, x: Side) => new RegExp(word(namesOf(x)), 'u').test(text);

/**
 * May a strike be drawn from `from` to `to`? Only between two countries, and
 * only when one of the texts names `from` as the attacker and `to` as well.
 * `landed`: the events happened at `to`, so the texts need not name it.
 */
export function strikeStated(texts: string[], from: Side, to: Side, landed = false): boolean {
  if (from.name === to.name || (from.country && from.country === to.country)) return false;
  return texts.some((t) => (landed || mentions(t, to)) && namesAttacker(t, from));
}
