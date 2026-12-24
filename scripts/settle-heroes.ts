#!/usr/bin/env tsx
/**
 * settle-heroes.ts — a topic with news opens with news (plan 2.8). No model.
 *
 * The opening text of a topic is written by the nightly agent of that topic,
 * when it runs, and by the daily sections pass, when there is quota to spare.
 * On 2026-12-24 that left 43 of 126 more than three days behind the events
 * right under it: Brazil opened with a headline of 21 November, South Korea
 * with one of October while the day's edition told its impeachment.
 *
 * What is still behind at the end of the nightly (check-hero-freshness.ts:
 * MAX_LAG_DAYS, or a count that contradicts its own summary or a KPI) takes
 * its text from the events themselves: the headline is the title of the one
 * that most outlets and best sources carry among the last days', the summary
 * its first sentences with its day, and the next one's title. Nothing is
 * written that the topic does not already say. The next session that writes
 * a better one replaces it; provenance says "heuristic".
 *
 * A topic with no event that can open it (all unverified, a title too long, a
 * text without substance) keeps what it has and is listed.
 *
 * Usage: npx tsx scripts/settle-heroes.ts [--tracker <slug>] [--now ISO] [--dry-run]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadAllCoverage, storyKey } from '../src/lib/coverage/coverage-node';
import { splitSentences } from '../src/lib/digest-text';
import { bestTier, daysBetween, storyText, storyTitle } from '../src/lib/edition';
import { MetaSchema } from '../src/lib/schemas';
import { checkAll, harmCounts, latestMentionedDate, MAX_LAG_DAYS, ownContradiction } from './check-hero-freshness';
import { findInternalText } from './lib/internal-text';
import { editObject } from './sections/cli';
import { HEADLINE, SUBTITLE } from './sections/judge';

export interface HeroSource { id: string; day: string; title: string; detail: string; tier: number; outlets: number; unverified: boolean }

/** Days before the newest event among which the headline is chosen. */
export const LEAD_WINDOW_DAYS = 3;
const TALK = /\b(?:says?|said|calls? (?:for|on)|urges?|warns?|vows?|slams?|condemns?|welcomes?|denies|accuses?|marks?|celebrates?)\b/i;
const MINOR = /\b(?:explainer|analysis|opinion|recap|anniversary|preview|poll|study)\b/i;

/** A text that says what it does not know is no opening. */
const THIN = /\b(?:not available|no details|not (?:been )?(?:independently )?verified|not confirmed)\b/i;
const mentions = (text: string, day: string): boolean => {
  const d = new Date(`${day}T12:00:00Z`);
  const month = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  const n = d.getUTCDate();
  return new RegExp(`\\b${month}[a-z]*\\.? ${n}\\b|\\b${n} ${month}`).test(text);
};

const shortDay = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const usable = (e: HeroSource): boolean => {
  const title = storyTitle(e.title);
  return !e.unverified && title.length >= HEADLINE.min && title.length <= HEADLINE.max && !/\?$/.test(title) && splitSentences(e.detail).length > 0;
};

/** How well an event opens the page: who carries it, whether it is a fact or a statement, how new it is. */
export function leadScore(e: HeroSource, newest: string): number {
  return Math.min(30, 8 * Math.log2(1 + e.outlets)) + (e.tier <= 2 ? 6 : 0) - (TALK.test(e.title) ? 8 : 0) - (MINOR.test(e.title) ? 10 : 0)
    + (Object.keys(harmCounts(e.title)).length ? 5 : 0) - 3 * daysBetween(e.day, newest);
}

