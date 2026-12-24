/**
 * judge.ts — what of a session's opening text reaches the page (plan 0.4).
 *
 * The headline is never written: the session names the event whose title says
 * where the story is now. The summary under it is written, so every figure,
 * name, count and rank in it must be in the events and figures the session
 * was shown, and it must reach as far as those events do. Pure: no I/O.
 */
import { checkSpanishSummary } from '../lib/spanish-channels.js';
import { latestMentionedDate } from '../check-hero-freshness.js';
import { englishProblem, spanishProblem } from '../edition/judge.js';

export const SUBTITLE = { min: 120, max: 420 };
export const SUBTITLE_SENTENCES = 3;
export const HEADLINE = { min: 20, max: 140 };
const DAY = 86_400_000;

export interface HeroEvent { id: string; date: string; title: string; detail: string }
export interface HeroContext {
  slug: string;
  name: string;
  /** What the topic follows, from its tracker.json. */
  about: string;
  /**
   * rewrite: the text is behind the events. condense: it is current and too
   * long to open a page with, so its headline stays and its own words count
   * as said.
   */
  mode: 'rewrite' | 'condense';
  /** A story that ended: its summary tells the whole of it, from its present text too. */
  closed: boolean;
  now: { headline: string; subtitle: string };
  events: HeroEvent[];
  figures: { label: string; value: string; source: string; checkedOn: string }[];
}
export interface RawHero { tracker?: unknown; headlineEvent?: unknown; subtitle?: unknown; headlineEs?: unknown; subtitleEs?: unknown }
export interface JudgedHero { slug: string; headline: string; subtitle: string; es?: { headline: string; subtitle: string } }

const clean = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

export const heroCorpus = (c: HeroContext): string =>
  [c.name, c.about, ...(c.mode === 'condense' || c.closed ? [c.now.headline, c.now.subtitle] : []), ...c.events.map((e) => `${e.date} ${e.title}. ${e.detail}`), ...c.figures.map((f) => `${f.label}: ${f.value} (${f.source})`)].join('\n');

export function judgeHero(c: HeroContext, raw: RawHero | undefined, today: string, maxLag: number): { hero?: JudgedHero; reason?: string; spanish?: string } {
  if (!raw) return { reason: 'the session wrote nothing for it' };
  const lead = c.mode === 'rewrite' ? c.events.find((e) => e.id === raw.headlineEvent) : undefined;
  if (c.mode === 'rewrite' && !lead) return { reason: 'headlineEvent is not one of its events' };
  if (lead && (lead.title.length < HEADLINE.min || lead.title.length > HEADLINE.max)) return { reason: `the title of ${lead.id} has ${lead.title.length} characters` };
  const headline = lead?.title ?? c.now.headline;
  const subtitle = clean(raw.subtitle);
  const problem = englishProblem(subtitle, heroCorpus(c), SUBTITLE, SUBTITLE_SENTENCES);
  if (problem) return { reason: problem };
  if (c.mode === 'rewrite') {
    const newest = c.events.map((e) => e.date).sort().at(-1)!;
    const says = latestMentionedDate(subtitle, today);
    if (!says) return { reason: 'the summary names no date' };
    if ((Date.parse(newest) - Date.parse(says)) / DAY > maxLag) return { reason: `the summary stops at ${says}; the newest event is of ${newest}` };
  }

  const hero: JudgedHero = { slug: c.slug, headline, subtitle };
  const es = { headline: clean(raw.headlineEs), subtitle: clean(raw.subtitleEs) };
  const english = `${headline}. ${subtitle}`;
  const reads = checkSpanishSummary(`${es.headline}. ${es.subtitle}`.slice(0, 318), english);
  const spanish = spanishProblem(es.headline, english, { min: 15, max: 190 })
    ?? spanishProblem(es.subtitle, english, { min: SUBTITLE.min, max: 560 })
    ?? (reads.ok ? null : reads.reason);
  if (!spanish) hero.es = es;
  return { hero, ...(spanish ? { spanish } : {}) };
}
