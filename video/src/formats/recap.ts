/**
 * The year recap: one sentence, one figure and one place per story, in the
 * order they happened. Its plan comes from year-recap.yml once a year
 * (recap-year.ts, ADR-0007); those of 2026 were written by hand.
 *
 * The sentence on screen is the sentence the voice says, so a viewer without
 * sound reads the same video, and nothing else competes with it.
 */
import { z } from 'zod';
import { CamSchema, GeoRegionSchema, PlaceSchema, SegmentSchema, SourceSchema, type Segment } from './types';
import { estimateSegment, type Timeline } from './timing';

export const RecapStorySchema = z.object({
  id: z.string(),
  /** YYYY-MM-DD: the day it happened. */
  date: z.string(),
  /** On screen instead of the day, when the story is a stretch of time ("JUN–JUL"). */
  when: z.string().optional(),
  /** Said before the sentence and not written with it: the month, when it changes. */
  lead: z.string().optional(),
  text: z.string().min(8),
  highlight: z.string().optional(),
  /** The figure, verbatim from its source, and what it counts (with its as-of date when it is still moving). */
  figure: z.object({ value: z.string(), label: z.string() }).optional(),
  place: PlaceSchema,
  /** The whole world and no one place: the globe without a pin. */
  whole: z.boolean().optional(),
  focus: z.array(z.string()),
  cam: CamSchema,
  tone: z.enum(['news', 'good']).default('news'),
  /** Not on Earth: the Moon and the path around it are drawn beside the globe. */
  moon: z.boolean().optional(),
  photo: z.object({ src: z.string(), credit: z.string(), /** object-position, for a face near an edge. */ at: z.string().optional(), portrait: z.boolean().optional() }).optional(),
  source: SourceSchema,
});
export type RecapStory = z.infer<typeof RecapStorySchema>;

export const RecapPlanSchema = z.object({
  format: z.literal('recap'),
  year: z.number().int(),
  lang: z.enum(['en', 'es']).default('en'),
  /** 'good': only the year's good news, in green, with its name under the year. */
  edition: z.enum(['year', 'good']).default('year'),
  /** Under the year in the opening, when the edition has a name ("THE GOOD NEWS"). */
  kicker: z.string().optional(),
  hook: z.object({ say: z.string(), highlight: z.string().optional() }),
  stories: z.array(RecapStorySchema).min(2).max(18),
  outro: z.object({ say: z.string(), title: z.string(), open: z.array(z.string()).min(1).max(6), foot: z.string() }),
  aiLabel: z.string(),
  /** Hook, one per story, outro. Absent before the voice step. */
  segments: z.array(SegmentSchema).optional(),
  geo: z.array(GeoRegionSchema).default([]),
  sfx: z.boolean().optional(),
});
export type RecapPlan = z.infer<typeof RecapPlanSchema>;

/** What the voice says, in the order of `segments`. */
export const recapNarration = (p: RecapPlan): string[] => [p.hook.say, ...p.stories.map((s) => (s.lead ? `${s.lead}. ${s.text}` : s.text)), p.outro.say];

export const recapSegments = (p: RecapPlan): Segment[] => p.segments ?? recapNarration(p).map((x) => estimateSegment(x));

export const RECAP_TIMING = { lead: 0.1, later: 0.22, pad: 0.38, tail: 1.8, hop: 1.0 };

export function recapTimeline(segments: Pick<Segment, 'duration'>[]): Timeline {
  const starts: number[] = [];
  const voice: number[] = [];
  let t = 0;
  segments.forEach((s, i) => {
    starts.push(t);
    const lead = i === 0 ? RECAP_TIMING.lead : RECAP_TIMING.later;
    voice.push(t + lead);
    t += lead + s.duration + (i === segments.length - 1 ? RECAP_TIMING.tail : RECAP_TIMING.pad);
  });
  starts.push(t);
  return { starts, voice, total: t };
}

/** Instagram's API takes a Reel of 3 to 90 seconds. */
export const REEL_MAX = 90;

/** How far the year has gone at a date, 0..12 in months: where the year bar stands. */
export const monthsInto = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return m - 1 + (d - 1) / new Date(Date.UTC(y, m, 0)).getUTCDate();
};
