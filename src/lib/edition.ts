/**
 * edition.ts — the day's edition: at most five stories, chosen by rules, that
 * a reader can finish (plan 1.2, 2026-12-22).
 *
 * The site had 77 events on a normal day and no page that said which five
 * matter. This picks them from what the trackers already filed and verified;
 * nothing here writes news. `scripts/edition/cli.ts` is the I/O,
 * `.github/workflows/edition.yml` runs it at 11:43 UTC (5:43 in Mexico City)
 * and is the only writer of `public/_edition/`.
 *
 * What can be a story: an event of the last two days with an event page, a
 * source of tier 1-2 and at least two outlets on it, not marked unverified,
 * and not told by one of the last seven editions. Events of several trackers
 * about one fact (a happening, or a shared article) are one story.
 *
 * What goes first: how many independent outlets carry it, the best source's
 * tier, how many trackers it touches, how near it is to Mexico and Latin
 * America, and how recent it is. What the mix must be: at most two stories of
 * armed conflict, one per tracker, two per country, and one seat for Mexico or
 * Latin America when something there qualifies.
 *
 * Pure: no I/O, no clock.
 */
import { z } from 'zod';
import { splitSentences, readerDigestText } from './digest-text';

export const EDITION_MAX = 5;
/** Under this there is no edition: the last one stays, and the ops chat hears about it. */
export const EDITION_MIN = 3;
export const WINDOW_DAYS = 2;
export const MEMORY_DAYS = 7;
export const MAX_CONFLICT = 2;
export const MAX_PER_COUNTRY = 2;
/** Points a story from Mexico or Latin America needs for the seat kept for it. */
export const LATAM_SEAT_MIN = 24;
/** How far ahead "What comes next" looks. */
export const NEXT_DAYS = 10;
export const NEXT_MAX = 3;

// ── The file ─────────────────────────────────────────────────────────────

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Bilingual = z.object({ en: z.string().min(1), es: z.string().min(1).optional() });
/** What the French and Portuguese home pages show of a story: its title and why it matters. The rest exists in English and Spanish. */
const HomeText = Bilingual.extend({ fr: z.string().min(1).optional(), pt: z.string().min(1).optional() });

export const EditionStorySchema = z.object({
  tracker: z.string(),
  eventId: z.string(),
  /** The day of the event, and of its page. */
  day: Day,
  happening: z.string().optional(),
  /** Other trackers that tell the same fact. */
  alsoIn: z.array(z.object({ tracker: z.string(), eventId: z.string(), day: Day })).optional(),
  kind: z.string(),
  conflict: z.boolean(),
  near: z.enum(['mexico', 'latam']).optional(),
  title: HomeText,
  text: Bilingual,
  /** One sentence on why it matters; absent when the session failed or the judge refused it. */
  why: HomeText.optional(),
  sources: z.array(z.object({ name: z.string(), url: z.string().url(), tier: z.number().int().min(1).max(4) })).min(1),
  outlets: z.number().int().min(1),
});
export type EditionStory = z.infer<typeof EditionStorySchema>;

export const EditionNextSchema = z.object({
  day: Day,
  tracker: z.string(),
  eventId: z.string(),
  eventDay: Day,
  text: Bilingual,
});
export type EditionNext = z.infer<typeof EditionNextSchema>;

export const EditionSchema = z.object({
  version: z.literal(1),
  date: Day,
  generatedAt: z.string(),
  stories: z.array(EditionStorySchema).min(EDITION_MIN).max(EDITION_MAX),
  next: z.array(EditionNextSchema).max(NEXT_MAX),
  /** Events looked at, so the page can say what the five were chosen from. */
  considered: z.number().int().nonnegative(),
  provenance: z.object({ method: z.enum(['llm', 'heuristic']), model: z.string().optional(), generatedAt: z.string(), pipeline: z.literal('edition') }),
}).superRefine((e, ctx) => {
  const seen = new Set<string>();
  for (const s of e.stories) {
    if (seen.has(s.tracker)) ctx.addIssue({ code: 'custom', message: `two stories of ${s.tracker}` });
    seen.add(s.tracker);
  }
  if (e.stories.filter((s) => s.conflict).length > MAX_CONFLICT) ctx.addIssue({ code: 'custom', message: `more than ${MAX_CONFLICT} conflict stories` });
});
export type Edition = z.infer<typeof EditionSchema>;

