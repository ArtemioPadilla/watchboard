#!/usr/bin/env npx tsx
/**
 * The day's edition (plan 1.2). Two steps around one short session:
 *
 *   npx tsx scripts/edition/cli.ts plan   [--date YYYY-MM-DD] [--force]
 *     chooses the stories (src/lib/edition.ts) and writes .edition/
 *     {draft,context}.json, prompt.txt and selection.md.
 *     Exit 78: no edition today (fewer than EDITION_MIN stories, or the day
 *     already has one and --force is not given).
 *   npx tsx scripts/edition/cli.ts finish [--date YYYY-MM-DD]
 *     judges what the session wrote (judge.ts) and writes
 *     public/_edition/YYYY-MM-DD.json. Without a session's file the edition
 *     goes out with the events' own text and no "why it matters".
 *
 * The same session names the storylines the rule found and rewrites the
 * sentence of the ones that moved (plan 5.2, stories.ts); `finish` writes them
 * to ontology/threads.json.
 *
 * Only writer of public/_edition/.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  chooseStories, daysBetween, EDITION_MIN, EditionSchema, offeredDates, storyText, storyTitle, toStory, upcomingDates,
  type Edition, type EditionEvent, type EditionStory, type Upcoming,
} from '../../src/lib/edition.js';
import { EDITION_DIR, loadEditions } from '../../src/lib/edition-node.js';
import { loadAllTrackers } from '../lib/load-trackers-node.js';
import { servedSpanishFile } from '../lib/spanish-channels.js';
import { judgeTexts } from './judge.js';
import { keptDates, loadEditionEvents } from './load.js';
import { CONTEXT_PATH, editionPrompt, RAW_PATH } from './prompt.js';
import { applyStories, storiesToName, type OfferedStory } from './stories.js';
import { threadEvents, writeThreads } from '../ontology/build-threads.js';
import { loadThreadFile } from '../../src/lib/ontology/threads-node.js';
import { eventKey } from '../../src/lib/ontology/relations.js';
import type { ThreadEvent } from '../../src/lib/ontology/threads.js';

const ROOT = resolve(import.meta.dirname, '../..');
const WORK = join(ROOT, '.edition');
/** How far back the context and the upcoming dates read. */
const CONTEXT_DAYS = 14;
const UPCOMING_OFFERED = 12;

