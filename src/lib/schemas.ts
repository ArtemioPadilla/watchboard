import { z } from 'zod';

// ── Shared ──

export const TierSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

export const PoleSchema = z.enum(['western', 'middle_eastern', 'eastern', 'international']);

/**
 * Is `v` a link the site may put in an `href` or an `src`? http(s) only.
 * The values are written by agents that read the web, and every surface
 * renders them as links and images: a `javascript:` or `data:` address would
 * be a script behind a "source" link (security audit round 3, N11). On
 * 2026-12-20 none of the 62,468 `url`/`thumbnail` values in the corpus had
 * another scheme; 225 were the empty string (171 of them sources in
 * gaza-war's timeline), which every surface already treats as "no link", so
 * it stays valid rather than failing those files.
 */
export function isHttpUrlOrEmpty(v: string): boolean {
  return v === '' || /^https?:\/\//i.test(v);
}

/** A string that is an http(s) address (or empty: no link). */
export const HttpUrlSchema = z.string().refine(isHttpUrlOrEmpty, { message: 'must be an http(s) URL' });

const RequiredUrlSchema = z.string().regex(/^https?:\/\/\S+$/i, 'must be an http(s) URL');

/**
 * The page a figure was read on (plan 2.3). Agents propose it, a data feed
 * writes its own, and `scripts/settle-evidence.ts` opens a new one before it
 * is kept. Absent = the site says the source is not linked.
 */
const FigureUrlSchema = RequiredUrlSchema.optional();

export const SourceSchema = z.object({
  name: z.string(),
  tier: TierSchema,
  url: HttpUrlSchema.optional(), // TODO: make required once existing data is backfilled
  pole: PoleSchema.optional(),
  /**
   * When the source itself was published, to the minute, from its feed or its
   * page (scripts/settle-published.ts; never from a model). A value that is
   * not a time is no value: it must not cost the event.
   */
  publishedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

// ── KPI items ──
/**
 * Longest KPI `value` the schema accepts. A KPI is a figure or a short status
 * ("12,484", "3.75–4.00%", "Signed Sep 21"); the strip renders it on one line.
 * On 2026-12-07 the corpus held values of up to 1,380 characters — dated
 * headline lists the nightly had written into `value` — so context belongs in
 * `source`, `delta` or `contestNote`, never in the value (E4-02).
 */
export const KPI_VALUE_MAX_LENGTH = 80;

export const KpiSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string().max(
    KPI_VALUE_MAX_LENGTH,
    `KPI value must be at most ${KPI_VALUE_MAX_LENGTH} characters: a figure or short status, context goes in source/delta/contestNote`,
  ),
  color: z.enum(['red', 'amber', 'blue', 'green']),
  source: z.string(),
  sourceUrl: FigureUrlSchema,
  contested: z.boolean(),
  contestNote: z.string().optional(),
  delta: z.string().optional(),
  deltaNote: z.string().optional(),
  /**
   * Structured change since the previous update (BL-024 / plan E7). `delta`
   * above stays the free-text display string for backwards compatibility;
   * this one feeds the activity index and the arrow/period rendering.
   */
  deltaDetail: z.object({
    value: z.number(),
    direction: z.enum(['up', 'down', 'flat']),
    /** Human period the change covers, e.g. "24h", "7d", "since Sep 1". */
    period: z.string(),
  }).optional(),
  trend: z.enum(['up', 'down', 'stable']).optional(),
  lastUpdated: z.string().optional(),
  /**
   * Marks a KPI whose value is pure calendar arithmetic ("Days of Conflict").
   * Pages compute the value at build time (`deriveKpis` in day-count.ts) and
   * the stored `value` is only a fallback. `from` is the tracker's
   * `startDate` or an ISO date; `mode` `dayOf` counts the start as day 1,
   * `daysSince` counts elapsed days, `yearsSince` whole years (anniversaries
   * passed): on 2026-12-24 India was 78 years independent since 1947.
   */
  dayCounter: z.object({
    from: z.union([z.literal('startDate'), z.string().regex(/^-?\d{4,7}-\d{2}-\d{2}$/)]),
    mode: z.enum(['dayOf', 'daysSince', 'yearsSince']).optional(),
  }).optional(),
  /**
   * A fixed figure of a closed period or a historical fact ("ADIZ Incursions
   * (2022)", "Displaced During 1947 Partition", "Line of Control Length"):
   * there is nothing newer to verify, so it never counts as stale
   * (kpi-freshness.ts), never shows "as of", and the KPI rotation
   * (kpi-refresh-pick.ts) never picks it. Set by a person; the rotation only
   * lists candidates (two not-found attempts in a row).
   */
  static: z.boolean().optional(),
});

