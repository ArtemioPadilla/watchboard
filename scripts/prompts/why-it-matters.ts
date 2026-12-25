#!/usr/bin/env tsx
/**
 * why-it-matters.ts — how an agent writes an event for somebody who has not
 * followed the subject, for the nightly and the heavy scan's act job: its
 * `whyItMatters` (plan 3.1), its acronyms (plan 5.1) and the house style (6.3).
 *
 *   npx tsx scripts/prompts/why-it-matters.ts > /tmp/why.txt
 *
 * `scripts/settle-why.ts` keeps the sentence only if everything in it is in
 * the event or in what its tracker already says, with the limits given here.
 */
import { pathToFileURL } from 'node:url';
import { WHY } from '../edition/judge';
import { ENGLISH_STYLE } from '../lib/house-style';

export function renderWhyPrompt(): string {
  return [
    'WHY IT MATTERS — for each new event you may add "whyItMatters" (string, on the event object): ONE English',
    `sentence of ${WHY.min}-${WHY.max} characters for a reader who has not followed the subject. Say what the event changes,`,
    'interrupts or adds up to, with facts that are in the event itself or already in this tracker (its KPIs, its events of',
    'the last weeks). A fact with its measure is better than an adjective.',
    '  Good: "The UN force he is visiting has days left: its mandate ends on 31 December."',
    '  Bad: "This is a significant development that could have major implications."',
    'No prediction, no opinion, no question, no "unprecedented", and no count, record or "first" that nobody stated. Do not',
    'repeat the title. When the facts do not say why it matters, leave the field out: most events need none. A check takes',
    'out any sentence with a name or a figure it cannot find.',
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log([ENGLISH_STYLE, renderWhyPrompt(), renderAcronymPrompt()].join('\n\n'));