const readJson = <T>(p: string): T | null => {
  try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; }
};
const write = (name: string, body: unknown): void =>
  writeFileSync(join(WORK, name), typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`);

/** The event's Spanish as the site already serves it, if it does. */
function servedSpanish(s: EditionStory): { title: string; text: string } | null {
  const list = servedSpanishFile(join(ROOT, 'trackers', s.tracker), `events/${s.day}.json`);
  const e = Array.isArray(list) ? (list as { id?: string; title?: string; detail?: string }[]).find((x) => x.id === s.eventId) : null;
  return e?.title && e.detail ? { title: storyTitle(e.title), text: storyText(e.detail) } : null;
}

/** Every event with its happening, by `tracker/event`: what a storyline is made of. */
const storyEvents = (): Map<string, ThreadEvent> => new Map(threadEvents(ROOT).map((e) => [eventKey(e), e]));

interface StoryContext {
  tracker: string;
  eventId: string;
  title: string;
  text: string;
  spanish: boolean;
  context: {
    subject: string;
    about?: string;
    wholeEvent: string;
    whereThingsStand?: string;
    /** `checkedOn`: when we looked. The day a figure is of is in its label or source. */
    figures: { label: string; value: string; source?: string; checkedOn?: string }[];
    before: { day: string; title: string }[];
    alsoToldAs: string[];
  };
}

function contextOf(s: EditionStory, events: readonly EditionEvent[], names: ReadonlyMap<string, { name: string; description?: string }>): StoryContext {
  const dir = join(ROOT, 'trackers', s.tracker, 'data');
  const meta = readJson<{ heroHeadline?: string; heroSubtitle?: string }>(join(dir, 'meta.json'));
  const kpis = readJson<{ label?: string; value?: unknown; source?: string; lastUpdated?: string }[]>(join(dir, 'kpis.json')) ?? [];
  const own = events.find((e) => e.tracker === s.tracker && e.id === s.eventId);
  const t = names.get(s.tracker);
  return {
    tracker: s.tracker,
    eventId: s.eventId,
    title: s.title.en,
    text: s.text.en,
    spanish: Boolean(s.title.es && s.text.es),
    context: {
      subject: t?.name ?? s.tracker,
      ...(t?.description ? { about: t.description } : {}),
      wholeEvent: own?.detail ?? s.text.en,
      ...(meta?.heroHeadline ? { whereThingsStand: [meta.heroHeadline, meta.heroSubtitle].filter(Boolean).join(' ') } : {}),
      figures: kpis.filter((k) => k.label && k.value !== undefined).slice(0, 8)
        .map((k) => ({ label: String(k.label), value: String(k.value), ...(k.source ? { source: k.source } : {}), ...(k.lastUpdated ? { checkedOn: k.lastUpdated.slice(0, 10) } : {}) })),
      before: events.filter((e) => e.tracker === s.tracker && e.id !== s.eventId && !e.unverified && e.day <= s.day)
        .sort((a, b) => b.day.localeCompare(a.day)).slice(0, 8).map((e) => ({ day: e.day, title: e.title })),
      alsoToldAs: (s.alsoIn ?? []).flatMap((a) => events.find((e) => e.tracker === a.tracker && e.id === a.eventId)?.title ?? []),
    },
  };
}

function plan(date: string, force: boolean): number {
  mkdirSync(WORK, { recursive: true });
  for (const f of ['raw.json', 'draft.json', 'context.json', 'prompt.txt', 'selection.md']) rmSync(join(WORK, f), { force: true });
  const file = join(ROOT, EDITION_DIR, `${date}.json`);
  if (existsSync(file) && !force) {
    write('selection.md', `The edition of ${date} already exists.\n`);
    console.log(`${EDITION_DIR}/${date}.json already exists`);
    return 78;
  }
  const trackers = loadAllTrackers();
  const names = new Map(trackers.map((t) => [t.slug, { name: t.name, description: t.description }]));
  const events = loadEditionEvents(ROOT, trackers, date, CONTEXT_DAYS);
  const { picks, ranked, considered } = chooseStories(events, loadEditions(ROOT, { fresh: true }), date);
  const row = (c: (typeof ranked)[number]) => `| ${c.score} | ${c.lead.tracker} | ${c.lead.title.replace(/\|/g, '/')} | ${c.conflict ? 'conflict' : c.lead.kind} | ${c.why.join(', ')} |`;
  const table = (rows: typeof ranked) => ['| score | tracker | story | kind | why |', '|---:|---|---|---|---|', ...rows.map(row)].join('\n');
  write('selection.md', [
    `## Edition of ${date}`, '', `${picks.length} stories from ${considered} events (${ranked.length} qualified).`, '', table(picks), '',
    '<details><summary>The next ten</summary>', '', table(ranked.filter((c) => !picks.includes(c)).slice(0, 10)), '', '</details>', '',
  ].join('\n'));
  if (picks.length < EDITION_MIN) {
    console.log(`only ${picks.length} stories qualify on ${date} (minimum ${EDITION_MIN})`);
    return 78;
  }
  const now = new Date().toISOString();
  const registry = loadThreadFile(ROOT, { fresh: true });
  const storylines = registry ? storiesToName(registry.threads, storyEvents(), date, (slug) => names.get(slug)?.name ?? slug) : [];
  const stories = picks.map(toStory).map((s) => {
    const es = servedSpanish(s);
    return es ? { ...s, title: { ...s.title, es: es.title }, text: { ...s.text, es: es.text } } : s;
  });
  const upcoming = offeredDates(keptDates(ROOT, trackers), upcomingDates(events, date), date, UPCOMING_OFFERED);
  const draft: Edition = EditionSchema.parse({
    version: 1, date, generatedAt: now, stories, next: [], considered,
    provenance: { method: 'heuristic', generatedAt: now, pipeline: 'edition' },
  } satisfies Edition);
  write('draft.json', draft);
  write('context.json', {
    date,
    stories: stories.map((s) => contextOf(s, events, names)),
    upcoming: upcoming.map((u) => ({ ...u, subject: names.get(u.tracker)?.name ?? u.tracker, event: events.find((e) => e.tracker === u.tracker && e.id === u.eventId)?.title ?? '' })),
    storylines,
  });
  write('prompt.txt', editionPrompt(stories.length, upcoming.length, storylines.length));
  console.log(readFileSync(join(WORK, 'selection.md'), 'utf8'));
  return 0;
}

