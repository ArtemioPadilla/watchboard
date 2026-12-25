#!/usr/bin/env tsx
/**
 * why-it-matters.ts — how an agent writes an event for somebody who has not
 * followed the subject, for the nightly and the heavy scan's act job: its
 * `whyItMatters` (plan 3.1), its acronyms (plan 5.1), the house style (6.3) and
 * how long a detail and a note may be (plan 6.4).
 *
 *   npx tsx scripts/prompts/why-it-matters.ts > /tmp/why.txt
 *
 * `scripts/settle-why.ts` keeps the sentence only if everything in it is in
 * the event or in what its tracker already says, with the limits given here.
 */
import { pathToFileURL } from 'node:url';
import { FOOTER_LIMIT, NOTE_LIMIT } from '../../src/lib/note-text';
import { WHY } from '../edition/judge';
import { ENGLISH_STYLE } from '../lib/house-style';

export function renderWhyPrompt(): string {
  return [
    'WHY IT MATTERS — "whyItMatters" (string, on the event object): ONE English sentence of',
    `${WHY.min}-${WHY.max} characters for a reader who has not followed the subject. WRITE IT on every new event that is breaking`,
    'news, reports deaths, changes who governs, a law, a border or a ceasefire, or moves one of this tracker\'s KPIs; on the',
    'others, when it helps. Say what the event changes, interrupts or adds up to, with facts that are in the event itself or',
    'already in this tracker (its KPIs, its events of the last weeks). A fact with its measure is better than an adjective.',
    '  Good: "The UN force he is visiting has days left: its mandate ends on 31 December."',
    '  Good: "It is the third strike on the port this month, and most of the country\'s grain leaves through it."',
    '  Bad: "This is a significant development that could have major implications."',
    'No prediction, no opinion, no question, no "unprecedented", and no count, record or "first" that nobody stated. Do not',
    'repeat the title. A check takes out any sentence with a name or a figure it cannot find; the event stays, so try.',
  ].join('\n');
}

/** The page explains the acronyms of src/data/glossary.json; one that is new needs its name in the text. */
export function renderAcronymPrompt(): string {
  return [
    'ACRONYMS — in "detail", write a name in full the first time and its acronym after it: "the Maritime Trade Operations',
    'agency (UKMTO)". Leave out the acronym if you do not use it again. Only the ones everybody reads as words need no',
    'name: US, UK, UN, EU, NATO, NASA, AI, GDP. The same for ranks, laws, weapons and programmes known by letters.',
  ].join('\n');
}

/** A program holds the notes to these limits (scripts/settle-notes.ts); the page splits a detail into paragraphs. */
export function renderLengthPrompt(): string {
  return [
    'LENGTH — "detail" is news, not a log: at most about 120 words in short sentences (30 words or fewer), what is known today',
    'first. When a later report changes a figure or a name, rewrite "title" and "detail" with it and give the earlier one half a',
    'sentence; never append "UPDATE:" at the end, and never leave a detail that contradicts its title. Do not write about',
    '"this tracker", what was "previously logged", ids, coordinates or the map.',
    `A note ("contestNote", "deltaNote", "delta", a casualties "note", an econ "change") is at most ${NOTE_LIMIT.sentences} sentences and ${NOTE_LIMIT.words} words: what the`,
    'figure counts, who gives it and who disputes it. Replace it, never add to it: what happened each day is an event. A',
    'longer one goes back to what it said before the run.',
    `"footerNote" (meta.json) names the main sources in at most ${FOOTER_LIMIT.words} words, without figures, dates or news. Leave it as it is.`,
    'Plain text everywhere: no "**", no " -- ".',
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log([ENGLISH_STYLE, renderWhyPrompt(), renderAcronymPrompt(), renderLengthPrompt()].join('\n\n'));
