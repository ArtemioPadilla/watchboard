/**
 * ontology/statements-roles.ts — read a political.json role ("Prime Minister
 * of Israel (2022–present)", "UK Prime Minister", "8th President of
 * Indonesia (2024–present)") as a claim that someone holds an office now,
 * and compare it with the dated statement for that office (statements.ts).
 *
 * Precision over recall: a role is read only when its first clause is an
 * office title — optionally numbered, qualified by a country ("Israeli",
 * "of Israel", "UK") and followed by dates in parentheses — and every
 * qualifier resolves to a state in ontology/entities/states.json. "ANC
 * President", "Tisza Party Leader", "PM-designate", "Former Prime Minister",
 * "Vice President" and "Prime Minister of Hungary 2010–2026" are not claims.
 *
 * A claim is *explicit* when the role says so ("present", "since 2024",
 * "from Jul 2024", "2024–)"), *implied* when it is a bare title ("Israeli
 * Prime Minister"). Callers read implied claims only on live trackers: on a
 * closed arc a bare title describes who the person was then.
 *
 * Pure: the caller passes the resolvers and the current periods.
 */
import { foldText, samePerson, type Period, type StatementProperty } from './statements';

export type OfficeWord = 'president' | 'prime minister' | 'premier' | 'chancellor';

export const OFFICE_PROPERTY: Record<OfficeWord, StatementProperty> = {
  president: 'headOfState',
  'prime minister': 'headOfGovernment',
  premier: 'headOfGovernment',
  chancellor: 'headOfGovernment',
};

export interface OfficeClaim {
  office: OfficeWord;
  property: StatementProperty;
  /** QID of the state the role names, or null when it names none (a bare "Prime Minister"). */
  country: string | null;
  claim: 'explicit' | 'implied';
  /** Year the role says the person took the office ("2022–present" → 2022). */
  startYear?: number;
}

/** First clause: what the role says the person *is*; the rest is context. */
export function firstClause(role: string): string {
  return role.split(/;|\s[—–-]\s|:\s|\s\/\s/)[0].trim();
}

const NOT_HOLDER = /\b(?:former|ex|outgoing|designate|elect|candidate|nominee|hopeful|deputy|vice|interim-designate|would-be|late)\b|\b(?:pm|president|minister)-(?:designate|elect)\b/i;
const OFFICE_RE = /\b(prime minister|premier|chancellor|president|pm)\b/i;
const CLOSED = /\b(?:1[89]|20)\d{2}\s*[–-]\s*(?:[A-Za-z]+\.?\s+)?(?:\d{1,2},?\s+)?(?:(?:1[89]|20)?\d{2})\b|\buntil\b|\bto (?:1[89]|20)\d{2}\b/i;
const EXPLICIT = /\b(?:present|incumbent|current(?:ly)?|since|from)\b|\b(?:1[89]|20)\d{2}\s*[–-]\s*\)/i;

/** Years that close ("1876–1911", "Jan 2021 – Jan 2025") and none that stays open. */
function termEnded(text: string): boolean {
  return CLOSED.test(text) && !/\b(?:1[89]|20)\d{2}\s*[–-]\s*(?:present|\))/i.test(text);
}

/**
 * The office claim of one clause, or null: the clause must be the title and
 * nothing else ("President Trump said…" is a sentence about someone, not a role).
 */