/** Names and updates the storylines the session was asked about; the lines the summary shows. */
function finishStorylines(offered: OfferedStory[], raw: unknown, date: string): string[] {
  const registry = loadThreadFile(ROOT, { fresh: true });
  if (!registry || offered.length === 0) return [];
  const r = applyStories(registry.threads, offered, raw, storyEvents(), date);
  if (r.done.length) writeThreads(ROOT, registry.dataAsOf, r.threads);
  return ['### Storylines', '', ...r.done.map((d) => `- ${d}`), ...r.refused.map((x) => `- ${x.where}: ${x.reason}`), ''];
}

function finish(date: string): number {
  const draft = EditionSchema.parse(readJson(join(WORK, 'draft.json')));
  if (draft.date !== date) throw new Error(`the draft is of ${draft.date}, not ${date}`);
  const context = readJson<{ stories: StoryContext[]; upcoming: Upcoming[]; storylines?: OfferedStory[] }>(join(ROOT, CONTEXT_PATH));
  const corpus = new Map((context?.stories ?? []).map((s) => [`${s.tracker}/${s.eventId}`, JSON.stringify(s)]));
  for (const u of context?.upcoming ?? []) corpus.set(`next ${u.tracker}/${u.eventId}`, JSON.stringify(u));
  const raw = readJson(join(ROOT, RAW_PATH));
  const { edition, accepted, refused } = judgeTexts(draft, raw, corpus, context?.upcoming ?? []);
  const now = new Date().toISOString();
  const out = EditionSchema.parse({
    ...edition,
    generatedAt: now,
    provenance: accepted ? { method: 'llm', model: 'claude', generatedAt: now, pipeline: 'edition' } : { method: 'heuristic', generatedAt: now, pipeline: 'edition' },
  });
  mkdirSync(join(ROOT, EDITION_DIR), { recursive: true });
  writeFileSync(join(ROOT, EDITION_DIR, `${date}.json`), `${JSON.stringify(out, null, 2)}\n`);
  const spanish = out.stories.filter((s) => s.title.es && s.text.es).length;
  const md = [
    `### Texts`, '', raw ? `${accepted} lines accepted, ${refused.length} refused.` : 'The session wrote no file: the edition goes out with the events\' own text.',
    `In Spanish: ${spanish} of ${out.stories.length}. In French: ${out.stories.filter((s) => s.title.fr).length}. In Portuguese: ${out.stories.filter((s) => s.title.pt).length}. Why it matters: ${out.stories.filter((s) => s.why).length}. Dates ahead: ${out.next.length}.`, '',
    ...refused.map((r) => `- ${r.where}: ${r.reason}`), '',
    ...finishStorylines(context?.storylines ?? [], raw, date),
  ].join('\n');
  write('judge.md', md);
  console.log(md);
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `spanish=${spanish}\nstories=${out.stories.length}\n`, { flag: 'a' });
  return 0;
}

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const date = opt('date') ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(daysBetween(date, date))) { console.error(`bad --date ${date}`); process.exit(2); }
if (args[0] === 'plan') process.exit(plan(date, args.includes('--force')));
else if (args[0] === 'finish') process.exit(finish(date));
else { console.error('usage: cli.ts plan|finish [--date YYYY-MM-DD] [--force]'); process.exit(2); }
