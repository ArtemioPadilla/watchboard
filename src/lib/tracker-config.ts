import { z } from 'zod';
import { clockProblem } from './clock-zones';
import { plainDescription } from './plain-description';
import { MapProfileSchema } from './map-profile';
import { PAGE_FRAMES } from './page-frame';
import { TrackerTopicsSchema } from './ontology/topics';

// ── Camera preset ──
const CameraPresetSchema = z.object({
  lon: z.number(),
  lat: z.number(),
  alt: z.number(),
  pitch: z.number(),
  heading: z.number(),
  label: z.string().optional(),
});

// ── Map category ──
const MapCategorySchema = z.object({
  id: z.string(),
  label: z.string(),
  color: z.string(),
});

// ── Nav section ──
const NavSectionSchema = z.object({
  id: z.string(),
  label: z.string(),
});

// ── Tab definition ──
const TabSchema = z.object({
  id: z.string(),
  label: z.string(),
});

// ── Map config ──
const MapConfigSchema = z.object({
  enabled: z.boolean(),
  bounds: z.object({
    lonMin: z.number(),
    lonMax: z.number(),
    latMin: z.number(),
    latMax: z.number(),
  }),
  center: z.object({ lon: z.number(), lat: z.number() }),
  categories: z.array(MapCategorySchema),
  /** Feed layers from src/lib/live-layers.ts offered on this tracker's map and globe (e.g. 'deepstate-frontline'). */
  liveLayers: z.array(z.string().regex(/^[a-z0-9-]+$/)).optional(),
  /** Static GeoJSON layers from public/geo/layers/{id}.geojson (e.g. 'submarine-cables'). The map and the globe draw three at most (fixed slots): a fourth would be left out without a word. */
  staticLayers: z.array(z.string().regex(/^[a-z0-9-]+$/)).max(3).optional(),
  /** ISO 3166-1 alpha-2 codes queried against radio-browser.info when this tracker opts into the 'radio-stations' layer. */
  radioCountryCodes: z.array(z.string().regex(/^[A-Z]{2}$/)).optional(),
  /**
   * conflict | space | neutral: what the map and globe draw besides the
   * tracker's data (projectiles, military HUD, traffic layers). Derived from
   * `domain` when absent (src/lib/map-profile.ts).
   */
  profile: MapProfileSchema.optional(),
});

