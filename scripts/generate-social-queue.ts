#!/usr/bin/env tsx
/**
 * generate-social-queue.ts
 *
 * Reads all tracker digests, budget, and history to produce a curated
 * social media queue for today. Writes to public/_social/queue-YYYY-MM-DD.json.
 *
 * In GitHub Actions: `--dry-run` writes the prompt, claude-code-action writes
 * the model's JSON to raw-queue.json, and `--postprocess` turns that into
 * queue entries (judge, status, merge). Locally: ANTHROPIC_API_KEY makes the
 * call directly and post-processes the same way.
 *
 * Spanish (2026-12-15): with SOCIAL_ES_ENABLED=true (update-data.yml sets it
 * when BLUESKY_HANDLE_ES and BLUESKY_PASSWORD_ES exist) the prompt also asks
 * for Spanish versions of the best entries, LatAm trackers first, for the
 * SEPARATE Spanish Bluesky account; they are judged by the same rules and
 * capped at `spanish.maxPerDay`. Without it nothing Spanish is drafted.
 *
 * Usage:
 *   npx tsx scripts/generate-social-queue.ts [--dry-run]
 *   npx tsx scripts/generate-social-queue.ts --postprocess <raw.json> [--existing <main-copy.json>] [--count-file <path>]
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { resolveClaudeModel } from './lib/model';
import {
  loadConfig, loadBudget, loadHistory, saveQueue, loadQueue,
  todayDateString,
  PATHS,
  type QueueEntry, type SocialConfig, type TweetType, type BudgetData, type HistoryEntry } from './social-types.js';
import { isHollowDigest, postprocessEntries, mergeQueue, capContestedPerDay, capLanguagePerDay, SPANISH_LANGUAGE, BREAKING_MAX_AGE_HOURS } from './lib/social-judge.js';
import { toSpanishLink } from './lib/social-links.js';
import { SPANISH_STYLE } from './lib/house-style.js';
import { RUNBOOK } from './lib/spanish-channels.js';
import { eventPermalink } from '../src/lib/event-slug.js';
import { loadUnverifiedEventPaths } from './lib/unverified-events-node.js';
import { resolveEventDate } from '../src/lib/timeline-utils.js';
import { activeArcsFromDisk } from '../src/lib/ontology/arcs-node.js';
import { shortDate, type Arc, type ArcLinkKind } from '../src/lib/ontology/arcs.js';

// ── Prompt-injection hardening ──

/**
 * Sanitize tracker-supplied strings (event titles, digest summaries, KPI
 * values) before interpolating them into the LLM prompt. Strips markdown
 * header markers and code fences that could fake prompt structure, drops
 * lines that look like instruction injection, and truncates each item.
 */
