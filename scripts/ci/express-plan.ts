#!/usr/bin/env tsx
/**
 * express-plan.ts — the plan of an express run of hourly-scan.yml: one topic,
 * one story, no triage session. Five major outlets telling the same thing is
 * already the answer the triage would give (scripts/lib/big-stories.ts).
 *
 * It finds the story again from the light scan's state instead of taking it as
 * an input, and writes the files the triage would have written, so the steps
 * after it (parse-triage-plan, record-heavy-triage, the act job) are the same.
 * Nothing found any more (a heavy scan took it meanwhile): no plan, no session.
 *
 * A story no topic's words match (wide-stories.ts `talkOfTheDay`) does need the
 * triage, to say whose it is: then it writes the candidates only.
 *
 * Usage: npx tsx scripts/ci/express-plan.ts [--plan <file>] [--candidates <file>]
 * Writes found=true|false (there is a plan) and has_candidates=true|false (there
 * is something for the triage) to GITHUB_OUTPUT.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readTriageLog } from '../../src/lib/triage-log.js';
import { cleanHeadline } from '../../src/lib/coverage/text.js';
import { PATHS, heavyDecisionsPath } from '../hourly-types.js';
import type { Candidate } from '../hourly-types.js';
import type { BigStory } from '../lib/big-stories.js';
import type { TalkStory } from '../lib/wide-stories.js';
import { publisherOf } from '../lib/alert-format.js';
import { expressStory, expressTalk, openTopic } from './heavy-dispatch.js';

/** Pages the session is given to read; the rest of the headlines are recorded as the same story. */
export const EXPRESS_SOURCES = 6;

/** One headline per outlet, the outlet's own link before an aggregator's. */
export function sourcesOf(story: Pick<BigStory, 'items'>): Candidate[] {
  const own = (c: Candidate): number => (/news\.google\./.test(c.url) ? 1 : 0);
  const outlets = new Set<string>();
  return [...story.items]
    .sort((a, b) => own(a) - own(b))
    .filter((c) => { const k = publisherOf(c).key; return !outlets.has(k) && Boolean(outlets.add(k)); })
    .slice(0, EXPRESS_SOURCES);
}

/** What the triage reads: one headline per outlet, the first with what the others say. */
export function talkCandidates(story: TalkStory): Candidate[] {
  const [first, ...rest] = sourcesOf(story);
  const wide = { outlets: story.outlets, headlines: rest.map((c) => cleanHeadline(c.title).slice(0, 160)).slice(0, 4), urls: story.items.map((c) => c.url).slice(0, 40) };
  return [{ ...first, wide }, ...rest].map((c) => ({ ...c, matchedTracker: null, relevance: 1 }));
}

export function expressPlan(story: BigStory, now: Date): { plan: object; candidates: Candidate[] } {
  const sources = sourcesOf(story);
  const cited = new Set(sources.map((c) => c.url));
  // Feed text goes into a prompt between tags: none of its own.
  const summary = cleanHeadline(story.items[0].title).replace(/[<>]/g, ' ').slice(0, 280);
  const at = [...story.items].map((c) => c.timestamp).sort()[0];
  return {
    // `relevance`: a topic few people read does not wait for its daily session (quiet-topics.ts).
    candidates: story.items.map((c) => ({ ...c, relevance: 1 })),
    plan: {
      decisions: story.items.map((c) => ({
        url: c.url, decision: cited.has(c.url) ? 'update' : 'discard', tracker: story.tracker, confidence: 1,
        reason: cited.has(c.url) ? `express: ${story.outlets} major outlets tell it` : 'express: the same story from another outlet', publishedAt: c.timestamp,
      })),
      updates: [{ tracker: story.tracker, events: [{ summary, sources: sources.map((c) => c.url), timestamp: at }] }],
      newTrackers: [],
      scannedAt: now.toISOString(),
      candidateCount: story.items.length,
      discardedCount: story.items.length - sources.length,
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opt = (f: string, d: string) => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : d);
  const now = new Date();
  const log = readTriageLog(PATHS.triageLog).entries;
  const judged = readTriageLog(heavyDecisionsPath()).entries;
  const story = expressStory(log, judged, openTopic, now);
  const talk = story ? undefined : expressTalk(log, judged, now);
  if (story) {
    const { plan, candidates } = expressPlan(story, now);
    writeFileSync(opt('--plan', '/tmp/hourly-action-plan.json'), JSON.stringify(plan, null, 2));
    writeFileSync(opt('--candidates', '/tmp/hourly-candidates.json'), JSON.stringify(candidates));
    console.log(`[express] ${story.tracker}: ${story.outlets} major outlets, "${story.items[0].title.slice(0, 120)}"`);
  } else if (talk) {
    writeFileSync(opt('--candidates', '/tmp/hourly-candidates.json'), JSON.stringify(talkCandidates(talk)));
    console.log(`[express] no topic yet: ${talk.outlets} major outlets, "${talk.items[0].title.slice(0, 120)}"`);
  } else {
    console.log('::notice::express: the story is no longer waiting; nothing to write');
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `found=${Boolean(story)}\nhas_candidates=${Boolean(talk)}\n`);
}
