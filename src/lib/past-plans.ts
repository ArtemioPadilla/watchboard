/**
 * past-plans.ts — a note that announces what already should have happened.
 *
 * "A further round of formal talks is set for Sep 28–29", read on Christmas
 * Eve (audit h4b 33): nobody had come back to the note. Whoever checks the
 * figure rewrites the sentence with what happened, or takes it out. Pure.
 */
import { splitSentences } from './digest-text';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
const PLAN = new RegExp(`\\b(?:is|are|remains?|now)?\\s*(?:planned|scheduled|set|slated|due|expected)\\s+(?:to\\s+\\w+(?:\\s+\\w+){0,8}?\\s+)?(?:for|on|by|in)\\s+(?:early |mid-|late )?${MONTH}(?:\\s+(\\d{1,2})(?:\\s*[–-]\\s*(\\d{1,2}))?)?(?:,?\\s+(20\\d{2}))?`, 'gi');
/** "Had been set for", "was due": the sentence knows it is the past. */
const TOLD = /\b(?:was|were|had been|originally|previously|formally)\s+(?:planned|scheduled|set|slated|due|expected)\b|\b(?:postponed|put off|cancell?ed|delayed|as scheduled|took place)\b/i;

/** Sentences of `text`, written on `written`, whose planned day was more than `grace` days before `today`. */
export function pastPlans(text: string, written: string, today: string, grace = 14): string[] {
  const out: string[] = [];
  for (const s of splitSentences(text)) {
    if (TOLD.test(s)) continue;
    for (const m of s.matchAll(PLAN)) {
      const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
      const day = Number(m[3] ?? m[2] ?? 28);
      let year = Number(m[4] ?? written.slice(0, 4));
      // "Due in January", written in December, is next January.
      if (!m[4] && month + 1 < Number(written.slice(5, 7))) year += 1;
      const due = new Date(Date.UTC(year, month, day + grace)).toISOString().slice(0, 10);
      if (due < today) { out.push(s); break; }
    }
  }
  return out;
}