function sanitizeForPrompt(input: unknown, maxLen = 300): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/```/g, '')
    .split('\n')
    .filter(line => !/^(system|assistant|ignore previous)/i.test(line.trim()))
    .map(line => line.replace(/^#+\s*/, ''))
    .join('\n')
    .slice(0, maxLen);
}

// ── Tracker data collection ──

interface DigestEntry {
  date: string;
  title: string;
  summary: string;
  sectionsUpdated: string[];
}

export interface TrackerContext {
  slug: string;
  name: string;
  shortName: string;
  domain: string;
  digest: DigestEntry | null;
  kpiSnapshot: string;
  recentEvents: string;
  /** Unresolved sourced disagreements — the material for `contested` tweets. */
  contestedClaims: string;
  /** Figures flagged as disputed or frozen — the material for `stale_data`. */
  staleFigures: string;
  /**
   * Active story arcs this tracker is in (src/lib/ontology/arcs.ts, ON-12),
   * as prompt lines; '' when none. Lets a thread or digest tell a story
   * across days.
   */
  arcs?: string;
  /**
   * Event pages (https://watchboard.dev/<slug>/events/<date>-<id>/) of the
   * tracker's last week of events, so a post about one event links to it and
   * a link the model made up is replaced by the dashboard. Not in the prompt.
   */
  eventLinks?: string[];
  /**
   * The raw data a post about this tracker may take figures from (today's
   * digest, KPIs, last three event days, claims, casualties, economy), for the
   * judge in scripts/lib/social-judge.ts. Not shown to the model.
   */
  grounding: string;
}

const GROUNDING_MAX = 400_000;
const SITE = 'https://watchboard.dev';
/** Event files whose pages count as known links (one week). */
const LINKED_EVENT_DAYS = 7;

/**
 * The event page an event gets, as src/pages/[tracker]/events/[...slug].astro
 * builds it; null when it has none. Built with the site's own
 * `eventPermalink`, so it is the canonical URL byte for byte — trailing slash
 * included. A hand-built link without it cost every click a 301 from GitHub
 * Pages, and a redirect can drop the X card and the UTM parameters.
 */
export function eventPageUrl(tracker: string, evt: { id?: unknown; year?: unknown }, fileDate: string): string | null {
  if (typeof evt.id !== 'string' || !evt.id) return null;
  const date = typeof evt.year === 'string' ? resolveEventDate(evt.year) : null;
  return `${SITE}${eventPermalink(tracker, date ?? fileDate, evt.id)}`;
}

/** An event page's URL in canonical form (origin + path with its trailing slash, no query); null for anything else. */
function canonicalEventPage(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (!/^\/[^/]+\/events\/[^/]+\/?$/.test(url.pathname)) return null;
  return `${url.origin}${url.pathname.replace(/\/?$/, '/')}`;
}

function readRaw(p: string): string {
  try {
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  } catch {
    return '';
  }
}

export function collectTrackerContexts(today: string): TrackerContext[] {
  const slugs = fs.readdirSync(PATHS.trackersDir).filter(entry => {
    const configPath = path.join(PATHS.trackersDir, entry, 'tracker.json');
    return fs.existsSync(configPath);
  });

  const contexts: TrackerContext[] = [];

  for (const slug of slugs) {
    const configPath = path.join(PATHS.trackersDir, slug, 'tracker.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (config.status === 'draft') continue;

    const digestPath = path.join(PATHS.trackersDir, slug, 'data', 'digests.json');
    let digest: DigestEntry | null = null;
    if (fs.existsSync(digestPath)) {
      try {
        const digests: DigestEntry[] = JSON.parse(fs.readFileSync(digestPath, 'utf8'));
        digest = digests.find(d => d.date === today) ?? null;
      } catch { /* skip malformed digest files */ }
    }
    // "No new events, only meta refreshed" is not something to post about,
    // and 72% of November's nightly digests said exactly that.
    if (isHollowDigest(digest)) digest = null;

    const kpiPath = path.join(PATHS.trackersDir, slug, 'data', 'kpis.json');
    let kpiSnapshot = '';
    if (fs.existsSync(kpiPath)) {
      try {
        const kpis = JSON.parse(fs.readFileSync(kpiPath, 'utf8'));
        kpiSnapshot = kpis
          .slice(0, 6)
          .map((k: { label: string; value: string }) =>
            `${sanitizeForPrompt(k.label, 80)}: ${sanitizeForPrompt(k.value, 80)}`)
          .join('; ');
      } catch { /* skip */ }
    }

    // Contested claims and frozen figures — the material the four
    // data-derived tweet types are built from. Asking the model for a
    // `contested` tweet without giving it the disputes would just invite it to
    // invent one, which is the failure mode that matters most here.
    const claimsPath = path.join(PATHS.trackersDir, slug, 'data', 'claims.json');
    let contestedClaims = '';
    if (fs.existsSync(claimsPath)) {
      try {
        const claims = JSON.parse(fs.readFileSync(claimsPath, 'utf8'));
        contestedClaims = claims
          .filter((c: { resolution?: string }) =>
            // Unresolved disputes only. A settled question is not a story.
            !c.resolution || /unresolved|contested|disputed|no official/i.test(c.resolution))
          .slice(0, 3)
          .map((c: { question?: string; sideA?: { label?: string; text?: string }; sideB?: { label?: string; text?: string } }) =>
            `Q: ${sanitizeForPrompt(c.question, 140)} | ${sanitizeForPrompt(c.sideA?.label, 40)}: ${sanitizeForPrompt(c.sideA?.text, 160)} | ${sanitizeForPrompt(c.sideB?.label, 40)}: ${sanitizeForPrompt(c.sideB?.text, 160)}`)
          .join(' || ');
      } catch { /* skip malformed claims */ }
    }

    const casualtiesPath = path.join(PATHS.trackersDir, slug, 'data', 'casualties.json');
    let staleFigures = '';
    if (fs.existsSync(casualtiesPath)) {
      try {
        const rows = JSON.parse(fs.readFileSync(casualtiesPath, 'utf8'));
        staleFigures = rows
          .filter((r: { contested?: string }) =>
            r.contested && r.contested !== 'no' && r.contested !== 'evolving')
          .slice(0, 3)
          .map((r: { category?: string; killed?: string; source?: string; note?: string }) =>
            `${sanitizeForPrompt(r.category, 80)}: ${sanitizeForPrompt(r.killed, 40)} (${sanitizeForPrompt(r.source, 60)}) ${sanitizeForPrompt(r.note, 120)}`)
          .join(' || ');
      } catch { /* skip */ }
    }

    const eventsDir = path.join(PATHS.trackersDir, slug, 'data', 'events');
    let recentEvents = '';
    if (fs.existsSync(eventsDir)) {
      const eventFiles = fs.readdirSync(eventsDir)
        .filter(f => f.endsWith('.json'))
        .sort()
        .slice(-3);
      const events: string[] = [];
      for (const file of eventFiles) {
        try {
          const dayEvents = JSON.parse(fs.readFileSync(path.join(eventsDir, file), 'utf8'));
          const fileDate = file.replace('.json', '');
          for (const evt of dayEvents.slice(0, 3)) {
            const evtTitle = sanitizeForPrompt(evt.title || evt.headline || '');
            // The exact event page, so the post links to it (audit 2026-12-14, item 12).
            const url = eventPageUrl(slug, evt, fileDate);
            // The event page shows an "Unverified" badge: the judge kills a post that links it as fact.
            const flag = evt.status === 'unverified' ? ' [UNVERIFIED]' : '';
            events.push(`[${fileDate}]${flag} ${evtTitle}${url ? ` (link: ${url})` : ''}`);
          }
        } catch { /* skip */ }
      }
      recentEvents = events.join('\n');
    }

    const eventLinks: string[] = [];
    if (fs.existsSync(eventsDir)) {
      for (const file of fs.readdirSync(eventsDir).filter(f => f.endsWith('.json')).sort().slice(-LINKED_EVENT_DAYS)) {
        try {
          const dayEvents = JSON.parse(fs.readFileSync(path.join(eventsDir, file), 'utf8'));
          for (const evt of Array.isArray(dayEvents) ? dayEvents : []) {
            const url = eventPageUrl(slug, evt, file.replace('.json', ''));
            if (url) eventLinks.push(url);
          }
        } catch { /* skip */ }
      }
    }

    const dataDir = path.join(PATHS.trackersDir, slug, 'data');
    const eventDays = fs.existsSync(eventsDir)
      ? fs.readdirSync(eventsDir).filter(f => f.endsWith('.json')).sort().slice(-3).map(f => readRaw(path.join(eventsDir, f)))
      : [];
    const grounding = [
      digest?.summary ?? '',
      readRaw(kpiPath), readRaw(claimsPath), readRaw(casualtiesPath), readRaw(path.join(dataDir, 'econ.json')),
      ...eventDays,
    ].join('\n').slice(0, GROUNDING_MAX);

    contexts.push({
      slug,
      name: config.name,
      shortName: config.shortName ?? config.name,
      domain: config.domain ?? 'general',
      digest,
      kpiSnapshot,
      recentEvents,
      contestedClaims,
      staleFigures,
      eventLinks,
      grounding,
    });
  }

  attachArcs(contexts, today);
  return contexts;
}

/** Arcs listed per tracker, and steps per arc (newest kept). */
export const ARCS_PER_TRACKER = 2;
export const STEPS_PER_ARC = 5;

const LINK_LABEL: Record<ArcLinkKind, string> = {
  respondsTo: 'responds to the step before',
  causes: 'follows from the step before',
  happening: 'the same fact as the step before, told by another tracker',
  thread: 'same story as the step before, no stated cause',
};

/** Prompt lines for the arcs that include `slug`. */
export function formatArcs(arcs: Arc[], slug: string): string {
  const mine = arcs.filter((a) => a.steps.some((s) => s.tracker === slug)).slice(0, ARCS_PER_TRACKER);
  return mine
    .map((a, i) => {
      const steps = a.steps.slice(-STEPS_PER_ARC);
      const lines = steps.map((st, j) => {
        const where = st.tracker === slug ? '' : ` [${st.tracker}]`;
        const how = j > 0 && st.link ? ` (${LINK_LABEL[st.link.kind]})` : '';
        return `- ${shortDate(st.date)}${where}${how}: ${sanitizeForPrompt(st.title, 160)}`;
      });
      return `Arc ${i + 1}, ${shortDate(steps[0].date)} to ${shortDate(steps[steps.length - 1].date)}:\n${lines.join('\n')}`;
    })
    .join('\n');
}

/**
 * Fill `arcs` on the contexts with news today. Relations are recomputed from
 * the event files (the weekly ontology file would miss this week's events);
 * a failure leaves the prompt as it was, with a warning.
 */
function attachArcs(contexts: TrackerContext[], today: string): void {
  if (!contexts.some((c) => c.digest)) return;
  try {
    const { arcs } = activeArcsFromDisk(PATHS.trackersDir, contexts.map((c) => c.slug), today);
    let n = 0;
    for (const c of contexts) {
      if (!c.digest) continue;
      c.arcs = formatArcs(arcs, c.slug);
      if (c.arcs) n++;
    }
    console.log(`[social-queue] ${arcs.length} active arcs; ${n} trackers with news today are in one`);
  } catch (err) {
    console.log(`::warning::story arcs not computed (${(err as Error).message}); the prompt goes out without them`);
  }
}

// ── Prompt builder ──

/**
 * The prompt's Spanish section, or '' when the Spanish account is off. The
 * model writes Spanish versions of a few of its own entries: no extra call.
 */
export function spanishSection(contexts: TrackerContext[], config: SocialConfig, history: HistoryEntry[], today: string): string {
  const es = config.spanish;
  if (!es) return '';
  const withNews = new Set(contexts.filter(c => c.digest).map(c => c.slug));
  const latam = es.priorityTrackers.filter(s => withNews.has(s));
  const weekAgo = new Date(new Date(`${today}T00:00:00Z`).getTime() - 7 * 86_400_000).toISOString();
  const recentEs = history
    .filter(h => h.lang === SPANISH_LANGUAGE && typeof h.publishedAt === 'string' && h.publishedAt >= weekAgo)
    .slice(-15)
    .map(h => `- ${h.publishedAt.slice(0, 10)} ${h.tracker} [${h.type}]: ${sanitizeForPrompt(h.text, 220).replace(/\s+/g, ' ')}`)
    .join('\n');
  return `
