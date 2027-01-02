/**
 * digest-text.ts — what a reader sees of a digest (plan 0.3, 2026-12-22).
 *
 * A digest should say what happened. Of the 1,111 written in the month to
 * 22 December 2026, 307 also said what the run did: "Searches found no new
 * dated events", "The hero headline was updated", "Other sections are
 * unchanged". Those sentences reach the briefing pages, the feeds, the
 * homepage cards and the newsletter.
 *
 * `readerDigestText()` leaves out the sentences that only describe the run.
 * It works on whole sentences and keeps any that states a figure of its own:
 * "The inflation KPI was updated to 7.8%" is badly put, but it is news. The
 * loader applies it, so files and their translations stay as they are;
 * scripts/fix-event-lint.ts applies it to the digests a run just wrote.
 *
 * Pure: no I/O.
 */
import type { DigestEntry } from './schemas';
import { isHollowDigest } from './rss-digests';
import { splitSentences } from './sentences';

export { splitSentences };

/** "Data updated 2026-08-31." in the languages a footer note is written in. Runs add one and never take the last away. */
const DATE_STAMP = /(?:Data updated|Datos actualizados el|Données mises à jour le|Dados atualizados em)\s+[\d/-]{8,10}\.\s*/gi;

/**
 * A topic's note on its sources, for the foot of its page: whole sentences up
 * to `max` characters, or the first one cut at a comma. Runs kept adding the
 * day's news to it: one had reached 14,000 characters. Nor the dates of past
 * runs: the line beside it says when the topic was last updated.
 */
