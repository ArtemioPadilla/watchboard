#!/usr/bin/env tsx
/**
 * spanish-event.ts — asks the heavy scan's act session for what it wrote in
 * Spanish too. A breaking story was up in English within the hour and the
 * Spanish page kept the news of two days before until the next translation run
 * (the strikes on Iran, 2 Jan 2027). scripts/ci/remember-spanish.ts checks it
 * and files it in the translation memory.
 *
 *   npx tsx scripts/prompts/spanish-event.ts > /tmp/spanish.txt
 */
import { pathToFileURL } from 'node:url';
import { SPANISH_STYLE } from '../lib/house-style.js';

export function renderSpanishPrompt(): string {
  return [
    'IN SPANISH — for every event you created or whose title, detail or whyItMatters you changed, return in `spanish` an entry',
    '{"id", "title", "detail", "whyItMatters"}: those same texts, whole, translated from what you left in the file (leave out',
    '`whyItMatters` if the event has none). If you changed heroHeadline or heroSubtitle in meta.json, add one more entry with',
    'id "meta": its `title` is the headline and its `detail` the subtitle. Same facts and same figures, nothing added and nothing',
    'left out. Only in your reply: no Spanish in the files. Write the Spanish last, once the English is final.',
    '',
    SPANISH_STYLE,
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(renderSpanishPrompt());