export function clauseClaim(clause: string, resolveCountry: (phrase: string) => string | null): OfficeClaim | null {
  if (!clause || NOT_HOLDER.test(clause)) return null;
  const m = clause.match(OFFICE_RE);
  if (!m || m.index === undefined) return null;
  const office: OfficeWord = m[1].toLowerCase() === 'pm' ? 'prime minister' : (m[1].toLowerCase() as OfficeWord);
  // Before the office: nothing, an ordinal ("8th"), "the", or a country word ("Israeli", "UK").
  const before = clause.slice(0, m.index).trim().replace(/^the\s+/i, '').replace(/^\d+(?:st|nd|rd|th)\b\s*/i, '').trim();
  let country: string | null = null;
  if (before) {
    country = resolveCountry(before);
    if (!country) return null; // "ANC President", "Labour Party Prime Minister"…
  }
  // After it: "of <Country>" or ", <Country>" (the whole phrase must be a
  // state: "Peru National Fisheries Society" is not), then dates or a
  // parenthesis. "of the Senate", "of Quebec", ", leader of…" are not state offices.
  let rest = clause.slice(m.index + m[0].length);
  if (/^\s*(?:of\s|,\s*(?!(?:since|from|until)\b)[A-Za-z])/i.test(rest)) {
    const place = rest.match(/^\s*(?:of|,)\s*(?:the\s+)?([^(,;]+?)(?=\s*(?:\(|,|;|$|\s(?:from|since|until)\b|\s(?:1[89]|20)\d{2}\b))/i);
    if (!place) return null;
    const hit = resolveCountry(place[1].trim());
    if (!hit || (country && hit !== country)) return null;
    country = hit;
    rest = rest.slice((place.index ?? 0) + place[0].length);
  }
  if (!/^\s*(?:$|\(|,|from\b|since\b|(?:1[89]|20)\d{2}\b)/i.test(rest)) return null;
  if (termEnded(clause)) return null;
  const claim: OfficeClaim['claim'] = EXPLICIT.test(clause) ? 'explicit' : 'implied';
  const sy = clause.match(/\b(?:since|from)\s+(?:[A-Za-z]+\.?\s+)?(?:\d{1,2},?\s+)?(?:[A-Za-z]+\s+)?((?:1[89]|20)\d{2})\b/i) ?? clause.match(/\b((?:1[89]|20)\d{2})\s*[–-]\s*(?:present|\))/i);
  return { office, property: OFFICE_PROPERTY[office], country, claim, ...(sy ? { startYear: Number(sy[1]) } : {}) };
}

/**
 * The office claim of a role, or null. The first sentence may state it
 * explicitly or as a bare title; a later sentence counts only when it is a
 * title with an explicit present ("… Prime Minister of Israel (2022–present;
 * also 1996–99). ICC arrest warrant active."), the shape notes prepended by
 * the nightly leave behind. `resolveCountry` maps a phrase ("Israeli",
 * "Israel", "UK") to a state QID, null when unknown or ambiguous.
 */
export function officeClaim(role: string, resolveCountry: (phrase: string) => string | null): OfficeClaim | null {
  const sentences = role.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  for (let i = 0; i < sentences.length; i++) {
    // The first clause may stop before the years: "President / Dictator of Mexico 1876–1911", "US President (Jan 2021 – Jan 2025)".
    if (termEnded(sentences[i].split(/;|:\s|\s—\s/)[0])) continue;
    const c = clauseClaim(firstClause(sentences[i]), resolveCountry);
    if (c && (i === 0 || c.claim === 'explicit')) return c;
  }
  return null;
}

export interface PoliticalEntryLike {
  id?: unknown;
  name?: unknown;
  role?: unknown;
  lastUpdated?: unknown;
}

export interface RoleContext {
  resolveCountry: (phrase: string) => string | null;
  /** The catalog person for a name: QID and countries. */
  person: (name: string) => { id: string; countries: string[] } | null;
  /** The tracker's own state (tracker.json `country`, as a QID), if any. */
  trackerCountry: string | null;
  /** Live tracker: bare titles count as claims. */
  live: boolean;
  /** The open period of (subject, property), or null. */
  current: (subject: string, property: StatementProperty) => Period | null;
  /** YYYY-MM-DD; periods starting after it are ignored. */
  today: string;
}

export type RoleStatus =
  | { kind: 'none' }
  /** The statement agrees: the person holds the office. */
  | { kind: 'current'; claim: OfficeClaim; country: string; period: Period }
  /** Someone else holds the office since `period.validFrom`, after the role was written. */
  | { kind: 'former'; claim: OfficeClaim; country: string; period: Period }
  /** The role names someone else and was written after the statement, or says it began after it: a person must look. */
  | { kind: 'conflict'; claim: OfficeClaim; country: string; period: Period; reason: string };

export function roleStatus(entry: PoliticalEntryLike, ctx: RoleContext): RoleStatus {
  if (typeof entry.name !== 'string' || typeof entry.role !== 'string') return { kind: 'none' };
  const claim = officeClaim(entry.role, ctx.resolveCountry);
  if (!claim) return { kind: 'none' };
  if (claim.claim === 'implied' && !ctx.live) return { kind: 'none' };
  const person = ctx.person(entry.name);
  let country = claim.country;
  if (!country) {
    if (person && person.countries.length === 1) country = person.countries[0];
    else country = ctx.trackerCountry;
  }
  if (!country) return { kind: 'none' };
  const period = ctx.current(country, claim.property);
  if (!period || period.validFrom > ctx.today) return { kind: 'none' };
  const holder = period.value;
  if (holder.type !== 'item') return { kind: 'none' };
  if (samePerson({ id: person?.id, label: entry.name }, holder)) return { kind: 'current', claim, country, period };
  // Different person. The role says the term began after the statement: the statement is the stale side.
  if (claim.startYear && claim.startYear > Number(period.validFrom.slice(0, 4))) {
    return { kind: 'conflict', claim, country, period, reason: `role says the term began in ${claim.startYear}, after the recorded change of ${period.validFrom}` };
  }
  // An explicit "present" written after the change is a deliberate claim: a person must look.
  // A bare title written later is usually the context of a quote, and the statement decides.
  const updated = typeof entry.lastUpdated === 'string' ? entry.lastUpdated.slice(0, 10) : '';
  if (claim.claim === 'explicit' && updated && updated > period.validFrom) {
    return { kind: 'conflict', claim, country, period, reason: `entry updated ${updated}, after ${holder.label} took office on ${period.validFrom}` };
  }
  return { kind: 'former', claim, country, period };
}

/** Build a phrase → state resolver from catalog states (labels, aliases, demonyms in every language). Ambiguous phrases resolve to null. */
export function countryResolver(
  states: ReadonlyArray<{ id: string; labels: Record<string, string | undefined>; aliases?: Record<string, string[] | undefined>; demonyms?: Record<string, string[] | undefined> }>,
): (phrase: string) => string | null {
  const index = new Map<string, Set<string>>();
  const add = (s: string | undefined, id: string) => {
    if (!s) return;
    const k = foldText(s.replace(/^the\s+/i, ''));
    if (k.length < 2) return;
    (index.get(k) ?? index.set(k, new Set()).get(k)!).add(id);
  };
  for (const s of states) {
    for (const l of Object.values(s.labels)) add(l, s.id);
    for (const list of Object.values(s.aliases ?? {})) for (const a of list ?? []) add(a, s.id);
    for (const list of Object.values(s.demonyms ?? {})) for (const a of list ?? []) add(a, s.id);
  }
  return (phrase: string) => {
    const hits = index.get(foldText(phrase.replace(/^the\s+/i, '')));
    return hits && hits.size === 1 ? [...hits][0] : null;
  };
}
