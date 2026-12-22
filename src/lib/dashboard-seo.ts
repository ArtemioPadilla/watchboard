/**
 * Search-facing text of a tracker dashboard, kept out of the .astro
 * frontmatter so the type gate and vitest reach it.
 */
import { clipAtWord, META_DESCRIPTION_MAX } from './event-page';

/**
 * Meta / og description. It was `config.description` (English) on every
 * locale: 118 of 120 localized dashboards described themselves in English,
 * with a median of 203 characters (audit round 3, SEO #5a/#16). A localized
 * page whose meta.json is translated uses its translated hero subtitle; every
 * description is cut at a word near 160 characters.
 */
export function dashboardDescription(opts: {
  locale: string;
  configDescription: string;
  heroSubtitle?: string;
  /** meta.json was served from the English file (fallback-lang.ts). */
  metaIsEnglish: boolean;
  /** What a story that ended was, in the page's language (topic-stories.ts). */
  story?: string;
}): string {
  if (opts.story) return clipAtWord(opts.story, META_DESCRIPTION_MAX);
  const localized = opts.locale !== 'en' && !opts.metaIsEnglish && opts.heroSubtitle?.trim();
  return clipAtWord(localized ? opts.heroSubtitle! : opts.configDescription, META_DESCRIPTION_MAX);
}

export interface FaqInput {
  name: string;
  description: string;
  status: string;
  temporal?: string;
  startDate: string;
  eventCount: number;
  /** Set for a frozen tracker (paused-tracker.ts). */
  pausedNote?: string;
}

/**
 * The FAQPage answers. They said "updated every 1 day(s)… with daily
 * updates" on all 135 English dashboards, archived and historical ones
 * included, from an `updateIntervalDays` no tracker.json sets (audit round 3,
 * SEO #12). Now they follow status and temporal.
 */
export function dashboardFaqAnswers(t: FaqInput): { whatIs: string; howOften: string; howMany: string } {
  let howOften: string;
  if (t.status === 'archived') howOften = 'This tracker is archived: it is kept online as a record and no longer updated.';
  else if (t.pausedNote) howOften = t.pausedNote;
  else if (t.temporal === 'historical') howOften = 'This is a historical tracker about a closed period: it is revised from time to time, not updated daily.';
  else howOften = 'Automated scans check news sources every 15 minutes, and an AI research run updates this tracker on a regular schedule from cited Tier 1-4 sources.';
  const ongoing = t.status !== 'archived' && !t.pausedNote && t.temporal !== 'historical';
  const howMany = `${t.eventCount} events have been tracked since ${t.startDate}${ongoing ? ', and new developments are added as they are reported.' : '.'}`;
  return { whatIs: t.description, howOften, howMany };
}