// ── Choosing ─────────────────────────────────────────────────────────────

export interface EditionEvent {
  tracker: string;
  id: string;
  /** Day of the event and of its page. */
  day: string;
  title: string;
  detail: string;
  /** Vocabulary id (src/lib/ontology/event-types.ts): "conflict.assault", "legal", "other". */
  kind: string;
  domain?: string;
  /** ISO country of the tracker. */
  country?: string;
  unverified: boolean;
  sources: { name: string; url: string; tier: number }[];
  /** Outlets that carried the story (ontology/coverage/), by name. */
  outlets: string[];
  happening?: string;
}

export interface Candidate {
  lead: EditionEvent;
  members: EditionEvent[];
  outlets: number;
  conflict: boolean;
  near?: 'mexico' | 'latam';
  score: number;
  why: string[];
}

const DAY_MS = 86_400_000;
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

const LATAM = new Set(['MX', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'BZ', 'CU', 'DO', 'PR', 'HT', 'CO', 'VE', 'EC', 'PE', 'BO', 'CL', 'AR', 'UY', 'PY', 'BR']);
const NAMES_MEXICO = /\b(?:mexic(?:o|an|ans)|sheinbaum)\b/i;
const NAMES_LATAM = /\b(?:latin america\w*|guatemal\w*|hondura\w*|el salvador|nicaragua\w*|costa rica\w*|panama\w*|cuban?s?|dominican republic|puerto ric\w*|haitian?s?|colombian?s?|venezuel\w*|ecuador\w*|peru|peruvian\w*|bolivia\w*|chilean?s?|chile|argentin\w*|uruguay\w*|paraguay\w*|brazil\w*)\b/i;

export function nearness(e: Pick<EditionEvent, 'country' | 'title'>): 'mexico' | 'latam' | undefined {
  if (e.country === 'MX' || NAMES_MEXICO.test(e.title)) return 'mexico';
  if ((e.country && LATAM.has(e.country)) || NAMES_LATAM.test(e.title)) return 'latam';
  return undefined;
}

const ARMED = /\b(?:struck|projectiles?|missiles?|drones?|airstrikes?|air ?strikes?|shell(?:s|ed|ing)|bomb(?:s|ed|ings?)?|ceasefires?|truce|offensive|gunmen|militants?|attack(?:s|ed)?)\b/i;

/** A story of armed conflict: by its type, by the words of its title, or, when the type says nothing, by its tracker. */
export function isConflict(e: Pick<EditionEvent, 'kind' | 'title' | 'domain'>): boolean {
  const group = e.kind.split('.')[0];
  if (group === 'conflict' || ARMED.test(e.title)) return true;
  return group === 'other' && (e.domain === 'conflict' || e.domain === 'security');
}

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'after', 'over', 'into', 'its', 'his', 'her', 'their', 'says', 'said', 'new', 'amid', 'that', 'this', 'are', 'was', 'were', 'has', 'have', 'will', 'but', 'not', 'reports']);
const words = (s: string): Set<string> =>
  new Set(s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w.length >= 3 && !STOP.has(w)));

/** Share of the shorter title's words that the other one has. */
export function titleOverlap(a: string, b: string): number {
  const [x, y] = [words(a), words(b)];
  if (!x.size || !y.size) return 0;
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size);
}
const SAME_TITLE = 0.6;