export function footerNoteText(note: string, max = 240): string {
  const clean = note.replace(DATE_STAMP, '').trim();
  if (clean.length <= max) return clean;
  const [first = '', ...rest] = splitSentences(clean);
  if (first.length > max) return `${first.slice(0, max).replace(/[,;]?[^,;]*$/, '')}…`;
  let out = first;
  for (const s of rest) {
    if (out.length + 1 + s.length > max) break;
    out += ` ${s}`;
  }
  return out;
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

/** Digits of a date range ("Dec 8-15", "15–22 Nov") and of a tier ("Tier 1-2"), which are not figures. */
const NOT_FIGURES = [
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\s*[-–—]\s*\d{1,2}\b/gi,
  /\b\d{1,2}\s*[-–—]\s*\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi,
  /\btiers?[- ]?\d(?:\s*[-–/]\s*\d)?\b/gi,
];

/** What a digest calls its own files and fields. */
const OWN = String.raw`(?:KPIs?|sections?|hero(?: (?:headline|line|subtitle|text))?|headline(?: and subtitle)?|map (?:points?|lines?|entries|data)|event files?|gap days?|data(?: files?)?|tracker data|figures|records?|timeline|(?:casualty|economic|political|claims|humanitarian)[\w -]{0,25}(?:KPIs?|table|section|data|figures))`;
const EVENTS = String.raw`(?:(?:new|dated|verified|verifiable|further|other|additional|qualifying|separate|newer|sourced|gap-day|multi-source)[, ]+)*(?:events?|event files?|entries|map (?:points?|lines?|entries)|KPI changes?)`;
const DONE = String.raw`(?:added|created|filed|logged|recorded|written|backfilled|made|warranted|changed)`;
const TOUCHED = String.raw`(?:unchanged|updated|refreshed|rewritten|re-?verified|re-?confirmed|re-?checked|re-?dated|re-?stamped|corrected|revised|realigned|added|changed|needed)`;

/** Sentences about the run, not about the subject. */
const RUN_SENTENCES: readonly RegExp[] = [
  // "Searches for Nov 17-24 found no new combat events…"
  /^(?:quiet run[:,;]?\s*)?(?:(?:the|a|web|nightly|further|repeated|repeat|additional|targeted|today's|several|dated)\s+)*(?:search(?:es|ing)?|searched|review(?:ed)?)\b(?=.*\b(?:no|not|none|nothing|nor|only|thin|complete)\b)(?!.*:(?:\s+\S+){9})/i,
  /^reviewed\b/i,
  /^quiet run\b/i,
  // "No new dated events were found…", "No newer casualty figures were located…"
  new RegExp(String.raw`^no\s+(?:\w+[\w'-]*[, ]+){0,3}?(?:new|newer|newly|other|further|additional|separate|qualifying|later|fresh|verified|verifiable|dated)\b[^.;]{0,110}\b(?:found|identified|located|surfaced|added|filed|logged|this run)\b`, 'i'),
  new RegExp(String.raw`^no\s+${EVENTS}\b[^.;]{0,60}\b(?:${DONE}|this run)\b`, 'i'),
  new RegExp(String.raw`^no\s+(?:other\s+)?${OWN}\b[^.;]{0,40}\b(?:was|were)\b[^.;]{0,20}\b${TOUCHED}\b`, 'i'),
  // "…, so no events were added", "none were recorded", "was not added"
  new RegExp(String.raw`\bno\s+${EVENTS}\b[^.;]{0,40}\b(?:was|were|are)\s+${DONE}\b`, 'i'),
  /\bnone\s+(?:of\s+\w+\s+)?(?:was|were)\s+(?:added|recorded|filed|logged)\b/i,
  /\b(?:was|were|is|are)\s+(?:therefore\s+)?not\s+(?:added|filed|logged|recorded as an event)\b/i,
  // "Other sections are unchanged", "The hero line and the war-risk KPI were updated"
  new RegExp(String.raw`^(?:(?:the|all|other|existing|remaining|both|two|three|several|live|some)\s+)*(?:[\w'-]+\s+){0,5}?${OWN}\b[^.;]{0,60}\b(?:was|were|is|are|remain|remains|stay|left)\b[^.;]{0,30}\b${TOUCHED}\b`, 'i'),
  // "Refreshed the KPIs accordingly", "Backfilled the tracker's core record"
  new RegExp(String.raw`^(?:added|updated|refreshed|re-?verified|re-?confirmed|re-?checked|backfilled|corrected|rewrote|reviewed)\s+(?:\w+[\w'’-]*\s+){0,5}?${OWN}\b`, 'i'),
  // "Two previously missing late-October events were added."
  /^(?:(?:the|one|two|three|four|five|six|several|some)\s+)?(?:(?:previously|missing|new|older|earlier|recent|late|early|mid|dated)[\w-]*\s+)*events?\s+(?:was|were)\s+(?:added|created|filed|logged|backfilled|enriched)\b/i,
  /\bnothing (?:was|were) added\b/i,
  /^only the last-updated\b/i,
  // The tracker as an object: its flag, its siblings.
  /\bflagged (?:as )?breaking\b|\bbreaking flag\b|\bsibling trackers?\b|\bbaseline monitoring\b/i,
  // What the run could not read.
  /\bHTTP\s*[45]\d\d\b|\bcould not be (?:opened|fetched|retrieved|accessed)\b|\bnot retrievable\b|\bfeed summary\b/i,
  // Says so itself.
  /\bthis (?:run|pass|session)\b|\b(?:in|for|during) this update\b/i,
];

export interface ReaderDigest {
  text: string;
  /** Sentences left out, for the tests and the writer's log. */
  removed: string[];
}

/** Is this sentence only about what the run did? */
export function isRunSentence(sentence: string): boolean {
  if (!RUN_SENTENCES.some((re) => re.test(sentence))) return false;
  let s = sentence;
  for (const re of NOT_FIGURES) s = s.replace(re, ' ');
  return !statesFigure(s);
}

/** "No new step was found; the ceasefire is holding" keeps its second half (also after ", and the …"). */
function readerClauses(sentence: string): string {
  const parts = sentence.split(/;\s+|,\s+and\s+(?=the\s)/);
  if (parts.length === 1) return '';
  const rest = parts.filter((p) => !isRunSentence(p) && !/^(?:no|not|so|none)\b/i.test(p) && p.split(/\s+/).length >= 5).join('; ');
  if (!rest) return '';
  const text = rest.charAt(0).toUpperCase() + rest.slice(1);
  return /[.!?]["'”’)]?$/.test(text) ? text : `${text}.`;
}

/** The digest without the sentences that only describe the run; `''` when nothing else is left. */
export function readerDigestText(summary: string): ReaderDigest {
  const removed: string[] = [];
  const kept: string[] = [];
  for (const s of splitSentences(summary)) {
    if (!isRunSentence(s)) { kept.push(s); continue; }
    removed.push(s);
    const rest = readerClauses(s);
    if (rest) kept.push(rest);
  }
  // Nothing to leave out: the original, byte for byte.
  return removed.length === 0 ? { text: summary, removed } : { text: kept.join(' '), removed };
}

/**
 * A breaking title cut at 90 characters ("…the Khyber…") is the start of its
 * own summary. The page shows the summary, which already holds the rest.
 */
export function wholeDigestTitle(title: string, summary: string): string {
  const raw = title.trim();
  if (!/[.…]$/.test(raw)) return title;
  const breaking = /^\s*Breaking:\s*/i.test(raw);
  const stem = raw.replace(/^\s*Breaking:\s*/i, '').replace(/[.…]+$/, '').trim();
  const sum = summary.trim();
  if (!stem || !sum.startsWith(stem)) return title;
  return breaking ? `Breaking: ${sum}` : sum;
}

/**
 * The digests as pages and feeds show them. One that says nothing but "no new
 * events" keeps its entry (its date counts as a visit) with an empty summary.
 */
export function readerDigests<T extends DigestEntry>(digests: readonly T[]): T[] {
  return digests.map((d) => {
    const { text, removed } = readerDigestText(d.summary);
    const title = wholeDigestTitle(d.title, text || d.summary);
    if (isHollowDigest(d)) return d.summary ? { ...d, title, summary: '' } : { ...d, title };
    return removed.length || title !== d.title ? { ...d, title, summary: removed.length ? text : d.summary } : d;
  });
}
