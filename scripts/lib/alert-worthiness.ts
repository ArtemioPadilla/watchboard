/**
 * alert-worthiness.ts — whether a light-scan alert that may be public (C-05)
 * is worth sending at all.
 *
 * Once the Worker clock started the light scan 96 times a day (2026-12-15),
 * the public channels filled their daily cap of six with stories such as
 * "Lula said Brazil, Canada and Mexico launched a 'new framework for
 * cooperation' following a meeting on the sidelines of the summit": a tier-2
 * publisher and an event word ("launched"), so every rule passed, and nothing
 * had happened. The owner's answer (2026-12-16) was to make the alerts good,
 * not fewer: the cap stays as a flood guard only.
 *
 * The rules below were chosen against the light scan's own history: every
 * candidate of the triage logs from 2026-10-19 to 2026-12-16 replayed through
 * today's routing and C-05 rule, each labelled by whether the story became a
 * tracker event (an event citing its URL, a heavy-scan `update` verdict, or an
 * event on the same story within 72 h). The figures are in the PR that added
 * this file. What separated the stories that became events from the rest:
 *
 *   - A figure in the headline ("160 killed", "two tankers", "death toll
 *     rises to 13"): about twice the confirmation rate of headlines without.
 *   - Coverage: three or more independent publishers on the story.
 *   - A completed happening (killed, struck, arrested, resigned, sank...)
 *     that is not the tracker's own name: the Serbia factory tracker's
 *     follow-ups all said "blast", and a word that names the tracker's
 *     subject says nothing about a new event.
 *   - Against: meetings, summits, frameworks, talks, visits and postponements
 *     (none of 17 became an event, corroborated or not); reactions such as
 *     "tells", "urges", "vows", "denies" that lead the headline with no figure
 *     (2 of 26); retrospectives, quote-led and "rumours swirl" features.
 *
 * Nouns such as "attacks", "strikes", "missiles", "troops" or "ceasefire" are
 * deliberately not event words here, unlike keyword-match's EVENT_WORDS
 * (which decides relevance, not worth): in "Asian Cup postponed in wake of
 * attacks" they name the topic, not something that just happened, and
 * counting them added alerts without adding confirmed ones.
 *
 * A follow-up of a story the tracker already covers is not withheld for that
 * alone: in the same history, follow-ups became new tracker events more often
 * than first reports did (an ongoing story keeps producing events). The ones
 * that add nothing fail the rules above anyway.
 *
 * Pure: no I/O, no model, no network.
 */

/** Independent publishers (tier ≤ 3, see alert-format) that make a story worth an alert on their own. */
export const MOMENTUM_MIN_SOURCES = 3;

function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Words that report a completed happening, English and Spanish, folded.
 * See the header for what is deliberately left out.
 */
const EVENT_WORDS = new Set([
  'kill', 'kills', 'killed', 'killing', 'dead', 'death', 'deaths', 'die', 'dies', 'died', 'dying',
  'wounded', 'wounds', 'injured', 'injures', 'injuring', 'struck', 'bombed', 'bombs', 'shelled',
  'shot', 'exploded', 'explodes', 'blast', 'blasts', 'explosion', 'explosions', 'crash', 'crashed',
  'crashes', 'collapsed', 'collapses', 'sank', 'sunk', 'sinks', 'hit', 'hits', 'arrested', 'arrests',
  'detained', 'detains', 'captured', 'captures', 'seized', 'seizes', 'raided', 'raids', 'resigns',
  'resigned', 'impeached', 'impeaches', 'ousted', 'elected', 'wins', 'won', 'sworn', 'evacuate',
  'evacuated', 'evacuation', 'intercepted', 'intercepts', 'downed', 'earthquake', 'quake', 'tsunami',
  'eruption', 'erupts', 'assassinated', 'executed', 'kidnapped', 'abducted', 'massacre', 'sentenced',
  'convicted', 'charged', 'indicted', 'toll', 'flood', 'floods', 'flooding', 'landslide', 'wildfire',
  'wildfires', 'burned', 'destroyed', 'damaged', 'attacked', 'targeted', 'stormed', 'torched',
  'ambushed', 'declared',
  // 2026-12-21: "Ship ablaze at Yemeni port after reported Saudi-led strike"
  'ablaze',
  // Spanish
  'muertos', 'muerto', 'muerta', 'muertas', 'muere', 'mueren', 'mata', 'matan', 'asesinado',
  'asesinada', 'asesinados', 'asesinadas', 'asesinan', 'sismo', 'terremoto', 'detienen', 'detenido', 'detenida', 'detenidos', 'detenidas', 'capturan',
  'capturado', 'capturada', 'arrestan', 'arrestado', 'renuncia', 'renuncio', 'destituye', 'destituido',
  'destituida', 'heridos', 'herido', 'heridas', 'balacera', 'derriban', 'derribado', 'bombardea', 'bombardean', 'incendio', 'explosion',
  'explota', 'incendiado', 'incendiada', 'incendian',
]);

