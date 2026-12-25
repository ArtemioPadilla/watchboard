/**
 * The two video formats (docs/proposals/video-formats.md):
 *
 *   - **brief**: up to three of the last two days' events, one per tracker,
 *     each on a map with its source and tier; ~30-45 s.
 *   - **deepdive**: one tracker's situation explained in scenes (where, how
 *     it got here, the numbers, what is not known, what comes next); 60-90 s.
 *
 * A *script* is what the model writes (text plus ids into the context it was
 * given). The judge (judge.ts) checks it against the data and resolves the ids
 * into a *plan*: everything the composition draws, with no free-floating
 * number — every coordinate, date, KPI value and source comes from the
 * tracker files. The voice step adds `segments` (audio + word times), the
 * assets step the map crop and photos.
 */
import { z } from 'zod';

// ── Shared pieces ────────────────────────────────────────────────────────────

export const WordSchema = z.object({ w: z.string(), s: z.number(), e: z.number() });
export type Word = z.infer<typeof WordSchema>;

/** One narrated stretch: a brief story, a deep-dive scene, the outro. */
export const SegmentSchema = z.object({
  /** Path under video/public (staticFile), or absent: silent, timed by an estimate. */
  file: z.string().optional(),
  duration: z.number().positive(),
  words: z.array(WordSchema),
});
export type Segment = z.infer<typeof SegmentSchema>;

export const CamSchema = z.object({ lon: z.number(), lat: z.number(), scale: z.number().positive() });
export type Cam = z.infer<typeof CamSchema>;

export const PlaceSchema = z.object({
  name: z.string().min(1),
  lon: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});
export type Place = z.infer<typeof PlaceSchema>;

export const SourceSchema = z.object({
  name: z.string().min(1),
  tier: z.number().int().min(1).max(4),
  url: z.string().optional(),
});
export type Source = z.infer<typeof SourceSchema>;

export const KpiSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** The tracker's own display value, verbatim. */
  value: z.string(),
  /** A number to count up to when `value` is one cleanly ("4,386", "-6.4%"); else the value is shown as is. */
  num: z.number().optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  /** The day or month the figure is of (dates.ts dataDate), or, with `checked`, the day it was verified. */
  asOf: z.string().optional(),
  checked: z.boolean().optional(),
  source: z.string().optional(),
  tier: z.number().int().min(1).max(4).optional(),
});
export type Kpi = z.infer<typeof KpiSchema>;

export const PhotoSchema = z.object({
  /** Path under video/public. */
  src: z.string(),
  credit: z.string(),
  aspect: z.number().positive().optional(),
});
export type Photo = z.infer<typeof PhotoSchema>;

export const ArcSchema = z.object({
  from: PlaceSchema,
  to: PlaceSchema,
  kind: z.enum(['link', 'strike', 'cut']),
});
export type Arc = z.infer<typeof ArcSchema>;

export const FeatureCollectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.any()),
});

/** Detailed coastlines and rivers of one area the video zooms into, cropped at prep time (geo-crop.ts). */
export const GeoRegionSchema = z.object({
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  countries: FeatureCollectionSchema,
  rivers: FeatureCollectionSchema.optional(),
});
export type GeoRegion = z.infer<typeof GeoRegionSchema>;

export const AI_LABEL = 'AI-generated summary from cited sources · synthetic voice';

// ── Brief ────────────────────────────────────────────────────────────────────

/** Another verified event of the story's tracker this week, somewhere else: the second fact of a story without a photo. */
export const ElsewhereSchema = z.object({ date: z.string(), text: z.string().min(8), place: PlaceSchema, source: SourceSchema });
export type Elsewhere = z.infer<typeof ElsewhereSchema>;
/** An earlier verified event of the story's tracker: shown when nothing else happened elsewhere this week. */
export const EarlierSchema = ElsewhereSchema.omit({ place: true });
export type Earlier = z.infer<typeof EarlierSchema>;