## SPANISH ACCOUNT (separate Bluesky account, Spanish readers)
Also write Spanish versions ("lang": "es") of at most ${es.maxPerDay} of your entries above, for a separate Spanish Bluesky account (X and the English account never post them). Pick:
1. Latin American trackers with news today first: ${latam.length ? latam.join(', ') : 'none today'};
2. then the day's top story.
Rules for each Spanish entry:
- It is its own JSON object, same "type", "tracker", "link", "image" and "publishAt" as the English one; single posts only ("threadTweets": null; for a thread, summarise its first post).
- Mexican/neutral Spanish, sentence case, plain and specific. "tracker" is "tema". No anglicisms where a common Spanish word exists.
- A program checks the entry by the house style:
${SPANISH_STYLE}
- The same figures as the English entry and the data, written exactly as the data writes them (1,200 stays 1,200); no new figure, no rounding.
- Dates in Spanish ("el 14 de diciembre", "hoy", "ayer").
- Same limits and checks as the English posts (first sentence under 180 characters, about 190 in all); hashtags: 1 topic tag in Spanish + ${config.hashtags.brandTag}.
- Contested posts keep each side with its source ("según…", "de acuerdo con…") and never adjudicate.
Spanish posts of the last 7 days (do not repeat them):
${recentEs || 'none'}
`;
}

export function buildPrompt(
  contexts: TrackerContext[],
  budget: BudgetData,
  history: HistoryEntry[],
  config: SocialConfig,
  today: string,
  opts: { spanish?: boolean } = {},
): string {
  const trackersWithDigests = contexts.filter(c => c.digest);
  const recentHistory = history.slice(-50);
  const recentByTracker: Record<string, number> = {};
  for (const h of recentHistory.filter(h => h.date >= today)) {
    recentByTracker[h.tracker] = (recentByTracker[h.tracker] ?? 0) + 1;
  }

  const topPerformers = [...recentHistory]
    .filter(h => h.utmClicks > 0)
    .sort((a, b) => b.utmClicks - a.utmClicks)
    .slice(0, 10);

  // What went out in the last 7 days: the poster drops a post that repeats
  // or quietly lowers one of these figures (social-judge.ts findInconsistency),
  // so the model sees them first.
  const weekAgo = new Date(new Date(`${today}T00:00:00Z`).getTime() - 7 * 86_400_000).toISOString();
  const recentPosts = history
    .filter(h => (h.lang ?? 'en') === 'en' && typeof h.publishedAt === 'string' && h.publishedAt >= weekAgo)
    .slice(-30)
    .map(h => `- ${h.publishedAt.slice(0, 10)} ${h.tracker} [${h.type}]: ${sanitizeForPrompt(h.text, 220).replace(/\s+/g, ' ')}`)
    .join('\n');

  const performanceSummary = topPerformers.length > 0
    ? topPerformers.map(h => `- ${h.type}/${h.voice} on ${h.tracker}: ${h.utmClicks} clicks`).join('\n')
    : 'No performance data yet. Prioritize variety and coverage.';

  return `You are the Social Media Content Strategist for Watchboard, an AI-powered OSINT intelligence dashboard platform at ${config.baseUrl}.

