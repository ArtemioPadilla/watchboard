/**
 * coverage/story-view.ts — everything the coverage section of an event page
 * shows, computed once from the stored coverage, the outlet registry and the
 * living summary. Pure: the .astro component only renders this.
 */
import { decodeEntities } from '../html-entities';
import type { StoryCoverage } from './cluster';
import { summaryView, type Bullet } from './bullets';
import { distinctiveWords, mainLanguage, type DistinctiveWord } from './framing';
import type { OutletRecord } from './outlets';
import {
  breakdown, coverageGaps, DIMENSION_LABEL, enrich, groupLabel, groupOf, MIN_OUTLETS, MIN_RATED_OUTLETS, ratedCount,
  type BreakdownRow, type CoverageGap, type Dimension, type EnrichedItem, type Locale,
} from './perspectives';

export interface FramingGroup {
  group: string;
  label: string;
  words: DistinctiveWord[];
  headlines: { headline: string; outlet: string; url: string | null; at: string | null }[];
}

export interface StoryView {
  items: (EnrichedItem & { regionLabel: string; ownershipLabel: string; leanLabel: string; langLabel: string })[];
  outletCount: number;
  /** Outlets that ran the same wire text, grouped (2+ outlets each). */
  syndicated: string[][];
  breakdowns: { dim: Dimension; title: string; rows: (BreakdownRow & { label: string })[] }[];
  gaps: (CoverageGap & { text: string })[];
  rated: number;
  leanShown: boolean;
  framing: { dim: Dimension; title: string; lang: string | null; groups: FramingGroup[] }[];
  summary: { current: Bullet[]; history: Bullet[]; updatedAt: string | null };
  firstSeen: string | null;
  updatedAt: string | null;
}

const BREAKDOWN_DIMS: Dimension[] = ['region', 'ownership', 'locality', 'tier', 'language'];

export function gapText(g: CoverageGap, locale: Locale): string {
  const label = groupLabel(g.dimension, g.group, locale);
  if (locale === 'es') {
    return g.dimension === 'region'
      ? `Brecha de cobertura: los ${g.known} medios con sede conocida están en ${label}${g.known < g.total ? ` (${g.total - g.known} sin dato)` : ''}.`
      : `Brecha de cobertura: los ${g.known} medios con propiedad conocida son del tipo «${label.toLowerCase()}»${g.known < g.total ? ` (${g.total - g.known} sin dato)` : ''}.`;
  }
  return g.dimension === 'region'
    ? `Coverage gap: all ${g.known} outlets with a known base are in ${label}${g.known < g.total ? ` (${g.total - g.known} not recorded)` : ''}.`
    : `Coverage gap: all ${g.known} outlets with known ownership are ${label.toLowerCase()}${g.known < g.total ? ` (${g.total - g.known} not recorded)` : ''}.`;
}

/** One item per outlet, its own page before a link through an aggregator: stored stories can hold the same outlet under two ids. */
function oneItemPerOutlet(items: StoryCoverage['items'], lookup: (i: StoryCoverage['items'][number]) => OutletRecord | null): StoryCoverage['items'] {
  const byOutlet = new Map<string, StoryCoverage['items'][number]>();
  for (const i of items) {
    const key = lookup(i)?.id ?? i.outlet;
    const had = byOutlet.get(key);
    if (!had || (had.via && !i.via)) byOutlet.set(key, had ? { ...i, headline: i.headline ?? had.headline } : i);
  }
  return [...byOutlet.values()];
}

export function buildStoryView(
  story: StoryCoverage | null,
  bullets: Bullet[],
  lookup: (i: StoryCoverage['items'][number]) => OutletRecord | null,
  storyCountry: string | null,
  locale: Locale = 'en',
): StoryView {
  const items = enrich(oneItemPerOutlet(story?.items ?? [], lookup), lookup).map((i) => ({
    ...i,
    // Stories filed before cleanHeadline decoded them keep "Crimea&apos;s".
    headline: i.headline && decodeEntities(i.headline),
    regionLabel: groupLabel('region', groupOf(i, 'region', storyCountry), locale),
    ownershipLabel: groupLabel('ownership', i.ownership, locale),
    leanLabel: groupLabel('lean', groupOf(i, 'lean', storyCountry), locale),
    langLabel: groupLabel('language', groupOf(i, 'language', storyCountry), locale),
  }));
  const rated = ratedCount(items);
  const leanShown = rated >= MIN_RATED_OUTLETS;
  const enough = items.length >= MIN_OUTLETS;

  const breakdowns = enough
    ? [...BREAKDOWN_DIMS, ...(leanShown ? (['lean'] as Dimension[]) : [])]
        .map((dim) => ({ dim, title: DIMENSION_LABEL[dim][locale], rows: breakdown(items, dim, storyCountry).map((r) => ({ ...r, label: groupLabel(dim, r.group, locale, storyCountry) })) }))
        .filter((b) => !(b.dim === 'locality' && b.rows.every((r) => r.group === 'unknown')))
    : [];

  const withHeadline = items.filter((i) => i.headline);
  const lang = mainLanguage(withHeadline.map((i) => i.lang));
  const framing = withHeadline.length >= MIN_OUTLETS
    ? (['region', 'ownership', ...(leanShown ? (['lean'] as Dimension[]) : [])] as Dimension[])
        .map((dim) => {
          const docs = withHeadline.filter((i) => i.lang === lang).map((i) => ({ group: groupOf(i, dim, storyCountry), text: i.headline! }));
          const words = distinctiveWords(docs);
          const groups = new Map<string, FramingGroup>();
          for (const i of withHeadline) {
            const g = groupOf(i, dim, storyCountry);
            const fg = groups.get(g) ?? { group: g, label: groupLabel(dim, g, locale, storyCountry), words: words.get(g) ?? [], headlines: [] };
            fg.headlines.push({ headline: i.headline!, outlet: i.name, url: i.url, at: i.firstSeen ?? i.publishedAt });
            groups.set(g, fg);
          }
          const known = [...groups.values()].filter((g) => g.group !== 'unknown' && g.group !== 'unrated');
          return { dim, title: DIMENSION_LABEL[dim][locale], lang, groups: [...groups.values()].sort((a, b) => (a.group === 'unknown' || a.group === 'unrated' ? 1 : 0) - (b.group === 'unknown' || b.group === 'unrated' ? 1 : 0) || b.headlines.length - a.headlines.length || a.label.localeCompare(b.label)), known: known.length };
        })
        // A comparison needs two known sides.
        .filter((f) => f.known >= 2)
        .map(({ known: _k, ...f }) => f)
    : [];

  const synd = new Map<string, string[]>();
  for (const i of items) if (i.syndicate) synd.set(i.syndicate, [...(synd.get(i.syndicate) ?? []), i.name]);
  const times = items.map((i) => i.firstSeen ?? i.publishedAt).filter((x): x is string => !!x).sort();
  const summary = summaryView(bullets);
  const updated = [story?.updatedAt ?? null, summary.updatedAt].filter((x): x is string => !!x).sort().pop() ?? null;
  return {
    items,
    outletCount: items.length,
    syndicated: [...synd.values()].filter((l) => l.length > 1),
    breakdowns,
    gaps: enough ? coverageGaps(items, storyCountry).map((g) => ({ ...g, text: gapText(g, locale) })) : [],
    rated,
    leanShown,
    framing,
    summary,
    firstSeen: times[0] ?? null,
    updatedAt: updated,
  };
}

/** Whether the page shows a coverage section at all. */
export const hasCoverage = (v: StoryView): boolean => v.outletCount >= 2 || v.summary.current.length > 0;