export const BriefStorySchema = z.object({
  slug: z.string(),
  tracker: z.string(),
  eventId: z.string(),
  /** YYYY-MM-DD: the event's own date, also its permalink's prefix. */
  eventDate: z.string(),
  headline: z.string().min(8),
  highlight: z.string().optional(),
  context: z.string().optional(),
  /** What the voice says for this story. */
  say: z.string().min(8),
  place: PlaceSchema,
  /** The story names no place: the globe without a pin. */
  nowhere: z.boolean().optional(),
  /** Country names (as the world map names them) tinted as the story's focus. */
  focus: z.array(z.string()),
  cam: CamSchema,
  arcs: z.array(ArcSchema).default([]),
  photo: PhotoSchema.extend({ mode: z.enum(['pip', 'band']) }).optional(),
  kpi: KpiSchema.optional(),
  elsewhere: z.array(ElsewhereSchema).max(2).default([]),
  earlier: z.array(EarlierSchema).max(2).default([]),
  source: SourceSchema,
  caveat: z.string().optional(),
  /** The model's text failed the judge: this story is the deterministic version. */
  fallback: z.boolean().optional(),
});
export type BriefStory = z.infer<typeof BriefStorySchema>;

/**
 * Which brief it is. `daily` is the day's news; `progress` tells what went
 * right (good-news.ts picks it) with the same scenes, map, voice and checks,
 * its own colours, words and posts. One format, so an improvement to one
 * reaches the other.
 */
export const EDITIONS = ['daily', 'progress'] as const;
export type Edition = (typeof EDITIONS)[number];

export const BriefPlanSchema = z.object({
  format: z.literal('brief'),
  edition: z.enum(EDITIONS).default('daily'),
  date: z.string(),
  stories: z.array(BriefStorySchema).min(1).max(3),
  outro: z.object({ say: z.string(), trackers: z.number().int().nonnegative() }),
  /** One per story, then the outro. Absent before the voice step. */
  segments: z.array(SegmentSchema).optional(),
  geo: z.array(GeoRegionSchema).default([]),
  /** The assets step wrote the pin and cut sounds (sfx.ts) under video/public. */
  sfx: z.boolean().optional(),
  /** Language of the cut: Spanish goes only to the separate Spanish channels. */
  lang: z.enum(['en', 'es']).default('en'),
  aiLabel: z.string().default(AI_LABEL),
});
export type BriefPlan = z.infer<typeof BriefPlanSchema>;

// ── Deep dive ────────────────────────────────────────────────────────────────

const sceneBase = { say: z.string().min(8), cam: CamSchema.optional() };

export const DeepSceneSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('hook'),
    ...sceneBase,
    headline: z.string(),
    highlight: z.string().optional(),
    /** "Reported Dec 12 · Middle East Eye" */
    sub: z.string(),
    place: PlaceSchema,
  }),
  z.object({
    kind: z.literal('where'),
    ...sceneBase,
    places: z.array(PlaceSchema).max(6),
    highlights: z.array(z.object({ name: z.string(), /** How the voice says it, when not as `name`. */ label: z.string().optional(), color: z.enum(['red', 'amber', 'blue', 'green']) })).max(4),
    arcs: z.array(ArcSchema).max(3),
  }),
  z.object({
    kind: z.literal('timeline'),
    ...sceneBase,
    items: z.array(z.object({ date: z.string(), label: z.string(), place: PlaceSchema.optional() })).min(2).max(5),
    /** Map points of the tracker inside the timeline's span, lit as the playhead passes them. */
    points: z.array(z.object({ lon: z.number(), lat: z.number(), date: z.string(), color: z.string() })).max(80),
  }),
  z.object({ kind: z.literal('numbers'), ...sceneBase, kpis: z.array(KpiSchema).min(1).max(3) }),
  z.object({ kind: z.literal('quote'), ...sceneBase, text: z.string(), source: SourceSchema, date: z.string() }),
  z.object({ kind: z.literal('list'), ...sceneBase, title: z.string(), items: z.array(z.string()).min(2).max(4), source: SourceSchema.optional() }),
  z.object({
    kind: z.literal('caveat'),
    ...sceneBase,
    known: z.array(z.string()).max(3),
    unknown: z.array(z.string()).min(1).max(3),
    sources: z.array(SourceSchema).min(1).max(4),
  }),
  z.object({
    kind: z.literal('next'),
    ...sceneBase,
    label: z.string(),
    date: z.string().optional(),
    /** Whole days from the video's date to `date`, when there is one and it is ahead. */
    days: z.number().int().optional(),
    place: PlaceSchema.optional(),
  }),
  z.object({ kind: z.literal('outro'), ...sceneBase }),
]);
export type DeepScene = z.infer<typeof DeepSceneSchema>;
export type DeepSceneKind = DeepScene['kind'];

