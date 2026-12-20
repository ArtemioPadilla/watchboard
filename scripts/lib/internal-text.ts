/**
 * internal-text.ts — pipeline and process notes that must not reach the
 * reader (2026-12-20, round-3 audit, agents #2).
 *
 * The act and nightly agents wrote their working notes into the public text
 * of events: "The article could not be opened (HTTP 403)", "per a feed
 * summary", "by this job", "not confirmed by Watchboard". 174 of 435 December
 * partition files carried at least one (261 events), and 62 of their Spanish
 * copies. The site shows `title` and `detail` as they are, so the reader saw
 * the pipeline talking to itself. Such a note belongs in `confidenceReason`,
 * which the "unverified" rule reads (src/lib/event-verification.ts) and the
 * site does not show.
 *
 * Two uses, both pure:
 *   - `findInternalText()` — the lint rule `internal-text` (scripts/lib/event-lint.ts),
 *     an error on new events.
 *   - `stripInternalSentences()` — the fixer (scripts/fix-event-lint.ts and the
 *     hourly act job's settle step): removes a sentence only when it is
 *     unambiguous — it matches a pattern below and states no figure of its
 *     own — and returns it so the caller moves it to `confidenceReason`.
 *     Anything else is left for a person and listed as ambiguous.
 *
 * Patterns name the subject (article, page, post, link…) so news text such as
 * "the dispute could not be resolved" is not touched.
 */

export interface InternalPattern {
  id: string;
  re: RegExp;
}

const SUBJECT = String.raw`(?:article|articles|page|pages|post|posts|link|text|report|story|piece|url|source|website|original|feed|release|statement)`;
const VERB = String.raw`(?:opened|open|fetched|fetch|read|retrieved|retrieve|resolved|resolve|accessed|access|loaded|load)`;