const LIVE_URL = /\/live(?:blog|-?news|-?updates)?[/-]|liveblog/i;
const urlKey = (u: string): string | null => {
  try {
    const x = new URL(u);
    return LIVE_URL.test(x.pathname) ? null : `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch { return null; }
};
const outletKey = (name: string): string => name.toLowerCase().replace(/^the\s+/, '').replace(/\s*\(.*\)$/, '').trim();

export const bestTier = (e: { sources: readonly { tier: number }[] }): number => Math.min(9, ...e.sources.map((s) => s.tier));
const outletsOf = (e: Pick<EditionEvent, 'sources' | 'outlets'>): Set<string> => new Set([...e.sources.map((s) => outletKey(s.name)), ...e.outlets.map(outletKey)]);

/** Why an event cannot be a story, or null. */
export function exclusion(e: EditionEvent, today: string): string | null {
  const ago = daysBetween(e.day, today);
  if (ago < 0 || ago > WINDOW_DAYS) return `outside the last ${WINDOW_DAYS} days`;
  if (e.unverified) return 'marked unverified';
  if (bestTier(e) > 2) return 'no tier 1-2 source';
  if (e.title.length < 20) return 'title too short to stand alone';
  if (splitSentences(e.detail).length === 0) return 'no text';
  return null;
}

/** Events that tell one fact: the same happening, or the same article (live blogs aside). */
export function groupEvents(events: readonly EditionEvent[]): EditionEvent[][] {
  const groups: { events: EditionEvent[]; happenings: Set<string>; urls: Set<string> }[] = [];
  for (const e of events) {
    const urls = e.sources.map((s) => urlKey(s.url)).filter((u): u is string => !!u);
    const g = groups.find((x) => (e.happening && x.happenings.has(e.happening)) || urls.some((u) => x.urls.has(u)));
    if (g) {
      g.events.push(e);
      if (e.happening) g.happenings.add(e.happening);
      for (const u of urls) g.urls.add(u);
    } else groups.push({ events: [e], happenings: new Set(e.happening ? [e.happening] : []), urls: new Set(urls) });
  }
  return groups.map((g) => g.events);
}

/** A statement is worth less than what was done. */
const SAYS = /^[^,:]{2,60}?\b(?:says?|said|calls?|urges?|warns?|condemns?|vows?|rejects?)\b/i;

export function scoreGroup(members: EditionEvent[], today: string, lastTold: ReadonlyMap<string, number>): Candidate {
  const lead = [...members].sort((a, b) =>
    outletsOf(b).size - outletsOf(a).size || bestTier(a) - bestTier(b) || b.detail.length - a.detail.length || a.id.localeCompare(b.id))[0];
  const outlets = new Set(members.flatMap((e) => [...outletsOf(e)])).size;
  const trackers = new Set(members.map((e) => e.tracker)).size;
  const near = members.map(nearness).find((n) => n === 'mexico') ?? members.map(nearness).find(Boolean);
  const why: string[] = [];
  let score = 0;
  const add = (points: number, reason: string) => { if (points) { score += points; why.push(`${reason} ${points > 0 ? '+' : ''}${points}`); } };
  // 1 outlet → 8, 3 → 16, 7 → 24, 15 → 32: the tenth outlet says less than the second.
  add(Math.min(36, Math.round(8 * Math.log2(1 + outlets))), `${outlets} outlets`);
  add(bestTier(lead) === 1 ? 6 : 4, `tier ${bestTier(lead)}`);
  add(Math.min(3, trackers - 1) * 4, `${trackers} trackers`);
  add(near === 'mexico' ? 8 : near === 'latam' ? 6 : 0, near ?? '');
  add(daysBetween(lead.day, today) <= 1 ? 6 : 0, 'since yesterday');
  add(lead.kind === 'diplomacy.statement' || SAYS.test(lead.title) ? -5 : 0, 'a statement');
  const told = Math.min(...members.map((e) => lastTold.get(e.tracker) ?? Infinity));
  add(told <= 1 ? -8 : told <= 3 ? -4 : 0, `tracker told ${told} day(s) ago`);
  return { lead, members, outlets, conflict: isConflict(lead), ...(near ? { near } : {}), score, why };
}

export interface Selection {
  picks: Candidate[];
  ranked: Candidate[];
  considered: number;
}

/** The day's stories, best first. `previous`: the editions before this one, any order. */
export function chooseStories(events: readonly EditionEvent[], previous: readonly Edition[], today: string): Selection {
  const recent = previous.filter((p) => { const ago = daysBetween(p.date, today); return ago >= 1 && ago <= MEMORY_DAYS; });
  const told = recent.flatMap((p) => p.stories);
  const toldIds = new Set(told.flatMap((s) => [`${s.tracker}/${s.eventId}`, ...(s.alsoIn ?? []).map((a) => `${a.tracker}/${a.eventId}`)]));
  const toldHappenings = new Set(told.map((s) => s.happening).filter(Boolean));
  const toldUrls = new Set(told.flatMap((s) => s.sources.map((x) => urlKey(x.url))).filter(Boolean));
  const lastTold = new Map<string, number>();
  for (const p of recent) for (const s of p.stories) lastTold.set(s.tracker, Math.min(lastTold.get(s.tracker) ?? Infinity, daysBetween(p.date, today)));

  const eligible = events.filter((e) => exclusion(e, today) === null);
  const ranked = groupEvents(eligible)
    .filter((g) => !g.some((e) => toldIds.has(`${e.tracker}/${e.id}`) || (e.happening && toldHappenings.has(e.happening))
      || e.sources.some((s) => toldUrls.has(urlKey(s.url))) || told.some((s) => titleOverlap(s.title.en, e.title) >= SAME_TITLE)))
    .map((g) => scoreGroup(g, today, lastTold))
    .filter((c) => c.outlets >= 2)
    .sort((a, b) => b.score - a.score || b.outlets - a.outlets || a.lead.id.localeCompare(b.lead.id));

  const picks: Candidate[] = [];
  const fits = (c: Candidate): boolean => {
    if (c.conflict && picks.filter((p) => p.conflict).length >= MAX_CONFLICT) return false;
    if (c.lead.country && picks.filter((p) => p.lead.country === c.lead.country).length >= MAX_PER_COUNTRY) return false;
    return !picks.some((p) => p.members.some((m) => c.members.some((e) => e.tracker === m.tracker || titleOverlap(e.title, m.title) >= SAME_TITLE)));
  };
  const seat = ranked.find((c) => c.near && c.score >= LATAM_SEAT_MIN);
  if (seat) picks.push(seat);
  for (const c of ranked) {
    if (picks.length >= EDITION_MAX) break;
    if (c !== seat && fits(c)) picks.push(c);
  }
  picks.sort((a, b) => b.score - a.score || b.outlets - a.outlets || a.lead.id.localeCompare(b.lead.id));
  return { picks, ranked, considered: events.filter((e) => { const ago = daysBetween(e.day, today); return ago >= 0 && ago <= WINDOW_DAYS; }).length };
}

// ── Text ─────────────────────────────────────────────────────────────────

const TEXT_MAX = 420;

/** The headline without its credit ("…, Reuters reports"): the source is printed under it. */
export const storyTitle = (title: string): string => title.replace(/,\s+(?:the\s+)?[A-Z][\w.&'’ -]{1,40}\s+(?:reports?|says)\s*$/, '').trim();

/** The event's own first two sentences (one, when two are too long). */
export function storyText(detail: string): string {
  const s = splitSentences(readerDigestText(detail).text);
  const two = s.slice(0, 2).join(' ');
  return two.length <= TEXT_MAX ? two : s[0];
}

const SOCIAL_POST = /^https?:\/\/(?:www\.)?(?:bsky\.app|x\.com|twitter\.com|t\.me)\//;

/** One line of "Also in the economy": the newest facts of that domain the five stories do not tell. */
export interface EconomyFact { tracker: string; id: string; day: string; title: string; sources: readonly { tier: number }[]; unverified?: boolean; published?: string }
export const ECONOMY_FACTS = 3;

/**
 * The edition closes at 11:43 UTC and is general news; what moved a market that
 * day came later or lost its seat (plan 9.1). These are read when the page is
 * built: the last two days, tier 1-2, each fact once, two per topic at most.
 */
export function economyFacts(events: readonly EconomyFact[], told: readonly { id: string; title: string }[], today: string): EconomyFact[] {
  const from = new Date(Date.parse(today) - 2 * 86_400_000).toISOString().slice(0, 10);
  const out: EconomyFact[] = [];
  const when = (e: EconomyFact): string => `${e.day} ${e.published ?? ''}`;
  for (const e of [...events].sort((a, b) => when(b).localeCompare(when(a)) || bestTier(a) - bestTier(b) || a.id.localeCompare(b.id))) {
    if (out.length === ECONOMY_FACTS) break;
    if (e.day < from || e.day > today || e.unverified || bestTier(e) > 2) continue;
    if ([...told, ...out].some((t) => t.id === e.id || titleOverlap(t.title, e.title) >= SAME_TITLE)) continue;
    if (out.filter((o) => o.tracker === e.tracker).length < 2) out.push(e);
  }
  return out;
}

/** At most three sources, one per outlet: best tier first, and an article before a post about it. */
export function storySources(members: readonly EditionEvent[]): EditionStory['sources'] {
  const out: EditionStory['sources'] = [];
  const seen = new Set<string>();
  for (const s of members.flatMap((m) => m.sources).filter((x) => /^https?:\/\//.test(x.url))
    .sort((a, b) => a.tier - b.tier || Number(SOCIAL_POST.test(a.url)) - Number(SOCIAL_POST.test(b.url)))) {
    const k = outletKey(s.name);
    if (!seen.has(k) && out.length < 3) { seen.add(k); out.push({ name: s.name.replace(/\s*\((?:Bluesky|X|Telegram)\)$/i, ''), url: s.url, tier: s.tier }); }
  }
  return out;
}

export function toStory(c: Candidate): EditionStory {
  const alsoIn = c.members.filter((m) => m.tracker !== c.lead.tracker).filter((m, i, all) => all.findIndex((x) => x.tracker === m.tracker) === i);
  const happening = c.members.map((m) => m.happening).find(Boolean);
  return {
    tracker: c.lead.tracker,
    eventId: c.lead.id,
    day: c.lead.day,
    ...(happening ? { happening } : {}),
    ...(alsoIn.length ? { alsoIn: alsoIn.map((m) => ({ tracker: m.tracker, eventId: m.id, day: m.day })) } : {}),
    kind: c.lead.kind,
    conflict: c.conflict,
    ...(c.near ? { near: c.near } : {}),
    title: { en: storyTitle(c.lead.title) },
    text: { en: storyText(c.lead.detail) },
    sources: storySources([c.lead, ...c.members.filter((m) => m !== c.lead)]),
    outlets: c.outlets,
  };
}

// ── What comes next ──────────────────────────────────────────────────────

export interface Upcoming { day: string; tracker: string; eventId: string; eventDay: string; sentence: string }

const MONTH = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b(?!\s*(?:%|percent|million|billion))(?:,?\s+(20\d\d))?/g;

/** Days still ahead that the events' own text names, with the sentence that names each. */
export function upcomingDates(events: readonly EditionEvent[], today: string): Upcoming[] {
  const out = new Map<string, Upcoming>();
  for (const e of events) {
    if (e.unverified || bestTier(e) > 2 || e.day > today) continue;
    for (const sentence of [e.title, ...splitSentences(e.detail)]) {
      for (const m of sentence.matchAll(DATE)) {
        const month = MONTH.indexOf(m[1].toLowerCase()) + 1;
        const eventMonth = Number(e.day.slice(5, 7));
        // Without a year, the nearest one: "Jan 5" written in December is next January.
        const year = m[3] ? Number(m[3]) : Number(e.day.slice(0, 4)) + (month - eventMonth < -6 ? 1 : month - eventMonth > 6 ? -1 : 0);
        const day = `${year}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
        const ahead = daysBetween(today, day);
        if (!(ahead >= 0 && ahead <= NEXT_DAYS) || day <= e.day) continue;
        const key = `${day}|${e.tracker}`;
        const had = out.get(key);
        // The newest event that names the day knows best whether it still stands.
        if (!had || had.eventDay < e.day) out.set(key, { day, tracker: e.tracker, eventId: e.id, eventDay: e.day, sentence });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day) || b.eventDay.localeCompare(a.eventDay) || a.tracker.localeCompare(b.tracker));
}

/** The dates the topics keep (`data/upcoming.json`, plan 4.2) and the ones only an event names; the kept row wins its topic and day. */
export function offeredDates(kept: readonly Upcoming[], named: readonly Upcoming[], today: string, max: number): Upcoming[] {
  const near = kept.filter((u) => { const ahead = daysBetween(today, u.day); return ahead >= 0 && ahead <= NEXT_DAYS; });
  const has = new Set(near.map((u) => `${u.day}|${u.tracker}`));
  return [...near, ...named.filter((u) => !has.has(`${u.day}|${u.tracker}`))].slice(0, max).sort((a, b) => a.day.localeCompare(b.day) || a.tracker.localeCompare(b.tracker));
}