export const DeepPlanSchema = z.object({
  format: z.literal('deepdive'),
  date: z.string(),
  slug: z.string(),
  tracker: z.string(),
  title: z.string(),
  anchorEventId: z.string(),
  /** Country names tinted throughout (the tracker's own country, mostly). */
  focus: z.array(z.string()),
  home: CamSchema,
  scenes: z.array(DeepSceneSchema).min(4).max(9),
  segments: z.array(SegmentSchema).optional(),
  geo: z.array(GeoRegionSchema).default([]),
  /** The assets step wrote the pin and cut sounds (sfx.ts) under video/public. */
  sfx: z.boolean().optional(),
  /** Language of the cut: Spanish goes only to the separate Spanish channels. */
  lang: z.enum(['en', 'es']).default('en'),
  aiLabel: z.string().default(AI_LABEL),
});
export type DeepPlan = z.infer<typeof DeepPlanSchema>;

export type Plan = BriefPlan | DeepPlan;

/** What a video is published, logged and named as. */
export const publishedAs = (plan: Plan): 'brief' | 'progress' | 'deepdive' => (plan.format === 'brief' && plan.edition === 'progress' ? 'progress' : plan.format);

// ── What the model writes ────────────────────────────────────────────────────

export const BriefScriptSchema = z.object({
  format: z.literal('brief'),
  stories: z.array(
    z.object({
      eventId: z.string(),
      headline: z.string(),
      highlight: z.string().optional(),
      context: z.string().optional(),
      say: z.string(),
      kpiId: z.string().optional(),
      link: z.object({ placeId: z.string(), kind: z.enum(['link', 'strike', 'cut']) }).optional(),
      caveat: z.string().optional(),
      /** Progress edition: read whole, the event is not something that went right. */
      notGoodNews: z.boolean().optional(),
    }),
  ),
});
export type BriefScript = z.infer<typeof BriefScriptSchema>;

export const DeepScriptSceneSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hook'), say: z.string(), headline: z.string(), highlight: z.string().optional(), eventId: z.string() }),
  z.object({
    kind: z.literal('where'),
    say: z.string(),
    placeIds: z.array(z.string()).max(6),
    highlights: z.array(z.object({ country: z.string(), color: z.enum(['red', 'amber', 'blue', 'green']) })).max(4).default([]),
    arcs: z.array(z.object({ from: z.string(), to: z.string(), kind: z.enum(['link', 'strike', 'cut']) })).max(3).default([]),
  }),
  z.object({ kind: z.literal('timeline'), say: z.string(), items: z.array(z.object({ eventId: z.string(), label: z.string() })).min(2).max(5) }),
  z.object({ kind: z.literal('numbers'), say: z.string(), kpiIds: z.array(z.string()).min(1).max(3) }),
  z.object({ kind: z.literal('quote'), say: z.string(), eventId: z.string(), text: z.string() }),
  z.object({ kind: z.literal('list'), say: z.string(), title: z.string(), items: z.array(z.string()).min(2).max(4), eventId: z.string() }),
  z.object({ kind: z.literal('caveat'), say: z.string(), known: z.array(z.string()).max(3).default([]), unknown: z.array(z.string()).min(1).max(3), eventIds: z.array(z.string()).min(1).max(4) }),
  z.object({ kind: z.literal('next'), say: z.string(), label: z.string(), eventId: z.string(), date: z.string().optional(), placeId: z.string().optional() }),
]);
export type DeepScriptScene = z.infer<typeof DeepScriptSceneSchema>;

export const DeepScriptSchema = z.object({
  format: z.literal('deepdive'),
  title: z.string(),
  scenes: z.array(DeepScriptSceneSchema).min(3).max(8),
});
export type DeepScript = z.infer<typeof DeepScriptSchema>;