/**
 * "Fire" as a verb of a weapon or a blaze: "North Korea fires ballistic
 * missiles", "Iran says oil tankers on fire", "gunmen opened fire" — all
 * withheld by this gate on 2026-12-16/17 for want of an event word. Not when
 * a neighbour makes it something else: "cease-fire" (tokenised as two
 * words), "under fire" (criticism), "hold fire", "fires back" (a reaction),
 * "fire chief", "fire sale". "Ceasefire" and "wildfire" are other tokens.
 */
const FIRE_WORDS = new Set(['fire', 'fires', 'fired', 'firing']);
const FIRE_NOT_AFTER = new Set(['under', 'cease', 'ceased', 'hold', 'holds', 'holding', 'held', 'hostile']);
const FIRE_NOT_BEFORE = new Set(['back', 'sale', 'sales', 'chief', 'chiefs', 'department', 'brigade', 'station', 'alarm', 'alarms',
  'safety', 'season', 'crew', 'crews', 'service', 'services', 'drill', 'exit', 'escape', 'insurance', 'risk', 'hazard', 'ban']);

/**
 * Launch verbs report an event only with a weapon or an assault in the same
 * headline: "launches ballistic missiles", "launched a drone attack" are
 * events; "launches probe", "launched a new framework" are not. Spanish
 * "dispara" / "lanza" are the same ("la inflación se dispara" is not news of
 * a shot).
 */
const LAUNCH_WORDS = new Set([
  'launch', 'launches', 'launched', 'launching',
  'dispara', 'disparan', 'disparo', 'dispararon', 'lanza', 'lanzan', 'lanzo', 'lanzaron',
]);
const WEAPON_WORDS = new Set([
  'missile', 'missiles', 'rocket', 'rockets', 'drone', 'drones', 'strike', 'strikes', 'airstrike', 'airstrikes',
  'attack', 'attacks', 'offensive', 'raid', 'raids', 'assault', 'invasion', 'torpedo', 'torpedoes', 'warhead',
  'warheads', 'icbm', 'projectile', 'projectiles', 'barrage', 'salvo', 'shells', 'artillery', 'bombs',
  'misil', 'misiles', 'cohete', 'cohetes', 'dron', 'drones', 'ataque', 'ataques', 'ofensiva', 'bombardeo',
  'bombardeos', 'proyectil', 'proyectiles', 'balas',
]);

/** Meetings, diplomacy, plans and business: words of a story in which nothing has happened yet. */
const STATEMENT_WORDS = new Set([
  'framework', 'cooperation', 'talks', 'meeting', 'meets', 'summit', 'visit', 'visits', 'conference',
  'agenda', 'speech', 'interview', 'proposal', 'plan', 'plans', 'discussions', 'discuss', 'dialogue',
  'relations', 'ties', 'campaign', 'investor', 'profit', 'shares', 'forum', 'postpones', 'postponed',
  // Spanish
  'marco', 'cooperacion', 'reunion', 'cumbre', 'visita', 'conferencia', 'discurso', 'entrevista',
  'propuesta', 'dialogo', 'relaciones', 'campana', 'pospone', 'aplaza',
]);