/** The opening text the events give, or null when none of them can open the page. */
export function heroFromEvents(events: readonly HeroSource[], today: string): { headline: string; subtitle: string; eventId: string } | null {
  const past = events.filter((e) => e.day <= today);
  const newest = past.map((e) => e.day).sort().at(-1);
  if (!newest) return null;
  const ranked = past.filter((e) => usable(e) && daysBetween(e.day, newest) <= LEAD_WINDOW_DAYS)
    .sort((a, b) => leadScore(b, newest) - leadScore(a, newest) || b.day.localeCompare(a.day) || a.id.localeCompare(b.id));
  for (const lead of ranked) {
    const headline = storyTitle(lead.title);
    const text = storyText(lead.detail);
    if (!text || text.length < 60 || findInternalText(text).length || THIN.test(text)) continue;
    const next = ranked.find((e) => e !== lead && storyTitle(e.title).length <= 140);
    const dated = mentions(text, lead.day) ? text : `${text.replace(/[.\s]+$/, '')} (${shortDay(lead.day)}).`;
    const more = next ? ` Also, on ${shortDay(next.day)}: ${storyTitle(next.title).replace(/\.$/, '')}.` : '';
    const subtitle = dated.length + more.length <= SUBTITLE.max ? dated + more : dated;
    // The point of the rule: the text reaches the newest events and says one number.
    const says = latestMentionedDate(subtitle, today);
    if (subtitle.length > 460 || !says || daysBetween(says, newest) > MAX_LAG_DAYS || ownContradiction(headline, text)) continue;
    return { headline, subtitle: ownContradiction(headline, subtitle) ? dated : subtitle, eventId: lead.id };
  }
  return null;
}

type Raw = { id?: string; title?: string; detail?: string; status?: string; sources?: { name?: string; tier?: number }[] };

export function eventsOf(root: string, slug: string, since: string): HeroSource[] {
  const dir = join(root, 'trackers', slug, 'data/events');
  const coverage = loadAllCoverage(root);
  return (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) >= since).flatMap((f) =>
    (JSON.parse(readFileSync(join(dir, f), 'utf8')) as Raw[]).flatMap((e): HeroSource[] => (e?.id && e.title ? [{
      id: e.id, day: f.slice(0, 10), title: e.title, detail: e.detail ?? '', unverified: e.status === 'unverified',
      tier: bestTier({ sources: (e.sources ?? []).map((s) => ({ tier: s.tier ?? 9 })) }),
      outlets: Math.max(new Set((e.sources ?? []).map((s) => s.name)).size, coverage.get(storyKey(slug, e.id))?.items.length ?? 0),
    }] : [])));
}

export function main(argv: string[], root = resolve(import.meta.dirname, '..')): number {
  const arg = (f: string): string | undefined => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const now = arg('--now') ? new Date(arg('--now')!) : new Date();
  const today = now.toISOString().slice(0, 10);
  const only = arg('--tracker');
  const report = checkAll({ root, now });
  let written = 0;
  const kept: string[] = [];
  for (const t of report.trackers) {
    if (!t.stale || !t.newestEvent || (only && t.slug !== only)) continue;
    const cfg = JSON.parse(readFileSync(join(root, 'trackers', t.slug, 'tracker.json'), 'utf8')) as { frozen?: unknown; endDate?: string };
    // A story that ended opens with what it was (topic-stories.json), not with its last anniversary.
    if (cfg.frozen || (cfg.endDate && cfg.endDate < today)) continue;
    const since = new Date(Date.parse(t.newestEvent) - LEAD_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    const hero = heroFromEvents(eventsOf(root, t.slug, since), today);
    if (!hero) { kept.push(t.slug); continue; }
    const path = join(root, 'trackers', t.slug, 'data/meta.json');
    const out = editObject(readFileSync(path, 'utf8'), {
      heroHeadline: hero.headline, heroSubtitle: hero.subtitle,
      provenance: { method: 'heuristic', generatedAt: now.toISOString(), pipeline: 'settle-heroes' },
    });
    if (!MetaSchema.safeParse(JSON.parse(out)).success) { kept.push(t.slug); continue; }
    if (!argv.includes('--dry-run')) writeFileSync(path, out);
    written++;
    console.log(`[settle-heroes] ${t.slug} (${t.reasons[0]})\n    ${hero.headline}\n    ${hero.subtitle}`);
  }
  console.log(`[settle-heroes] ${argv.includes('--dry-run') ? 'dry run: ' : ''}${written} opening text(s) taken from the topic's own events; kept for want of one: ${kept.join(', ') || 'none'}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