// ── Provenance ──
/**
 * Who produced a piece of generated text and when. Attached to AI-written
 * fields (digest entries, heroHeadline) so the UI can label them honestly
 * instead of presenting model output as editorial copy.
 */
export const ProvenanceMethodSchema = z.enum(['llm', 'heuristic', 'human']);
export const ProvenanceSchema = z.object({
  method: ProvenanceMethodSchema,
  /** Model family or id for `llm` (e.g. "claude"); omitted for human copy. */
  model: z.string().optional(),
  /** ISO timestamp of generation. */
  generatedAt: z.string().optional(),
  /** Pipeline that wrote the value (workflow or script name). */
  pipeline: z.string().optional(),
});

// ── Media ──
export const MediaItemSchema = z.object({
  type: z.enum(['image', 'video', 'article']),
  url: HttpUrlSchema,
  caption: z.string().optional(),
  source: z.string().optional(),
  thumbnail: HttpUrlSchema.optional(),
  /** sha1 of the first 64 KB of the thumbnail body when it was fetched. */
  hash: z.string().optional(),
  /** ISO timestamp of the fetch that produced `hash`/`etag`/`contentLength`. */
  fetchedAt: z.string().optional(),
  /** Response headers observed at fetch time; compared by the nightly check. */
  etag: z.string().optional(),
  contentLength: z.number().int().nonnegative().optional(),
  /**
   * Pixel size and format of the picture (`thumbnail`, else an image item's
   * `url`) read from its first bytes by scripts/check-new-media.ts when it was
   * written. Absent = never measured. The homepage puts only a picture known
   * to be ≥ 600 px wide (or from a resizing CDN) on its large cards.
   */
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  format: z.string().optional(),
  /** Weight of the same picture as its server sent it; MAX_PICTURE_BYTES in media-utils.ts decides what a page may load. */
  bytes: z.number().int().positive().optional(),
  /**
   * Set by the nightly fingerprint check when the URL now serves a different
   * body than the one we captioned, by check-new-media.ts when the picture is
   * not a photo (a page, a logo, too small, gone), by mark-generic-media.ts
   * ("generic") and check-wikimedia-media.ts. Surfaces fall back to a
   * placeholder; nothing is deleted, and a human may drop the flag.
   */
  suspect: z.boolean().optional(),
  suspectReason: z.string().optional(),
});

// ── OSINT Enums ──

export const WeaponTypeSchema = z.enum([
  'ballistic', 'cruise', 'drone', 'drone_loitering', 'drone_ucav', 'drone_recon', 'drone_fpv', 'rocket', 'mixed', 'unknown'
]);
export const ConfidenceSchema = z.enum(['high', 'medium', 'low']);

/** Event-level editorial confidence for disclosure/institutional trackers */
export const EventConfidenceSchema = z.enum(['verified', 'official_claim', 'disputed', 'unverified']);
export const StrikeStatusSchema = z.enum(['hit', 'intercepted', 'partial', 'unknown']);

// ── Timeline ──
export const TimelineEventSchema = z.object({
  id: z.string(),
  year: z.coerce.string(),
  title: z.string(),
  type: z.string(),
  active: z.boolean().optional(),
  detail: z.string(),
  /**
   * One sentence on what the event changes and for whom (plan 3.1). Kept only
   * when `scripts/settle-why.ts` finds every figure and name of it in the
   * event or in what its tracker already says; absent = the page says nothing.
   */
  whyItMatters: z.string().optional(),
  sources: z.array(SourceSchema),
  media: z.array(MediaItemSchema).optional(),
  weaponTypes: z.array(WeaponTypeSchema).optional(),
  confidence: ConfidenceSchema.optional(),
  eventConfidence: EventConfidenceSchema.optional(),
  confidenceReason: z.string().optional(),
  lastUpdated: z.string().optional(),
  /**
   * Sourcing bar for high-impact events (E4-09): a breaking event or one that
   * reports deaths without a tier ≤ 2 source or two independent sources is
   * published as `unverified`. Computed by `src/lib/event-verification.ts`;
   * written by `scripts/mark-unverified-events.ts`, enforced on new events by
   * `scripts/lint-new-events.ts`. Absent = meets the bar or not high impact.
   */
  status: z.enum(['unverified']).optional(),
  /**
   * The happening (ontology plan ON-06, owner decision O1) this event is one
   * telling of: the same fact as events of other trackers, grouped by
   * scripts/ontology/build-happenings.ts and described in
   * ontology/happenings/{YYYY-MM}.json. Written only on events of a
   * multi-tracker happening; absent otherwise.
   */
  happening: z.string().regex(/^hp_\d{8}_[0-9a-f]{6}$/).optional(),
});

