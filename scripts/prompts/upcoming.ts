#!/usr/bin/env tsx
/**
 * upcoming.ts — how an agent keeps a topic's dates ahead (plan 4.2), for the
 * nightly and the heavy scan's act job. `scripts/settle-upcoming.ts` checks
 * every row a run touches.
 *
 *   npx tsx scripts/prompts/upcoming.ts --slug <tracker> > /tmp/upcoming.txt
 */
import { pathToFileURL } from 'node:url';
import { CALENDARS } from '../economic-calendar';
import type { UpcomingItem } from '../../src/lib/schemas';
import { loadUpcoming } from '../../src/lib/upcoming-node';
import { lastDay } from '../../src/lib/upcoming';

export function renderUpcomingPrompt(slug: string, rows: readonly UpcomingItem[], today: string): string {
  const over = rows.filter((r) => lastDay(r) < today);
  const ahead = rows.filter((r) => lastDay(r) >= today);
  const begun = ahead.filter((r) => r.date.length === 10 && r.date <= today);
  const feeds = CALENDARS.filter((c) => c.topics.includes(slug));
  const list = (xs: readonly UpcomingItem[]) => xs.map((r) => `  - ${r.date}${r.until ? ` to ${r.until}` : ''} · ${r.id} · ${r.title}`);
  return [
    `DATES AHEAD — trackers/${slug}/data/upcoming.json is what is due in this topic: a vote, a ruling, a deadline, a summit,`,
    'a launch, the day a measure takes effect. Readers see it as "What comes next" and can save it to their calendar.',
    'It is an array; create the file if it does not exist. Each row:',
    '  { "id": "kebab-case-and-unique", "date": "YYYY-MM-DD", "until": "YYYY-MM-DD",',
    '    "title": "what is due, one line, without the date", "titleEs": "the same line in Latin American Spanish",',
    '    "tentative": true, "eventId": "the event of this topic that announced it",',
    '    "sources": [{ "name": "...", "url": "https://...", "tier": 2 }] }',
    '"title" and "titleEs" carry no full stop. "titleEs" says it in the present or the future ("Los aranceles subirán a 50%"), never with',
    '"debe" unless somebody is obliged.',
    '"date" may be "YYYY-MM" when only the month is known. "until" only for something that lasts several days; "tentative" only',
    'when the source itself says the date may move; "eventId" only when there is such an event.',
    'ADD a row when a source you read this run states a day ahead that a reader of this topic would want to know, at most',
    '4 a run. Skip routine days, anniversaries, forecasts ("could happen by summer") and anything without a stated day or',
    'month. CHANGE the date, with the new source, when it was moved; REMOVE the row when it was called off.',
    'A tour or a series is one row per place with every night: "date" the first, "until" the last, the nights in the title when they',
    'do not follow each other. A date the summary at the top of this topic gives as due must be here too, with the same day.',
    'Give a clock time in the title only with its zone, and the same one the events of this topic use.',
    'A check opens the page: a row whose page does not name that day is taken out. No figure or name the page does not give.',
    ...(ahead.length ? ['Already there:', ...list(ahead)] : ['There is none yet.']),
    ...(feeds.length ? [`Rows ${feeds.map((c) => `${c.key}-<day>`).join(', ')} come from the publishers' own calendars every day: do not add, change or remove them.`] : []),
    ...(begun.length ? [
      'IT IS HAPPENING NOW — if heroHeadline or heroSubtitle still announce it as due, rewrite both to say that it began and how it goes:',
      ...list(begun),
    ] : []),
    ...(over.length ? [
      'THEIR DAY HAS COME — search what happened, record it as an event (or as nothing, if nothing did), then remove the row:',
      ...list(over),
    ] : []),
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const slug = process.argv[process.argv.indexOf('--slug') + 1] ?? '';
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) throw new Error('--slug <tracker> is required');
  let rows: UpcomingItem[] = [];
  try { rows = loadUpcoming(slug); } catch (e) { console.error(`upcoming.json of ${slug} cannot be read: ${(e as Error).message.slice(0, 200)}`); }
  console.log(renderUpcomingPrompt(slug, rows, new Date().toISOString().slice(0, 10)));
}
