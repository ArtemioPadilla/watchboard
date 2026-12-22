#!/usr/bin/env tsx
/**
 * why-it-matters.ts — how an agent fills an event's `whyItMatters`, for the
 * nightly and the heavy scan's act job (plan 3.1).
 *
 *   npx tsx scripts/prompts/why-it-matters.ts > /tmp/why.txt
 *
 * `scripts/settle-why.ts` keeps the sentence only if everything in it is in
 * the event or in what its tracker already says, with the limits given here.
 */
import { pathToFileURL } from 'node:url';
import { WHY } from '../edition/judge';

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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log(renderWhyPrompt());