export const TimelineEraSchema = z.object({
  era: z.string(),
  events: z.array(TimelineEventSchema),
  /** Set by the loader on the era the daily files make (data.ts), never in a file. */
  daily: z.literal(true).optional(),
});

// ── Shared field schemas ──

/** HH:MM time format (0:00–23:59) */
const TimeFieldSchema = z.string().regex(
  /^([01]?\d|2[0-3]):[0-5]\d$/,
  'Invalid time format, expected HH:MM (0:00–23:59)',
);

/** Latest acceptable date: today UTC + 1 day buffer.
 *  Updates running close to midnight UTC (or sources in timezones ahead of
 *  UTC) can legitimately produce "tomorrow" dates — don't reject those. */
function maxAllowedDate(): string {
  return new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10);
}

/** ISO date format YYYY-MM-DD — rejects future dates (with a +1 day UTC buffer) */
const DateFieldSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((d) => d <= maxAllowedDate(), 'Date must not be in the future');

/** Check if a YYYY-MM-DD date string is in the future (beyond the +1 day UTC buffer). */
export function isFutureDate(dateStr: string): boolean {
  return dateStr > maxAllowedDate();
}

/** Theater coordinate: [lon, lat] — bounds are tracker-specific, validated at config level */
const TheaterCoordSchema = z.tuple([z.number(), z.number()]);

// ── Map ──
export const MapPointSchema = z.object({
  id: z.string(),
  lon: z.number(),
  lat: z.number(),
  cat: z.string(),
  label: z.string(),
  sub: z.string(),
  tier: TierSchema,
  date: DateFieldSchema,
  base: z.boolean().optional(),
  showLabel: z.boolean().optional(),
  zoneRadius: z.number().positive().optional(),
  /** Who holds a place that changed hands (its category): since when it is known, and who says so. */
  asOf: z.object({ date: DateFieldSchema, name: z.string(), url: HttpUrlSchema, tier: TierSchema }).optional(),
  lastUpdated: z.string().optional(),
});

/**
 * The line's fields, before the cross-field rule below.
 *
 * Anything that needs to relax the fields has to start from here. Under zod 3
 * `.superRefine()` returned a ZodEffects with no `.omit()`, `.extend()` or
 * `.shape`; under zod 4 it keeps the object type, but `.omit()`, `.pick()` and
 * `.partial()` throw "cannot be used on object schemas containing
 * refinements". `scripts/backfill.ts` once called
 * `MapLineSchema.omit({ lastUpdated: true })`, so the line-backfill path threw
 * as soon as a payload contained lines.
 */
export const MapLineFieldsSchema = z.object({
  id: z.string(),
  from: TheaterCoordSchema,
  to: TheaterCoordSchema,
  cat: z.string(),
  label: z.string(),
  date: DateFieldSchema,
  weaponType: WeaponTypeSchema.optional(),
  launched: z.number().int().min(0).optional(),
  intercepted: z.number().int().min(0).optional(),
  confidence: ConfidenceSchema.optional(),
  time: TimeFieldSchema.optional(),
  damage: z.string().optional(),
  casualties: z.string().optional(),
  notes: z.string().optional(),
  platform: z.string().optional(),
  status: StrikeStatusSchema.optional(),
  lastUpdated: z.string().optional(),
});

export const MapLineSchema = MapLineFieldsSchema.superRefine((line, ctx) => {
  // strike/retaliation lines require weaponType + time for build compatibility
  if (line.cat === 'strike' || line.cat === 'retaliation') {
    if (!line.weaponType) {
      ctx.addIssue({ code: 'custom', path: ['weaponType'], message: 'weaponType is required for strike/retaliation lines' });
    }
    if (!line.time) {
      ctx.addIssue({ code: 'custom', path: ['time'], message: 'time is required for strike/retaliation lines' });
    }
  }
});