/** Verbs of reaction or advocacy. Leading the headline, they make it about what someone said. */
const REACTION_WORDS = new Set([
  'urges', 'urged', 'calls', 'vows', 'vowed', 'warns', 'warned', 'hails', 'hailed', 'condemns',
  'condemned', 'demands', 'demanded', 'pledges', 'pledged', 'threatens', 'threatened', 'defends',
  'defended', 'denies', 'denied', 'accuses', 'accused', 'blames', 'blamed', 'praises', 'praised',
  'thanks', 'thanked', 'tells', 'told', 'rejects', 'rejected', 'insists', 'seeks', 'asks', 'considers',
  'mulls', 'weighs', 'expects', 'hopes', 'wants', 'slams', 'criticises', 'criticizes',
  // Spanish
  'pide', 'exige', 'advierte', 'asegura', 'afirma', 'niega', 'acusa', 'condena', 'defiende', 'insta',
  'promete', 'amenaza', 'rechaza', 'critica',
]);

/** Reactions that name who is responsible for something ("blames X for …"). */
const BLAME_WORDS = new Set(['blames', 'blamed', 'accuses', 'accused', 'acusa']);

/** Adjectives that report deaths, only where something is blamed for them ("blames X for deadly strikes"). */
const DEATH_ADJECTIVES = new Set(['deadly', 'fatal', 'mortal', 'mortales', 'letal', 'letales']);

/**
 * "blames Y for <event>": "for"/"por"/"of" within four words, then within
 * three words an event word or a death adjective; the word, or null. On its
 * own "deadly" is not an event word ("…before deadly blast" is a follow-up).
 */
function blamedEvent(toks: readonly string[], i: number, isEvent: (w: string, i: number) => boolean): string | null {
  for (let j = i + 1; j <= i + 4 && j < toks.length; j++) {
    if (toks[j] !== 'for' && toks[j] !== 'por' && toks[j] !== 'of') continue;
    for (let k = j + 1; k <= j + 3 && k < toks.length; k++) if (isEvent(toks[k], k) || DEATH_ADJECTIVES.has(toks[k])) return toks[k];
    return null;
  }
  return null;
}

/** Number words that carry a count. "one" is left out: "one of", "no one". */
const NUMBER_WORDS = new Set([
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'twenty', 'thirty', 'forty', 'fifty', 'dozen', 'dozens', 'scores', 'hundreds', 'thousands', 'millions',
  'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'veinte',
  'docena', 'docenas', 'decenas', 'cientos', 'centenares', 'miles', 'millones',
]);

/** Words after "one" that make it a casualty count. */
const ONE_CASUALTY_NEXT = new Set([
  'killed', 'dead', 'died', 'dies', 'injured', 'wounded', 'hurt', 'missing',
  'muerto', 'muerta', 'herido', 'herida', 'desaparecido', 'desaparecida',
]);

const MONTHS =
  'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre';

/**
 * Retrospectives, analysis, quote-led reactions and colour pieces that
 * keyword-match's feature patterns (leading "Watch:", "Analysis:", "?") do
 * not catch. Seen in the alerts: "Homes surrounded a Serbian explosives plant
 * for decades. Then disaster struck", "In the absence of answers, rumours
 * swirl…", "'Not an invasion': Putin defends…", "In December 2006, Mexican
 * President Felipe Calderón launched…", "Palestine weekly: …", "Full speech: …".
 */
const FEATURE_PATTERNS: RegExp[] = [
  /^\W*['‘"“][^'’"”]{2,80}['’"”]\s*:/,
  /^in (?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* )?(?:19|20)\d\d\b/,
  /\b(?:weekly|full speech|for decades|years after|rumou?rs? swirl|then disaster|look(?:s|ing)? back|living in fear|in pictures|opinion|analysis|explainer)\b/,
  /\bmoment (?:the |a |an )?\w+ (?:rips|hits|strikes|explodes)/,
  /🔊/,
  // listicles and investigations: "Insider Paper has gathered a list of world
  // leaders who…", "From court testimony in Tehran to corporate filings in
  // London and Dubai, Reuters traced…"
  /\b(?:a|the) list of\b/,
  /^from [^,]{3,80} to [^,]{3,80},/,
  // Colour of a long war and commemorations: "Since the start of Russia's
  // full-scale invasion, more parishioners…", "a monument in Russia is
  // honoring those killed", "Throughout 2026, …" (alerts panel, 24 Dec 2026).
  /^(?:since the start of|throughout|in the years? since|desde el inicio de)\b/,
  /\b(?:monument|commemorat\w+|monumento|conmemora\w*)\b/,
];