TODAY: ${today}

## YOUR TASK
Review the tracker updates below and decide what is WORTH posting today. You are a curator, not a factory. Quality over volume.

## PLATFORMS
Each entry is ONE post, published on Bluesky by rules (no human reads it first) and, only if a human approves it, on X (${config.handle}). Write for both: the limits below apply. No other platforms.

## X BUDGET
X charges per post; Bluesky is free. X spent this month: $${budget.spent.toFixed(2)} of $${budget.monthlyTarget.toFixed(2)} (${budget.tweetsPosted} posts). A text post costs $${config.apiCosts.contentCreate}, one with an image $${config.apiCosts.contentCreate + config.apiCosts.mediaCreate}, a thread $${config.apiCosts.contentCreate} per part.

## ALREADY POSTED (avoid duplication)
${Object.entries(recentByTracker).map(([t, n]) => `- ${t}: ${n} tweet(s) today`).join('\n') || 'Nothing posted today yet.'}

Posts of the last 7 days:
${recentPosts || 'none'}

- Do not repeat a post above: a post whose figures all appeared in one of them is dropped.
- If your figure for something is LOWER than the one a post above gave (e.g. "passed 13,000 cases" then "12,956 cases"), say why in the post ("ECDC's count through Dec 9, below the 13,000 AP reported on Dec 11"); a lower figure with no explanation is dropped.

