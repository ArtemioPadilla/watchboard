/**
 * What the progress edition of the brief may tell: something that went right.
 *
 * A topic's `tone: "progress"` says what the topic is about, not what each of
 * its events is. On 2026-12-25 the good-news video told "Experts raise alarm
 * after FDA permits trial injecting chlorine dioxide into tumors", and the
 * SpaceX topic also holds a dispute over Starlink in Ukraine and a purchase of
 * chips. Three filters, the first two here:
 *   - the event's type: things that were done, found or approved, never
 *     statements, politics or company finance;
 *   - its title: no setback, warning or dispute;
 *   - the script session, which reads the whole event, marks one that passed
 *     both and still is not good news (judge.ts `notGoodNews`).
 * Pure.
 */
import type { TrackerEvent } from './data.js';

/** Event types that report something achieved. A new type stays out until it is listed: an empty day beats bad news under "progress". */
const ACHIEVED = new Set([
  'accord', 'approval', 'breakthrough', 'cleanup', 'clinical', 'conservation', 'deployment', 'discovery', 'hardware', 'infrastructure', 'launch',
  'milestone', 'observation', 'partnership', 'record', 'recovery', 'regulatory', 'renewable', 'research', 'scientific', 'technical', 'technology', 'trial',
]);

/** The ones that reach people or nature directly go first. */
const STRONG = new Set(['approval', 'breakthrough', 'cleanup', 'clinical', 'conservation', 'deployment', 'discovery', 'record', 'recovery', 'renewable', 'trial']);

/**
 * Verb forms, as in the legacy brief's filter: a word right after "of", "no" or
 * "despite" is about the past or its absence ("after nine years of delays",
 * "no severe pain crises"). A death is bad news when something follows it
 * ("pauses trials after patient death"), not when there are fewer of them.
 */
const BAD = new RegExp(
  '(?<!\\b(?:of|no|zero|fewer|despite|without)\\s)\\b(' +
    [
      'fail(s|ed|ing|ure|ures)?', 'halt(s|ed)?', 'delay(s|ed)?', 'postpone(s|d)?', 'cancel(s|led|ed)?', 'suspend(s|ed)?', 'scrap(s|ped)?', 'abandon(s|ed)?', 'pause[sd]',
      'setbacks?', 'collapse(s|d)?', 'crash(es|ed)?', 'explode(s|d)?', 'recall(s|ed)?', 'dies|died', 'kill(s|ed)?', 'shut(s)? down', 'veto(es|ed)?', 'reject(s|ed)?', 'withdraw(s|n)?|withdrew',
      'alarm(s|ed)?', 'warn(s|ed|ing|ings)?', 'threat(s|ens)?', 'accus(es|ed)', 'sue[sd]?|lawsuits?', 'investigat(e|es|ed|ion)', 'probe(s|d)?', 'restrict(s|ed|ions)?', 'ban(s|ned)?',
      'declin(e|es|ed|ing)', 'worsen(s|ed|ing)?', 'lacks?', 'complete response letter', 'faces uncertainty', 'bleaching', 'merger', 'shares?', 'stock', 'revenue', 'earnings', 'nasdaq[- ]?\\d*', 'outages?', 'explosion', 'misses|missed', 'slips?|slipped', '(?:child|patient) deaths?',
    ].join('|') +
    ')\\b|\\b(after|following)\\b[^.]*\\b(deaths?|accident|explosion)\\b',
  'i',
);

/** The word that makes a title bad news, or null. */
export function badNewsWord(title: string): string | null {
  return title.match(BAD)?.[0] ?? null;
}

/** Why an event is not something that went right, or null. */
export function notProgress(e: Pick<TrackerEvent, 'title' | 'type'>): string | null {
  if (!e.type || !ACHIEVED.has(e.type)) return `type ${e.type ?? 'missing'} is not an achievement`;
  const w = badNewsWord(e.title);
  return w ? `title reports trouble ("${w}")` : null;
}

export const isStrongProgress = (e: Pick<TrackerEvent, 'type'>): boolean => !!e.type && STRONG.has(e.type);