/**
 * "The disaster at the plant, which produces high-powered explosives, killed
 * at least 20": the second line of a thread, that never says which plant
 * (Kyiv Independent, 23 Dec 2026). It opens pointing at something already
 * named, and names nobody before its first comma.
 */
export function refersBack(headline: string): boolean {
  const clause = headline.split(/[,.;:]\s/)[0];
  if (!/^(?:The|This|These|That|Those|It|They|He|She|El|La|Los|Las|Est[aeo]s?|Es[aeo]s?)\s/.test(clause)) return false;
  return !/\p{Lu}/u.test(clause.replace(/^\S+/, ''));
}

/** Pictures, or a report on the news and not the news: "CNN's Patrick Oppmann takes an up-close look at…", "Meet Max, a Chow Chow puppy…". */
const PIECE = /^(?:photos|in pictures|fotos|meet|conoce a|what to know|when|why|how|what|inside|watch|cómo|por qué|cuándo|qué)\b|^\S+['’]s \p{Lu}\p{L}+ \p{Lu}\p{L}+ \p{Ll}|\b(?:(?:up-close|close-up) look|see the photos|celebrations)\b/iu;
export const isPiece = (title: string): boolean => PIECE.test(title.trim());

/** The headline without the outlet suffix ("… - Reuters") and without links. */
function headlineText(title: string): string {
  return title
    .replace(/\s+[-–—|]\s+[^-–—|]{2,60}$/, '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\b[a-z0-9-]+\.(?:rs|news|ly|co|com|org)\/\S*/gi, ' ')
    .replace(/\S+…|\S+\.\.\./g, ' ');
}

function words(text: string): string[] {
  return text.match(/[a-z0-9]+/g) ?? [];
}

/** A word and its plain inflections, so "blast" in a slug also covers "blasts". */
function forms(w: string): string[] {
  const out = [w, `${w}s`, `${w}es`, `${w}ed`, `${w}d`, `${w}ing`];
  for (const suf of ['s', 'es', 'ed', 'ing']) if (w.length > suf.length + 3 && w.endsWith(suf)) out.push(w.slice(0, -suf.length));
  return out;
}

/** Words that name the tracker itself: its slug, name and short name. */
export function trackerIdentityWords(tracker: { slug: string; name?: string; shortName?: string }): Set<string> {
  const out = new Set<string>();
  for (const w of words(fold(`${tracker.slug.replace(/-/g, ' ')} ${tracker.name ?? ''} ${tracker.shortName ?? ''}`))) {
    for (const f of forms(w)) out.add(f);
  }
  return out;
}

export interface WorthinessSignals {
  /** Completed-happening words, minus the tracker's own name words. */
  eventWords: string[];
  /** Counts in the headline: numbers (not years, dates or designators like F-16) and count words. */
  figures: string[];
  statementWords: string[];
  /** Reaction verbs that come before any event word. */
  reactionLead: string[];
  feature: boolean;
}

/** What the headline itself says, independent of who published it. */
export function worthinessSignals(
  title: string,
  tracker: { slug: string; name?: string; shortName?: string },
): WorthinessSignals {
  const identity = trackerIdentityWords(tracker);
  const raw = fold(headlineText(title)).trim();
  // "… | Analysis: https://…" says what it is in the part that is cut off.
  const feature = FEATURE_PATTERNS.some((re) => re.test(raw)) || /\|\s*(?:analysis|opinion)\b/i.test(title);
  const text = raw
    // "the war takes a toll on society" counts nobody
    .replace(/\btak(?:es?|en|ing) (?:a|its|their) (?:\w+ )?toll\b/g, ' ')
    // "won't" is not "won"
    .replace(/\b(won|don|can|isn|aren|wasn|weren|doesn|didn)['’]t\b/g, ' ')
    // designators: F-16, S-400, Covid-19
    .replace(/\b[a-z]+-\d+\b/g, ' ')
    // dates: "Dec 5", "5 December"
    .replace(new RegExp(`\\b(?:${MONTHS})\\.? \\d{1,2}\\b|\\b\\d{1,2} (?:de )?(?:${MONTHS})\\b`, 'g'), ' ');
  const toks = text.match(/[a-z0-9]+(?:[.,]\d+)*/g) ?? [];
  const eventWords: string[] = [];
  const figures: string[] = [];
  const statementWords: string[] = [];
  const reactionLead: string[] = [];
  let firstEvent = -1;
  const armed = toks.some((w) => WEAPON_WORDS.has(w) && !identity.has(w));
  const isEventWord = (w: string, i: number): boolean => {
    if (EVENT_WORDS.has(w)) return true;
    if (FIRE_WORDS.has(w)) return !FIRE_NOT_AFTER.has(toks[i - 1] ?? '') && !FIRE_NOT_BEFORE.has(toks[i + 1] ?? '');
    return LAUNCH_WORDS.has(w) && armed;
  };
  toks.forEach((w, i) => {
    if (isEventWord(w, i) && !identity.has(w)) {
      if (!eventWords.includes(w)) eventWords.push(w);
      if (firstEvent < 0) firstEvent = i;
    }
    if (STATEMENT_WORDS.has(w) && !statementWords.includes(w)) statementWords.push(w);
    const isNumber = /^\d[\d.,]*$/.test(w) && !/^(?:19|20)\d\d$/.test(w) && !identity.has(w);
    // "one killed", "one dead": a count, unlike "one of" or "no one", which is
    // why "one" is not in NUMBER_WORDS ("Hezbollah chief vows 'no limits' as
    // one killed at huge protest" was withheld as a bare reaction, 2026-12-21).
    const oneCasualty = (w === 'one' || w === 'uno' || w === 'una') && ONE_CASUALTY_NEXT.has(toks[i + 1] ?? '');
    if (isNumber || NUMBER_WORDS.has(w) || oneCasualty) figures.push(w);
  });
  toks.forEach((w, i) => {
    if (REACTION_WORDS.has(w) && (firstEvent < 0 || i < firstEvent) && !reactionLead.includes(w)) {
      // "X blames Y for deadly strikes": the blame is about a happening the
      // headline reports, which is the news (Houthi media, 2026-12-19).
      const blamed = BLAME_WORDS.has(w) ? blamedEvent(toks, i, isEventWord) : null;
      if (blamed) {
        if (!eventWords.includes(blamed)) eventWords.push(blamed);
        return;
      }
      reactionLead.push(w);
    }
  });
  return { eventWords, figures, statementWords, reactionLead, feature };
}

export type Worthiness =
  | { worthy: true; signals: WorthinessSignals; basis: string }
  | { worthy: false; signals: WorthinessSignals; reason: string };

/**
 * Whether an alert that passed C-05 is worth posting. `sources` is the number
 * of independent publishers on the story (countIndependentSources), this one
 * included. A withheld alert is still queued for the heavy scan, exactly like
 * one withheld by C-05; `reason` goes to the triage log after "alert withheld: ".
 */
export function alertWorthiness(input: {
  title: string;
  tracker: { slug: string; name?: string; shortName?: string };
  sources: number;
}): Worthiness {
  const signals = worthinessSignals(input.title, input.tracker);
  const { eventWords, figures, statementWords, reactionLead, feature } = signals;
  const hasEvent = eventWords.length > 0;
  const hasFigure = figures.length > 0;
  if (feature) {
    return { worthy: false, signals, reason: 'feature, analysis or retrospective, not a new event' };
  }
  if (statementWords.length > 0 && !(hasEvent && hasFigure)) {
    return { worthy: false, signals, reason: `statement or meeting without a hard event (${statementWords.slice(0, 3).join(', ')})` };
  }
  if (reactionLead.length > 0 && !hasFigure) {
    return { worthy: false, signals, reason: `reaction without a hard event (${reactionLead.slice(0, 3).join(', ')})` };
  }
  if (!hasEvent && !hasFigure && input.sources < MOMENTUM_MIN_SOURCES) {
    return {
      worthy: false,
      signals,
      reason:
        `no hard event (no event word beyond the tracker's own name, no figure) and ` +
        `${input.sources} independent source(s), ${MOMENTUM_MIN_SOURCES} needed`,
    };
  }
  const basis = hasFigure ? `figure ${figures[0]}` : hasEvent ? `event "${eventWords[0]}"` : `${input.sources} independent sources`;
  return { worthy: true, signals, basis };
}