// ── Clock definition ──
// A place and its IANA zone, never a fixed difference with UTC: half of the
// places change it twice a year (clock-zones.ts).
const ClockSchema = z.object({
  label: z.string(),
  timeZone: z.string(),
}).superRefine((clock, ctx) => {
  const problem = clockProblem(clock);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

// ── Globe config ──
const GlobeLayoutSchema = z.enum(['default', 'mission', 'disaster']);

const WeatherPointSchema = z.object({ lat: z.number(), lon: z.number(), label: z.string() });

const GlobeConfigSchema = z.object({
  enabled: z.boolean(),
  layout: GlobeLayoutSchema.optional().default('default'),
  /** Named weather sample points; defaults to a 3x3 grid over map.bounds. */
  weatherPoints: z.array(WeatherPointSchema).optional(),
  layoutOverrides: z.record(z.string(), z.array(z.string())).optional(),
  cameraPresets: z.record(z.string(), CameraPresetSchema).optional(),
  clocks: z.array(ClockSchema).optional(),
});

// ── Adaptive update policy ──
const UpdatePolicySchema = z.object({
  escalation: z.array(z.number().int().positive()).min(1),
  quietThreshold: z.number().int().min(0).default(0),
});

// ── AI update config ──
const AiConfigSchema = z.object({
  systemPrompt: z.string(),
  searchContext: z.string(),
  enabledSections: z.array(z.string()),
  coordValidation: z.object({
    lonMin: z.number(),
    lonMax: z.number(),
    latMin: z.number(),
    latMax: z.number(),
  }).optional(),
  updateIntervalDays: z.number().int().positive().default(1),
  updatePolicy: UpdatePolicySchema.optional(),
  backfillTargets: z.record(z.string(), z.number().int().positive()).optional(),
  rssFeeds: z.array(z.string().url()).optional(),
  /** Manual override for sibling-brief generation (cross-tracker context). */
  relatedTrackers: z.array(z.string()).optional(),
  /**
   * `false` marks a closed arc whose tracker.json has no `endDate` (a 1968
   * massacre, a 2019 battle): the activity pulse never pulls it forward and
   * the light scan's country fan-out never adds it (scripts/self-heal/).
   * Omitted = pulsable unless `endDate` is set.
   */
  pulse: z.boolean().optional(),
});

// ── Section IDs ──
export const SectionId = z.enum([
  'hero', 'kpis', 'timeline', 'map', 'military',
  'casualties', 'economic', 'claims', 'political',
]);

// ── Tone classification ──
export const ToneSchema = z.enum(['progress', 'alert', 'historical', 'neutral']);
export type Tone = z.infer<typeof ToneSchema>;

// ── Domain (primary topic classification) ──
export const DomainSchema = z.enum([
  'conflict',
  'security',
  'governance',
  'disaster',
  'human-rights',
  'science',
  'space',
  'economy',
  'culture',
  'history',
]);

// ── Geographic region ──
export const RegionSchema = z.enum([
  'north-america', 'central-america', 'south-america',
  'europe', 'central-europe', 'middle-east', 'africa',
  'central-asia', 'south-asia', 'east-asia',
  'southeast-asia', 'oceania', 'global',
]);

// ── Series (groups related trackers, optional hub) ──
const SeriesSchema = z.object({
  id: z.string(),
  name: z.string(),
  order: z.number().optional(),
  isHub: z.boolean().optional(),
});

// ── Cross-tracker relationship ──
// An entry `{ slug: X, relation: R }` in tracker T reads "X is T's R": in
// sheinbaum-presidency, amlo-presidency is the `predecessor`; in the hub
// israel-palestine, gaza-war is a `component`. Kept in step with the articles
// trackers share by scripts/ontology/suggest-related.ts (ontology ON-02).
const RelatedTrackerSchema = z.object({
  slug: z.string(),
  relation: z.enum([
    'predecessor', 'successor', 'context',
    'parallel', 'component', 'continuation',
  ]),
  label: z.string().optional(),
});

// ── Freezer (scripts/lib/freezer.ts) ──
// A quiet tracker is frozen instead of archived: it stays `active` on the
// site, the nightly and the heavy scan's act step skip it, and the light scan
// thaws it when new coverage reaches the thaw rule. `thawed` records the last
// thaw, which keeps Prune from refreezing it for FREEZE_GRACE_DAYS. The
// marker means something only on an active tracker; it is not an error on an
// archived one (archiving a frozen tracker must not break the build).
const FrozenSchema = z.object({
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(1),
});
const ThawedSchema = z.object({
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/),
  reason: z.string().min(1),
});

// ── Full tracker config schema ──
export const TrackerConfigSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  shortName: z.string(),
  /** The entity (Wikidata id) the topic is about, when it is one name: Mexico, SpaceX, BTS. One name, one node and one page (ontology/subjects.ts). A story — a war, an earthquake — has none. */
  subject: z.string().regex(/^Q\d+$/).optional(),
  description: z.string().transform(plainDescription),
  icon: z.string().optional(),
  color: z.string().optional(),
  status: z.enum(['active', 'archived', 'draft']),
  frozen: FrozenSchema.optional(),
  thawed: ThawedSchema.optional(),
  temporal: z.enum(['live', 'historical']).default('live'),
  /** Which of the four pages the topic gets, when the rule of src/lib/page-frame.ts picks the wrong one. */
  frame: z.enum(PAGE_FRAMES).optional(),

  /**
   * The topic for news that has none (other-news): a drawer, not a subject.
   * It takes what the triage sends it and nothing else: no nightly research,
   * no refresh, no pulse, no freezer, no keywords or names of its own, no dot
   * in the network. One at most (tests/catch-all.test.ts).
   */
  catchAll: z.boolean().optional(),
  /**
   * What the topic is in the network: a `story`, with a beginning and a course
   * (a war, an outbreak), or a `field` that has news (cancer, markets). Only
   * where the rule of ontology/explorer.ts (`topicKind`) picks the wrong one.
   */
  kind: z.enum(['story', 'field']).optional(),

  // Tracker type classification
  trackerType: z.enum(['factual', 'institutional', 'historical']).optional(),

  tone: ToneSchema.optional().default('neutral'),
  /** Its readers may have a case of their own (a deportation): About tells them to see a lawyer. */
  legalNote: z.boolean().optional(),

  // Taxonomy
  domain: DomainSchema.optional(),
  region: RegionSchema.optional(),
  // Free tags: kept, the light scan's keyword index reads them.
  tags: z.array(z.string()).optional(),
  // 2–6 ids from the topic vocabulary (ontology/topics.json, ON-03),
  // written by scripts/ontology/assign-topics.ts.
  topics: TrackerTopicsSchema.optional(),
  series: SeriesSchema.optional(),
  related: z.array(RelatedTrackerSchema).optional(),
  country: z.string().optional(),

  // Geographic hierarchy
  state: z.string().optional(),
  city: z.string().optional(),
  neighborhood: z.string().optional(),
  geoPath: z.array(z.string()).optional(),
  geoSecondary: z.array(z.string()).optional(), // Secondary country codes for cross-border trackers

  // Aggregation & community
  aggregate: z.boolean().default(false),
  author: z.string().optional(),
  visibility: z.enum(['public', 'unlisted']).default('public'),

  startDate: z.string(),
  endDate: z.string().optional(),
  eraLabel: z.string().optional(),

  sections: z.array(SectionId),

  map: MapConfigSchema.optional(),
  globe: GlobeConfigSchema.optional(),

  navSections: z.array(NavSectionSchema),
  militaryTabs: z.array(TabSchema).optional(),
  politicalAvatars: z.array(z.string()).optional(),
  eventTypes: z.array(z.string()).optional(),

  ai: AiConfigSchema.optional(),

  ogImage: z.string().optional(),
  githubRepo: z.string().optional(),

  /**
   * The shock template (src/data/tracker-templates/<kind>.json) this tracker
   * was scaffolded from, if any (D-03). Provenance only: nothing renders it,
   * but scripts/ci/draft-tracker.ts uses it to refuse a config that still
   * carries the template's placeholder values.
   */
  template: z.object({
    kind: z.string().regex(/^[a-z0-9-]+$/),
    version: z.number().int().positive(),
  }).optional(),
})
// Validate: geoPath[0] must be the ISO country code matching `country`.
// This ensures geographic tree construction is consistent.
// Aggregate trackers (geoPath: ["MX"]) must also follow this rule.
.superRefine((data, ctx) => {
  if (data.geoPath && data.country && data.geoPath[0] !== data.country) {
    ctx.addIssue({
      code: 'custom',
      message: `geoPath[0] "${data.geoPath[0]}" must match country "${data.country}"`,
      path: ['geoPath'],
    });
  }
});

export type TrackerConfig = z.infer<typeof TrackerConfigSchema>;
export type MapCategory = z.infer<typeof MapCategorySchema>;
export type CameraPreset = z.infer<typeof CameraPresetSchema>;
export type NavSection = z.infer<typeof NavSectionSchema>;
export type Tab = z.infer<typeof TabSchema>;
export type Domain = z.infer<typeof DomainSchema>;
export type Region = z.infer<typeof RegionSchema>;
export type Series = z.infer<typeof SeriesSchema>;
export type RelatedTracker = z.infer<typeof RelatedTrackerSchema>;
export type UpdatePolicy = z.infer<typeof UpdatePolicySchema>;
export type FrozenMarker = z.infer<typeof FrozenSchema>;
export type GlobeLayout = z.infer<typeof GlobeLayoutSchema>;