export const INTERNAL_PATTERNS: readonly InternalPattern[] = [
  { id: 'read-failure', re: new RegExp(String.raw`\b${SUBJECT}\b[^.;:]{0,80}?\b(?:could ?n[o']t|cannot|can't|(?:was|were) unable to|failed to)\s+(?:be\s+)?${VERB}\b`, 'i') },
  { id: 'read-failure', re: new RegExp(String.raw`\b(?:could ?n[o']t|cannot|(?:was|were) unable to|failed to)\s+(?:open|fetch|read|retrieve|resolve|access|load)\s+(?:the\s+|its\s+|this\s+)?(?:full\s+|original\s+|linked\s+|underlying\s+)?${SUBJECT}\b`, 'i') },
  { id: 'http-status', re: /\bHTTP\s*[45]\d\d\b/i },
  { id: 'feed-summary', re: /\b(?:feed|triage)(?:'s)?\s+(?:summary|summaries|headline|headlines|description|item|data)\b|\btriage summary\b/i },
  { id: 'headline-only', re: /\bonly the (?:outlet's |report's |report )?(?:headline|title)\b[^.;]{0,40}\b(?:was|were|is) (?:available|recorded|known)\b|\b(?:rests|based) (?:only )?on the (?:outlet's )?headline\b|\bheadline only\b|\bonly the headline (?:claim|summary)\b/i },
  { id: 'this-run', re: /\b(?:by|for|in|during|from) this (?:job|run|update|pipeline|scan|entry|file)\b|\bby the pipeline\b|\bat write time\b|\bwhen this (?:entry |event |item )?was written\b|\bat the time this (?:entry|event) was written\b/i },
  { id: 'watchboard', re: /\bWatchboard\b/ },
  { id: 'pipeline-name', re: /\b(?:heavy|light)[- ]scan\b|\breview manifest\b|\bsibling brief\b|\bontology context\b|\baccording to an event logged\b|\bWeb(?:Fetch|Search)\b/i },
];

/** The fields a reader sees. `confidenceReason` is not one of them. */
export const PUBLIC_EVENT_FIELDS = ['title', 'detail', 'summary'] as const;

export interface InternalHit {
  field: string;
  id: string;
  match: string;
}

/** Internal notes in one text, first match per pattern id. */
export function findInternalText(text: unknown): Array<{ id: string; match: string }> {
  if (typeof text !== 'string' || !text) return [];
  const out: Array<{ id: string; match: string }> = [];
  const seen = new Set<string>();
  for (const p of INTERNAL_PATTERNS) {
    if (seen.has(p.id)) continue;
    const m = text.match(p.re);
    if (m) {
      seen.add(p.id);
      out.push({ id: p.id, match: m[0] });
    }
  }
  return out;
}

/** Internal notes in an event's public fields. */
export function findInternalTextInEvent(ev: Record<string, unknown>): InternalHit[] {
  const out: InternalHit[] = [];
  for (const field of PUBLIC_EVENT_FIELDS) for (const h of findInternalText(ev[field])) out.push({ field, ...h });
  return out;
}

/** Abbreviations a sentence does not end at ("U.S. Army", "Gen. Smith", "Dec. 5"). */
const ABBREV = /(?:\b[A-Z]\.){2,}$|\b(?:Mr|Mrs|Ms|Dr|Gen|Lt|Col|Sgt|Capt|Gov|Sen|Rep|Rev|St|No|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|vs|approx|est|Inc|Ltd|Co|Jr|Sr)\.$/;

/** Split prose into sentences, keeping each sentence's own text. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  const re = /[.!?](?=["'”’)]?\s+(?=["'“(]?[A-Z0-9]))/g;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + 1;
    const piece = text.slice(start, end);
    if (ABBREV.test(piece)) continue;
    // Closing quote or bracket belongs to the sentence.
    let close = end;
    while (close < text.length && /["'”’)]/.test(text[close])) close++;
    out.push(text.slice(start, close).trim());
    start = close;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/** Numbers a process note may carry without stating a fact: HTTP codes, years, calendar days. */
const ALLOWED_NUMBERS = [
  /\bHTTP\s*[45]\d\d\b/gi,
  /\b(?:on\s+)?\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?(?:\s+(?:19|20)\d{2})?\b/gi,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+(?:19|20)\d{2})?\b/gi,
  /\b(?:19|20)\d{2}\b/g,
  /\b\d{1,2}:\d{2}\s*(?:UTC|GMT)?\b/gi,
  /\b[45]\d\d\b/g,
];

/** Does the sentence state a figure of its own (anything numeric beyond dates and HTTP codes)? */
export function statesFigure(sentence: string): boolean {
  let s = sentence;
  for (const re of ALLOWED_NUMBERS) s = s.replace(re, ' ');
  return /\d/.test(s);
}

/**
 * Clauses that are pure process notes inside an otherwise factual sentence:
 * ", per a feed summary", ", per a Dec 6 feed summary", "(per the triage summary)".
 */
const PROCESS_CLAUSES: readonly RegExp[] = [
  /\s*(?:,|\()\s*(?:per|from|according to|citing|based on) (?:a|the) (?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2} )?(?:feed|triage)(?:'s)? (?:summary|headline|description)\)?(?=[.,;]|$)/gi,
];

export interface StripResult {
  text: string;
  /** Sentences and clauses taken out, to move to `confidenceReason`. */
  removed: string[];
  /** Sentences that match a pattern but state a figure: left in place for a person. */
  ambiguous: string[];
}

/** Remove the unambiguous internal notes from one public text. */
export function stripInternalSentences(text: string): StripResult {
  const removed: string[] = [];
  const ambiguous: string[] = [];
  let working = text;
  for (const re of PROCESS_CLAUSES) {
    working = working.replace(re, (m) => {
      removed.push(m.replace(/^[\s,(]+|[\s)]+$/g, ''));
      return '';
    });
  }
  const kept: string[] = [];
  const isNote = (part: string) => findInternalText(part).length > 0 && !statesFigure(part) && !/^["'“]/.test(part) && part.length <= 400;
  for (const sentence of splitSentences(working)) {
    if (findInternalText(sentence).length === 0) {
      kept.push(sentence);
      continue;
    }
    // A sentence may mix a fact and a note ("X says five tankers were hit;
    // the post itself could not be opened, so this is unconfirmed"): drop
    // only the clauses that are notes, keep the rest as it was.
    const clauses = sentence.replace(/[.!?]$/, '').split(/;\s+/);
    const notes = clauses.filter(isNote);
    const rest = clauses.filter((c) => !isNote(c));
    if (rest.length === 0 && isNote(sentence)) {
      removed.push(sentence);
      continue;
    }
    if (notes.length > 0 && rest.length > 0 && rest.every((c) => findInternalText(c).length === 0)) {
      removed.push(...notes);
      kept.push(`${rest.join('; ')}${/[.!?]$/.test(sentence) ? sentence.slice(-1) : '.'}`);
      continue;
    }
    ambiguous.push(sentence);
    kept.push(sentence);
  }
  // Nothing removed: hand the original back byte for byte.
  if (removed.length === 0) return { text, removed, ambiguous };
  return { text: kept.join(' ').replace(/\s{2,}/g, ' ').trim(), removed, ambiguous };
}

/** `confidenceReason` with the removed notes appended (each once). */
export function appendToReason(reason: unknown, notes: readonly string[]): string {
  const base = typeof reason === 'string' ? reason.trim() : '';
  const add = notes.map((n) => n.trim()).filter((n) => n && !base.includes(n));
  if (add.length === 0) return base;
  const joined = add.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).map((n) => (/[.!?]$/.test(n) ? n : `${n}.`)).join(' ');
  return base ? `${/[.!?]$/.test(base) ? base : `${base}.`} ${joined}` : joined;
}

/**
 * Clean one event in place: strip `detail` and `summary` (never `title`: a
 * title with a process note is rewritten by a person), move what was removed
 * to `confidenceReason`. Returns what changed.
 */
export function cleanEventText(ev: Record<string, unknown>): { changed: boolean; removed: string[]; ambiguous: string[] } {
  const removed: string[] = [];
  const ambiguous: string[] = [];
  for (const field of ['detail', 'summary'] as const) {
    const v = ev[field];
    if (typeof v !== 'string' || !v) continue;
    const r = stripInternalSentences(v);
    ambiguous.push(...r.ambiguous);
    // Never leave a field empty: a detail that was only a process note stays for a person.
    if (r.removed.length && r.text) {
      ev[field] = r.text;
      removed.push(...r.removed);
    } else if (r.removed.length) {
      ambiguous.push(...r.removed);
    }
  }
  if (removed.length) ev.confidenceReason = appendToReason(ev.confidenceReason, removed);
  for (const h of findInternalText(ev.title)) ambiguous.push(`title: ${h.match}`);
  return { changed: removed.length > 0, removed, ambiguous };
}