// ── Military strike items ──
export const StrikeItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  detail: z.string(),
  icon: z.enum(['target', 'retaliation', 'asset', 'casualty']),
  time: z.string(),
  tier: TierSchema,
  lastUpdated: z.string().optional(),
});

// ── Assets ──
export const AssetSchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  detail: z.string(),
  lastUpdated: z.string().optional(),
});

// ── Casualties ──
export const CasualtyRowSchema = z.object({
  id: z.string(),
  category: z.string(),
  killed: z.string(),
  injured: z.string(),
  source: z.string(),
  sourceUrl: FigureUrlSchema,
  tier: z.union([TierSchema, z.literal('all')]),
  contested: z.enum(['yes', 'no', 'evolving', 'heavily', 'partial']),
  note: z.string(),
  lastUpdated: z.string().optional(),
  /** The toll of something that ended ("Bogotazo, April 1948"): it does not age (figures.ts). */
  static: z.boolean().optional(),
});

// ── Evidence ──
/**
 * Where a quotation or a series was read (plan 0.2, 2026-12-22). Until then
 * the schema had no place for it: 3,177 quotations, none with a source. Agents
 * propose one; `scripts/settle-evidence.ts` opens the page and keeps it only
 * when the page says it. `src/lib/evidence.ts` shows nothing without it.
 */
const PastDaySchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && Date.parse(`${d}T00:00:00Z`) <= Date.now() + 86_400_000, { message: 'must be a real day, not in the future' });
export const EvidenceSourceSchema = z.object({
  name: z.string().min(1),
  url: RequiredUrlSchema,
  tier: TierSchema,
});
/** The page a quotation is printed on, and the day the words were said or published. */
export const QuoteSourceSchema = EvidenceSourceSchema.extend({ date: PastDaySchema });
// ── Dates ahead (plan 4.2) ──
/**
 * `data/upcoming.json`: what is due, with the page that says so. Events cannot
 * carry a future date, so what comes next had no place in the data.
 * `date` is a day, or a month when nobody has said the day. A row leaves the
 * file when its day passes (scripts/settle-upcoming.ts): what happened is then
 * an event.
 */
const FutureDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((d) => { const t = Date.parse(`${d}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; }, { message: 'must be a real day' });
export const UPCOMING_TITLE_MAX = 140;
export const UpcomingSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be kebab-case').max(90),
  date: z.union([FutureDaySchema, z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, 'must be YYYY-MM-DD or YYYY-MM')]),
  /** Last day of something that lasts. */
  until: FutureDaySchema.optional(),
  /** One line saying what is due, without the date. */
  title: z.string().min(12).max(UPCOMING_TITLE_MAX),
  titleEs: z.string().min(12).max(UPCOMING_TITLE_MAX + 30).optional(),
  /** Announced, but it can still move or fall through. */
  tentative: z.boolean().optional(),
  /** The tracker's event that announced it. */
  eventId: z.string().optional(),
  sources: z.array(EvidenceSourceSchema).min(1),
}).refine((r) => !r.until || (r.date.length === 10 && r.until > r.date), { message: 'until must be a later day than date', path: ['until'] });

/** Dated values, oldest first: "2026", "2026-12" or "2026-12-22". */
export const SeriesSchema = z.array(z.object({
  date: z.string().regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/, 'must be YYYY, YYYY-MM or YYYY-MM-DD'),
  value: z.number(),
})).min(2).refine((s) => s.every((p, i) => i === 0 || s[i - 1].date < p.date), { message: 'dates must be distinct and oldest first' });

// ── Economic ──
export const EconItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
  change: z.string(),
  direction: z.enum(['up', 'down']),
  /** Undated points from before 2026-12-22, never drawn: 193 of 1,172 did not hold their own card's figure. */
  sparkData: z.array(z.number()).min(2).optional(),
  /** The curve the card draws, with `seriesSource`. */
  series: SeriesSchema.optional(),
  seriesSource: EvidenceSourceSchema.optional(),
  color: z.string(),
  source: z.string(),
  sourceUrl: FigureUrlSchema,
  lastUpdated: z.string().optional(),
});

// ── Claims ──
/**
 * Epistemic status of a contested claim. Missing = `contested` (legacy data
 * predates the field and every existing row is, by construction, a dispute).
 */
export const ClaimStatusSchema = z.enum(['confirmed', 'contested', 'resolved', 'unsupported', 'unverifiable', 'retracted']);
export const ClaimSchema = z.object({
  id: z.string(),
  question: z.string(),
  sideA: z.object({ label: z.string(), text: z.string() }),
  sideB: z.object({ label: z.string(), text: z.string() }),
  resolution: z.string(),
  /** Pages that state the positions. Without any, the site says so. */
  sources: z.array(EvidenceSourceSchema).optional(),
  status: ClaimStatusSchema.optional(),
  lastUpdated: z.string().optional(),
});

// ── Political ──
export const PolItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** An office and its years, ≤ ROLE_MAX characters; never a news log (src/lib/ontology/offices.ts). */
  role: z.string(),
  /** What matters of the person in this topic, ≤ NOTE_MAX characters. */
  note: z.string().optional(),
  /** Only on a changed role: the page that reports the change of office. The nightly checks it, updates the register and removes it. */
  roleSource: z.object({ name: z.string(), url: z.string(), date: z.string() }).optional(),
  avatar: z.string(),
  initial: z.string(),
  /** Literal words, in the language of the page. Shown only with `quoteSource`. */
  quote: z.string().optional(),
  quoteSource: QuoteSourceSchema.optional(),
  lastUpdated: z.string().optional(),
});

// ── Meta ──
export const MetaSchema = z.object({
  operationName: z.string(),
  dayCount: z.number(),
  dateline: z.string(),
  heroHeadline: z.string(),
  heroSubtitle: z.string(),
  footerNote: z.string(),
  lastUpdated: z.string(),
  breaking: z.boolean().optional(),
  /** Provenance of heroHeadline/heroSubtitle. */
  provenance: ProvenanceSchema.optional(),
});

// ── Digest (RSS feed items) ──
export const DigestEntrySchema = z.object({
  date: z.string(),
  title: z.string(),
  summary: z.string(),
  sectionsUpdated: z.array(z.string()).optional(),
  source: z.enum(['daily', 'breaking', 'seed', 'freshness']).optional().default('daily'),
  provenance: ProvenanceSchema.optional(),
  /** Events the update wrote (breaking digests since 2026-12); the Telegram post links the first one's page. */
  eventIds: z.array(z.string()).optional(),
  /** Every event the breaking updates of the same day wrote: this digest replaced theirs (rss/breaking.xml). */
  dayEventIds: z.array(z.string()).optional(),
  /** One-sentence Spanish summary of a breaking digest, for the Spanish Telegram channel (2026-12-15). */
  summaryEs: z.string().optional(),
});

// ── Ingestion Metrics ──
export const MetricsValidationErrorSchema = z.object({
  tracker: z.string(),
  file: z.string(),
  field: z.string(),
  message: z.string(),
});

export const MetricsInventorySchema = z.object({
  kpis: z.number(),
  timeline: z.number(),
  mapPoints: z.number(),
  mapLines: z.number(),
  claims: z.number(),
  political: z.number(),
  casualties: z.number(),
  events: z.number(),
});

export const MetricsRunSchema = z.object({
  timestamp: z.string(),
  /** `degraded`: the run committed data, but only after the fix agent repaired schema errors. */
  status: z.enum(['success', 'failure', 'degraded']),
  trigger: z.enum(['schedule', 'workflow_dispatch']),
  trackersResolved: z.array(z.string()),
  /** Trackers left as they were because a file of theirs did not pass (scripts/ci/hold-broken-trackers.ts). */
  heldTrackers: z.array(z.string()).optional(),
  validation: z.object({
    jsonValid: z.boolean(),
    schemaValid: z.boolean(),
    errors: z.array(MetricsValidationErrorSchema),
    fixAgentInvoked: z.boolean().optional(),
    fixAgentResult: z.enum(['success', 'failure']).optional(),
    errorsBeforeFix: z.number().optional(),
    errorsAfterFix: z.number().optional(),
  }),
  inventory: z.record(z.string(), MetricsInventorySchema),
  /** What the nightly agents did, from scripts/nightly-run-report.ts (AI-02 / R6). */
  research: z.object({
    trackers: z.number(),
    reportsMissing: z.number(),
    medianSearches: z.number().nullable(),
    medianFetches: z.number().nullable(),
    eventsAdded: z.number(),
    kpisUpdated: z.number(),
    quietLive: z.number(),
    liveTrackers: z.number(),
  }).optional(),
  /**
   * New events that retell a fact another tracker already has (ontology
   * plan ON-07, target < 2 %): scripts/lint-new-events.ts --ingest-out, from
   * scripts/ontology/ingest-duplicates.ts. Nightly and hourly runs.
   */
  ingest: z.object({
    newEvents: z.number(),
    duplicates: z.number(),
    titleOnly: z.number().optional(),
    linked: z.number(),
    sharedArticle: z.number(),
    duplicateShare: z.number(),
    sharedArticleShare: z.number(),
    examples: z.array(z.object({ event: z.string(), other: z.string(), rule: z.string() })).optional(),
  }).optional(),
  /**
   * Hourly act runs: which of the item's sources scripts/ci/prefetch-sources.ts
   * could read (2026-12-20). The nightly retries the failed ones for the
   * tracker (scripts/prompts/source-reading.ts).
   */
  sourceFetch: z.array(z.object({
    url: z.string(),
    kind: z.string(),
    ok: z.boolean(),
    status: z.number().optional(),
    error: z.string().optional(),
  })).optional(),
});

export const MetricsIndexEntrySchema = z.object({
  file: z.string(),
  timestamp: z.string(),
  status: z.enum(['success', 'failure', 'degraded']),
  trackerCount: z.number(),
  errorCount: z.number(),
  pipeline: z.enum(['nightly', 'hourly', 'seed', 'init']).optional().default('nightly'),
});

// ── Social engagement (public/_metrics/social-engagement.json) ──
// Written daily by scripts/metrics/social-engagement.ts (metrics-daily.yml):
// how each kind of post does per channel and ISO week. Engagement counts are
// null where the channel does not expose them (Telegram gives a bot no
// per-message stats), never 0.
export const SocialChannelSchema = z.enum(['bluesky', 'telegram']);

export const SocialEngagementRowSchema = z.object({
  channel: SocialChannelSchema,
  /** Post kind: a social-queue type (breaking, digest, contested, thread…),
   *  alert, video_daily, video_brief, video_deepdive, video_progress, video, tracker_update, reply, other. */
  kind: z.string().min(1),
  /** ISO week, e.g. "2026-W50". */
  week: z.string().regex(/^\d{4}-W\d{2}$/),
  posts: z.number().int().nonnegative(),
  likes: z.number().int().nonnegative().nullable(),
  reposts: z.number().int().nonnegative().nullable(),
  replies: z.number().int().nonnegative().nullable(),
  quotes: z.number().int().nonnegative().nullable(),
  /** likes + reposts + replies + quotes; null where not measurable. */
  interactions: z.number().int().nonnegative().nullable(),
  interactionsPerPost: z.number().nonnegative().nullable(),
  /** Posts per declared language ("none" when the post declares none). */
  langs: z.record(z.string(), z.number().int().nonnegative()),
  /** PostHog pageviews carrying this utm_source/utm_medium that week; null when PostHog is not configured. */
  utmClicks: z.number().int().nonnegative().nullable(),
});

export const SocialPostRefSchema = z.object({
  kind: z.string(),
  url: z.string(),
  text: z.string(),
  createdAt: z.string(),
  interactions: z.number().int().nonnegative(),
});

/**
 * One ISO week of a channel, all kinds together, for the history charts.
 * null = not measured that week (no send record yet, PostHog not collecting,
 * or, for Telegram interactions, nothing a bot can read) — never 0.
 */
export const SocialWeekTotalsSchema = z.object({
  week: z.string().regex(/^\d{4}-W\d{2}$/),
  /** Monday of the week, UTC. */
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  bluesky: z.object({ posts: z.number().int().nonnegative(), interactions: z.number().int().nonnegative(), clicks: z.number().int().nonnegative().nullable() }).nullable(),
  telegram: z.object({ posts: z.number().int().nonnegative(), clicks: z.number().int().nonnegative().nullable() }).nullable(),
});

export const SocialEngagementFileSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string(),
  /** First day (UTC, a Monday) of the window measured this run. */
  windowStart: z.string(),
  followers: z.object({
    bluesky: z.number().int().nonnegative().nullable(),
    telegram: z.number().int().nonnegative().nullable(),
  }),
  /** Per source: "ok" or why it is null / missing today. */
  sources: z.record(z.string(), z.string()),
  /** "channel/kind" → first day its send record covers; earlier weeks are "not recorded", not 0. */
  coverageStart: z.record(z.string(), z.string()),
  rows: z.array(SocialEngagementRowSchema),
  /** Best and worst Bluesky post of each week by interactions. */
  highlights: z.array(z.object({
    channel: SocialChannelSchema,
    week: z.string().regex(/^\d{4}-W\d{2}$/),
    best: SocialPostRefSchema.nullable(),
    worst: SocialPostRefSchema.nullable(),
    /** Posts tied at the worst post's interaction count. */
    worstTies: z.number().int().nonnegative(),
  })),
  /** Weekly totals per channel since the account's first post; never pruned (rows and highlights are). */
  history: z.array(SocialWeekTotalsSchema).optional(),
  notes: z.array(z.string()),
});

// ── Inferred types ──
export type SocialEngagementRow = z.infer<typeof SocialEngagementRowSchema>;
export type SocialWeekTotals = z.infer<typeof SocialWeekTotalsSchema>;
export type SocialPostRef = z.infer<typeof SocialPostRefSchema>;
export type SocialEngagementFile = z.infer<typeof SocialEngagementFileSchema>;
export type MediaItem = z.infer<typeof MediaItemSchema>;
export type Provenance = z.infer<typeof ProvenanceSchema>;
export type ProvenanceMethod = z.infer<typeof ProvenanceMethodSchema>;
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type UpcomingItem = z.infer<typeof UpcomingSchema>;
export type KpiItem = z.infer<typeof KpiSchema>;
export type TimelineEvent = z.infer<typeof TimelineEventSchema>;
export type TimelineEra = z.infer<typeof TimelineEraSchema>;
export type MapPoint = z.infer<typeof MapPointSchema>;
export type MapLine = z.infer<typeof MapLineSchema>;
export type StrikeItem = z.infer<typeof StrikeItemSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export type CasualtyRow = z.infer<typeof CasualtyRowSchema>;
export type EconItem = z.infer<typeof EconItemSchema>;
export type Claim = z.infer<typeof ClaimSchema>;
export type PolItem = z.infer<typeof PolItemSchema>;
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;
export type QuoteSource = z.infer<typeof QuoteSourceSchema>;
export type Meta = z.infer<typeof MetaSchema>;
export type WeaponType = z.infer<typeof WeaponTypeSchema>;
export type Confidence = z.infer<typeof ConfidenceSchema>;
export type EventConfidence = z.infer<typeof EventConfidenceSchema>;
export type StrikeStatus = z.infer<typeof StrikeStatusSchema>;
export type DigestEntry = z.infer<typeof DigestEntrySchema>;
export type MetricsValidationError = z.infer<typeof MetricsValidationErrorSchema>;
export type MetricsInventory = z.infer<typeof MetricsInventorySchema>;
export type MetricsRun = z.infer<typeof MetricsRunSchema>;
export type MetricsIndexEntry = z.infer<typeof MetricsIndexEntrySchema>;

// ── Mission Trajectory ──

export const MissionPhaseSchema = z.object({
  id: z.string(),
  label: z.string(),
  start: z.string(),
  end: z.string(),
});

export const MissionCrewSchema = z.object({
  name: z.string(),
  role: z.string(),
});

export const MissionWaypointSchema = z.object({
  t: z.string(),
  x: z.number(), y: z.number(), z: z.number(),
  vx: z.number(), vy: z.number(), vz: z.number(),
});

const MissionSiteSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  sourceUrl: z.string().optional(),
});

export const MissionTrajectorySchema = z.object({
  vehicle: z.string(),
  crew: z.array(MissionCrewSchema),
  launchTime: z.string(),
  splashdownTime: z.string(),
  /** Where it took off and came down: the positions file covers neither. */
  launchSite: MissionSiteSchema.optional(),
  landingSite: MissionSiteSchema.optional(),
  phases: z.array(MissionPhaseSchema).min(1),
  waypoints: z.array(MissionWaypointSchema).min(2),
});

export type MissionPhase = z.infer<typeof MissionPhaseSchema>;
export type MissionCrew = z.infer<typeof MissionCrewSchema>;
export type MissionWaypoint = z.infer<typeof MissionWaypointSchema>;
export type MissionTrajectory = z.infer<typeof MissionTrajectorySchema>;