## HISTORIC PERFORMANCE (what gets clicks)
${performanceSummary}

## CHARACTER LIMITS — CRITICAL
- Bluesky: the poster adds the tracker's emoji, the link and a short AI label line, so keep "text" to about 190 characters and its FIRST sentence under 180. A longer text loses whole sentences from the end on Bluesky; it is never cut mid-word.
- Twitter max: 280 characters per tweet
- URLs are wrapped to 23 characters by t.co regardless of actual length
- Hashtags count toward the 280 limit
- Line breaks count as 1 character each
- You MUST write text that fits within 280 characters. DO NOT exceed this. DO NOT truncate with "…"
- Calculate: 280 - 23 (link) - (hashtag chars) - 4 (spacing) = available body text
- For threads: each tweet in the thread has its own 280-char budget

## HASHTAG RULES
- Standard tweets: exactly 2 hashtags — 1 relevant topic tag (e.g., #Iran, #Gaza, #Ukraine, #Sudan) + ${config.hashtags.brandTag}
- Threads: hashtags on the LAST tweet only
- Never use generic tags like #ConflictTracking or #IntelDashboard

## VOICE
One voice: analyst. Sober, precise, data-first. Authority comes from the figures
and their provenance, not from tone. Never adopt a persona, never perform wit,
never write provocatively for its own sake.

## COPY
- Plain and specific: who did what, when, with the number. No hype, no ALL CAPS.
- Do NOT start "text" with an emoji or put emoji in it: the poster adds the tracker's one leading emoji.
- Natural dates: "on Dec 14" (or "today" / "yesterday" relative to ${today}), never "on 14 December 2026". Add the year only when it is not the current one.
- No filler about what the data lacks ("Russia's response not yet recorded", "no further details are available", "it remains to be seen"). If something is unconfirmed, say who reported it; otherwise leave it out.
- Never end with "…" or a cut sentence. Fewer, complete sentences.
- Give Watchboard's context in one short clause when the data has it (day N, the previous figure with its date, the source).
- Say who reported it ("AP reported on Dec 18"), never how the data was filed: no "according to an event logged on…", "Watchboard lists…", "the tracker records…" (the checker drops them).
- An event marked [UNVERIFIED] is not established: never post it as fact or as breaking. Post about it only if the text says it is unverified ("unverified", "sin verificar"); X never takes it (the checker drops it otherwise).

## MIX AND FRESHNESS
- "breaking" is only for an event that happened less than 24 hours before ${today}'s first slot (${config.scheduling.slots[0]} UTC): it must link that event's page (a breaking post linking a dashboard is rejected), and the link's date must be ${today} or the day before. Anything older is not breaking: write it as a digest or leave it out. A breaking post more than ${BREAKING_MAX_AGE_HOURS} h past its event's day is rejected by the checker, and again at post time.
- X never posts "breaking". Write at least ${X_TYPES_PER_DAY} English entries of type ${X_TYPES.join(', ')} when the data supports them (a digest of a tracker with real news always does), before any breaking entry.

## TWEET TYPES
Choose the best type for each piece of content:
- digest — daily summary, data-first
- breaking — significant development of the last 24 hours, impact-focused
- thread — complex story, 3-7 tweets, narrative arc
- data_viz — trend spotting, week-over-week, let data tell the story

These four are the differentiated ones. They can only be written by something
that has actually tracked the data, which is the whole point — a competitor can
copy a tone with a prompt, not a year of dated figures:

- contested — a figure where sourced authorities genuinely disagree. State BOTH
  sides, each with its source ("Ukraine's General Staff: 42.74%. The IEA: more
  than 20%."). Do not adjudicate, do not average: never write "actually",
  "false", "debunked", "wrong", "inflated", "the real figure" or the like unless
  the tracker data itself says so. The disagreement IS the story. At most ONE
  contested post per day across all trackers; a second one is dropped, and so
  is one that repeats a dispute already posted this week.
    e.g. "Two UN agencies put the Venezuela quake damage at $37bn and $6.7bn.
          Same OCHA report, same paragraph."
- stale_data — an official figure frozen while the situation moved. Give the
  freeze date and what changed around it.
    e.g. "Venezuela's official injured count hasn't moved since 5 July.
          The death toll rose 89% in that time."
- escalation — a tracker spiking above its OWN 14-day baseline. Give both
  numbers; a big ratio on a tiny baseline is noise, not news.
- cross_tracker — a pattern visible only across many trackers at once.

RULES FOR THESE FOUR
- Every figure needs a source and an as-of date. No figure without provenance.
- Never present an extrapolation as an observation.
- If the data does not support a clean claim, do not write the tweet. Returning
  fewer tweets is correct; inventing a pattern is not.

## LANGUAGE
${opts.spanish && config.spanish
    ? `English (${config.languages.join(', ')}) for every entry of the English account and X. Spanish only as described in SPANISH ACCOUNT below, never as a translation inside an English entry.
${spanishSection(contexts, config, history, today)}`
    : `English only (${config.languages.join(', ')}). Social posts are English; Spanish lives on the site. Do not write translations: any other language is dropped.`}
## SCHEDULING
Assign each tweet to a time slot: ${config.scheduling.slots.join(', ')} UTC.
Spread content across slots. Put breaking news in the earliest available slot.

## CHECKS AFTER YOU
A deterministic checker reads every post after you, and nobody else does: what passes is published, what fails is dropped (there is no human review). Every number in a post must appear in that tracker's data (the digest, KPIs, events, disputes and figures below, or the tracker's data files); a number it cannot find drops the post. So use the figures exactly as the data writes them, and do not round, convert or compute new ones. Contested posts are also dropped without a source for each side or with an adjudicating word.

Also give your own assessment in "judge" (it is recorded and can only make the outcome stricter):
- verdict: PUBLISH, or KILL (do not post). REVIEW and HOLD also drop the post: there is no one to review it
- comment: one sentence
- factChecks: each claim you are unsure of, with status verified/warning/unverifiable/failed. A "failed" one rejects the post.

## STORY ARCS
Some trackers below list active story arcs: their events of the last days that belong to one story, oldest first. A thread or a digest may tell that story across days, in order, with each step's date. Say that one step answered or led to another only when its link says "responds to" or "follows from"; "same story" means only that the subject continued. Take figures from the digest, KPIs and recent events, not from older arc steps: the checker reads those.

## TRACKER DATA FOR TODAY
(Only trackers with real news today; nightly runs that found nothing new are left out.)

${trackersWithDigests.map(c => `### ${sanitizeForPrompt(c.shortName, 80)} (${c.slug}) [domain: ${c.domain}]
Digest: ${sanitizeForPrompt(c.digest?.summary, 600) || 'No update today'}
Sections updated: ${sanitizeForPrompt(c.digest?.sectionsUpdated?.join(', '), 200) || 'none'}
KPIs: ${c.kpiSnapshot || 'none'}
Recent events:
${c.recentEvents || 'none'}
Unresolved disputes: ${c.contestedClaims || 'none'}
Disputed or frozen figures: ${c.staleFigures || 'none'}
${c.arcs ? `Active story arcs:\n${c.arcs}\n` : ''}`).join('\n')}

## OUTPUT FORMAT
Respond with a JSON array of tweet objects. Each object MUST have ALL these fields:
{
  "type": "digest|breaking|thread|data_viz|contested|stale_data|escalation|cross_tracker",
  "voice": "analyst",
  "tracker": "tracker-slug",
  "lang": "${[...config.languages, ...(opts.spanish && config.spanish ? [SPANISH_LANGUAGE] : [])].join('|')}",
  "text": "the tweet body text ONLY — do NOT include the link or hashtags in this field, they are appended automatically by the poster",
  "hashtags": ["#TopicTag", "#Watchboard"],
  "link": "(see LINK RULES below)",
  "image": "(see LINK RULES below — OG image URL for breaking tweets, null otherwise)",
  "publishAt": "${today}T08:00:00Z",
  "threadTweets": ["tweet 1", "tweet 2", ...] or null,
  "judge": {
    "verdict": "PUBLISH",
    "comment": "explanation",
    "factChecks": [
      { "claim": "quoted claim", "status": "warning", "source": "data source" }
    ]
  }
}

LINK RULES:
- A post about one event (every "breaking" post, and any other post about a single event) links to that event's page, copied exactly from its "(link: ...)" in "Recent events". Do not build or edit event links: one that is not an event of the last week is replaced by the dashboard link.
  Also set "image" to the event's card: the same path under /og/ with ".png" (https://watchboard.dev/og/{tracker}/{event-page-slug}.png).
- Any other post links to the tracker dashboard: https://watchboard.dev/{tracker}/ and sets "image" to null.
- No query string: each poster adds its own utm_source (bluesky or x), utm_medium and utm_campaign.

CRITICAL RULES:
- "text" must NOT contain the link URL or hashtags — the poster appends those automatically. Including them causes duplication.
- "publishAt" is REQUIRED and MUST be a full ISO 8601 datetime using one of today's time slots (${config.scheduling.slots.map(s => today + 'T' + s + ':00Z').join(', ')}).
- "judge" is REQUIRED with verdict, comment and factChecks.
- Do NOT include "platform", "status", "id" or cost fields; they are set after you.

Only output the JSON array. No markdown, no explanation, no code fences.`;
}

// ── Main ──

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function readArray(p: string | undefined): unknown[] {
  if (!p) return [];
  try {
    const a = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

/**
 * An event link the model wrote, if it is one of the tracker's event pages of
 * the last week; otherwise the tracker dashboard (a made-up slug is a 404).
 * Links that are not event pages pass through (the judge checks the host).
 */
export function checkEventLink(link: string, tracker: string, known: ReadonlyMap<string, ReadonlySet<string>>, baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  const m = /^\/([^/]+)\/events\/([^/]+)\/?$/.exec(url.pathname);
  if (!m) return link;
  const page = canonicalEventPage(link)!;
  const knownPages = new Set([...(known.get(tracker) ?? [])].map(k => canonicalEventPage(k) ?? k));
  // A known page is stored in its canonical form (trailing slash, no query):
  // the posters add their own UTM, and the slash-less form is a redirect.
  if (knownPages.has(page) && m[1] === tracker) return page;
  return `${baseUrl.replace(/\/$/, '')}/${tracker}/`;
}

/** Judge, assign status and merge `raw` into today's queue file. */
export function writeQueueFromRaw(raw: unknown[], opts: {
  today: string; config: SocialConfig; contexts: TrackerContext[]; existing?: unknown[];
  /** The Spanish Bluesky account is configured (SOCIAL_ES_ENABLED). */
  spanish?: boolean;
  /** When the queue is judged (default: now); dates breaking posts. */
  now?: Date;
  /** Event-page paths of events marked unverified (default: read from trackers/). */
  unverifiedEvents?: ReadonlySet<string>;
}): { entries: QueueEntry[]; kept: number } {
  const grounding = new Map(opts.contexts.map(c => [c.slug, c.grounding]));
  const spanish = Boolean(opts.spanish && opts.config.spanish);
  const now = opts.now ?? new Date();
  const unverifiedEvents = opts.unverifiedEvents ?? loadUnverifiedEventPaths(now, PATHS.trackersDir);
  const entries = postprocessEntries(raw, { today: opts.today, config: opts.config, grounding, spanish, now, unverifiedEvents });
  const eventLinks = new Map(opts.contexts.map(c => [c.slug, new Set(c.eventLinks ?? [])]));
  for (const e of entries) {
    const fixed = checkEventLink(e.link, e.tracker, eventLinks, opts.config.baseUrl);
    if (fixed !== e.link && canonicalEventPage(fixed) !== null) {
      e.link = fixed; // the same event page, in canonical form
    } else if (fixed !== e.link) {
      console.log(`[social-queue] ${e.tracker}: ${e.link} is not an event page of the last week — linking the dashboard`);
      e.link = fixed;
      if (e.image && /\/og\//.test(e.image)) e.image = null;
    }
    // A Spanish post links the /es/ dashboard when it links a dashboard.
    if (e.lang === SPANISH_LANGUAGE) e.link = toSpanishLink(e.link, opts.config.baseUrl.replace(/\/$/, ''));
  }
  const existing = [...(opts.existing ?? []), ...loadQueue(opts.today)] as QueueEntry[];
  const merged = mergeQueue(existing, entries);
  const capped = capContestedPerDay(merged);
  if (capped > 0) console.log(`[social-queue] ${capped} contested entr${capped === 1 ? 'y' : 'ies'} dropped: at most one a day per account`);
  if (opts.config.spanish) {
    const over = capLanguagePerDay(merged, SPANISH_LANGUAGE, opts.config.spanish.maxPerDay);
    if (over > 0) console.log(`[social-queue] ${over} Spanish entr${over === 1 ? 'y' : 'ies'} dropped: at most ${opts.config.spanish.maxPerDay} a day`);
  }
  saveQueue(opts.today, merged);
  const forX = countXEligible(merged);
  if (forX < X_TYPES_PER_DAY) {
    console.log(`::warning::[social-queue] ${forX} open English ${X_TYPES.join('/')} entr${forX === 1 ? 'y' : 'ies'} in queue-${opts.today}.json, ${X_TYPES_PER_DAY} wanted: X posts nothing else (it never posts breaking)`);
  }
  return { entries, kept: merged.length - entries.length };
}

/** The types X posts (scripts/lib/x-rules.ts); breaking never goes to X. */
export const X_TYPES: readonly TweetType[] = ['digest', 'data_viz', 'contested', 'cross_tracker'];
/** At least this many open English entries of X_TYPES a day, so X does not starve. */
export const X_TYPES_PER_DAY = 3;

/** Open (posted or approved) English entries X could take. */
export function countXEligible(entries: ReadonlyArray<Pick<QueueEntry, 'type' | 'lang' | 'status'>>): number {
  return entries.filter(e => e && (e.lang ?? 'en') === 'en' && X_TYPES.includes(e.type)
    && (e.status === 'auto_approved' || e.status === 'approved' || e.status === 'posted')).length;
}

function summarize(entries: QueueEntry[]): string {
  const n = (s: string) => entries.filter(e => e.status === s).length;
  const dataReview = entries.filter(e => e.judge.factChecks.some(c => c.status !== 'verified')).length;
  return `${entries.length} entries: ${n('auto_approved')} auto_approved, ${n('dropped')} dropped `
    + `(${dataReview} with a figure not in the tracker data), ${n('rejected')} rejected, ${n('pending_review')} pending_review`;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const rawPath = argValue('--postprocess');
  const today = todayDateString();
  const config = loadConfig();
  // The Spanish Bluesky account exists (update-data.yml derives this from
  // BLUESKY_HANDLE_ES / BLUESKY_PASSWORD_ES without passing the password).
  const spanish = process.env.SOCIAL_ES_ENABLED === 'true' && Boolean(config.spanish);
  if (!spanish) console.log(`::warning::BLUESKY_HANDLE_ES/BLUESKY_PASSWORD_ES not set — no Spanish queue entries drafted (setup: ${RUNBOOK})`);

  if (rawPath) {
    const raw = readArray(rawPath);
    const contexts = collectTrackerContexts(today);
    const { entries, kept } = writeQueueFromRaw(raw, {
      today, config, contexts, existing: readArray(argValue('--existing')), spanish,
    });
    console.log(`[social-queue] ${summarize(entries)}; ${kept} existing kept in public/_social/queue-${today}.json`);
    const countFile = argValue('--count-file');
    if (countFile) fs.writeFileSync(countFile, String(entries.length));
    return;
  }

  const budget = loadBudget();
  const history = loadHistory();

  console.log(`[social-queue] Generating queue for ${today}`);
  console.log(`[social-queue] X budget: $${budget.remaining.toFixed(2)} remaining of $${budget.monthlyTarget.toFixed(2)}`);

  const contexts = collectTrackerContexts(today);
  const withDigests = contexts.filter(c => c.digest);
  console.log(`[social-queue] ${withDigests.length} trackers with news today out of ${contexts.length} total (hollow digests left out)`);

  if (withDigests.length === 0) {
    console.log('[social-queue] No tracker news today. Skipping queue generation.');
    return;
  }

  const prompt = buildPrompt(contexts, budget, history, config, today, { spanish });

  const promptPath = path.join(PATHS.socialDir, 'prompt-latest.txt');
  fs.mkdirSync(PATHS.socialDir, { recursive: true });
  fs.writeFileSync(promptPath, prompt, 'utf8');
  console.log(`[social-queue] Prompt written to ${promptPath} (${prompt.length} chars)`);

  if (dryRun) {
    console.log('\n[DRY RUN] Prompt written. No LLM call made.');
    return;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.log('[social-queue] No ANTHROPIC_API_KEY. Prompt written for claude-code-action to use.');
    return;
  }

  console.log('[social-queue] Calling Anthropic API...');
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: resolveClaudeModel(),
      max_tokens: 8192,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    console.error(`[social-queue] API error: ${response.status} ${err}`);
    process.exit(1);
  }

  const result = await response.json() as { content?: Array<{ text?: string }> };
  const rawText = result.content?.[0]?.text?.trim();
  if (!rawText) {
    console.error('[social-queue] API response had no text content:', JSON.stringify(result).slice(0, 500));
    process.exit(1);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    const match = rawText.match(/\[[\s\S]*\]/);
    if (!match) {
      console.error('[social-queue] Failed to parse LLM response as JSON');
      console.error(rawText.slice(0, 500));
      process.exit(1);
    }
    raw = JSON.parse(match[0]);
  }

  const { entries } = writeQueueFromRaw(Array.isArray(raw) ? raw : [], { today, config, contexts, spanish });
  console.log(`[social-queue] ${summarize(entries)}; written to public/_social/queue-${today}.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error('[social-queue] Fatal error:', err);
    process.exit(1);
  });
}
