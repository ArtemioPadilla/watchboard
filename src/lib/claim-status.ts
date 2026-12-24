/**
 * claim-status.ts — epistemic taxonomy for contested claims.
 *
 * Most rows have no `status`. It is read from how their own answer opens: a
 * question the text calls resolved is not "Contested" (El Mencho's death read
 * so above "Confirmed by DNA"), and neither is a claim nobody has supported.
 * Anything else is a dispute, which is what the file holds.
 */
import { splitSentences } from './digest-text';
import type { Claim, ClaimStatus } from './schemas';

export const CLAIM_STATUSES: readonly ClaimStatus[] = ['confirmed', 'contested', 'resolved', 'unsupported', 'unverifiable', 'retracted'];

export interface ClaimStatusMeta {
  /** Unicode glyph, no emoji so it renders in the mono UI font. */
  icon: string;
  label: string;
  /** CSS modifier class suffix. */
  tone: 'green' | 'amber' | 'muted' | 'red';
}

export const CLAIM_STATUS_META: Record<ClaimStatus, ClaimStatusMeta> = {
  confirmed: { icon: '✓', label: 'Confirmed', tone: 'green' },
  contested: { icon: '⚔', label: 'Contested', tone: 'amber' },
  resolved: { icon: '✓', label: 'Settled', tone: 'green' },
  unsupported: { icon: '✕', label: 'One side lacks evidence', tone: 'muted' },
  unverifiable: { icon: '?', label: 'Unverifiable', tone: 'muted' },
  retracted: { icon: '✕', label: 'Retracted', tone: 'red' },
};

const SETTLED = /^\W*(?:(?:experimentally|legally|definitively|conclusively|finally)\s+)?(?:resolved|settled|confirmed)\b/i;
const NOT_QUITE = /\b(?:for now|politically contested|remains? (?:contested|disputed|unsettled|open)|split answer)\b/i;
const NO_EVIDENCE = /^\W*(?:no (?:credible|peer-reviewed|scientific) evidence\b|(?:officially|definitively|thoroughly|widely)?\s*debunked\b|mainstream (?:historical|scientific) consensus (?:firmly )?rejects)/i;

/** Effective status for a claim: the recorded one, else what its answer opens with. */
export function resolveClaimStatus(claim: Pick<Claim, 'status'> & { resolution?: string }): ClaimStatus {
  const s = claim.status;
  if (s) return (CLAIM_STATUSES as readonly string[]).includes(s) ? s : 'contested';
  const opening = splitSentences(claim.resolution ?? '').slice(0, 2).join(' ');
  if (SETTLED.test(opening) && !NOT_QUITE.test(opening)) return 'resolved';
  return NO_EVIDENCE.test(opening) ? 'unsupported' : 'contested';
}

export function claimStatusMeta(claim: Pick<Claim, 'status'> & { resolution?: string }): ClaimStatusMeta & { status: ClaimStatus } {
  const status = resolveClaimStatus(claim);
  return { status, ...CLAIM_STATUS_META[status] };
}

/** What is still open first; what was answered, or never had support, after it. */
export function openFirst<C extends Pick<Claim, 'status'> & { resolution?: string }>(claims: readonly C[]): C[] {
  const closed = (c: C): number => (['contested', 'unverifiable'].includes(resolveClaimStatus(c)) ? 0 : 1);
  return [...claims].sort((a, b) => closed(a) - closed(b));
}

/** Longest answer a reader gets: two sentences. The rest is the story's log, and the timeline has it. */
export const STANDING_MAX = 420;
const STANDING_SENTENCES = 2;
/** "Unresolved." says what the label already says. */
const STILL_OPEN = /^\W*(?:unresolved|ongoing|contested|disputed|open|sin resolver|no resuelt[oa]|en curso|en disputa|non résolu[e]?|não resolvid[oa]|em andamento)\b(?:\s+(?:as of|al|as of the)\s+[^.;:—–]{4,30})?(?=\s*(?:[.;:—–-]|$))\s*[.;:—–-]*\s*/i;
/** "JUNE 5 UPDATE — MAY JOBS BLOWOUT:": the heading of an entry of a log. */
const LOG_HEADING = /^(?=[^a-z]*[A-Z]{4,})[^a-z:]{10,}?(?:\([^)]*\)[^a-z:]*)?(?::|\.(?=\s+[A-Z][a-z]))\s*/;

/** "June 7 status:", "AUG 10 update:": the day of a log entry. */
const LOG_DAY = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:[–-]\d{1,2})?(?:,\s*20\d{2})?\s*(?:\([^)]*\))?\s*(?:update|status)?\s*:\s*/i;
/** A whole sentence that only says it is open: "Unresolved and escalating as of Sep 4, 2026." */
const ONLY_OPEN = /^\W*(?:unresolved|sin resolver)\b[^.]{0,50}\.\s+(?=\S)/i;
/** "UNCONFIRMED — the leak…": a word in capitals that is part of the answer. */
const SHOUTED = /^[A-Z][A-Z' ]{6,}(?=\s+[—–-]|:)/;

/**
 * Where a question stands, as a reader can use it: without the marker the
 * label repeats, without the headings of the run's log, at most two
 * sentences. Undefined when nothing is left ("Unresolved."), which was the
 * whole answer of 40 questions; the longest had 17,090 characters.
 */
export function claimStanding(resolution: string): string | undefined {
  let text = resolution.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) text = text.replace(ONLY_OPEN, '').replace(/^\W*unresolved,?\s+(?:and|but)\s+(?:is\s+)?(?:now\s+)?/i, '').replace(STILL_OPEN, '').replace(LOG_HEADING, '').replace(LOG_DAY, '').trim();
  text = text.replace(SHOUTED, (m) => m[0] + m.slice(1).toLowerCase());
  const out: string[] = [];
  for (const s of splitSentences(text)) {
    if (out.length === STANDING_SENTENCES || (out.length && [...out, s].join(' ').length > STANDING_MAX)) break;
    out.push(s);
  }
  let said = out.join(' ').trim();
  if (said.length > STANDING_MAX) {
    // One endless sentence: cut at its last clause that fits.
    const cut = said.slice(0, STANDING_MAX);
    const at = Math.max(cut.lastIndexOf('; '), cut.lastIndexOf('. '), cut.lastIndexOf(' — '));
    said = at > 80 ? `${cut.slice(0, at)}.` : `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:]$/, '')}…`;
  }
  if (!/\p{L}{3}/u.test(said)) return undefined;
  return said[0].toUpperCase() + said.slice(1);
}

/** A side is who holds it: "UN / Health Authorities (validated)" already said who was right. */
export const sideName = (label: string): string =>
  label.replace(/\s*\((?:disputed|validated|verified|unverified|confirmed|refuted|debunked)\)\s*$/i, '').trim() || label;
