/**
 * ontology/schemas.ts — Zod schemas for the files under `ontology/`
 * (plan docs/specs/2026-12-ontologia-trackers-eventos.md, §4–§5).
 *
 * Entities are identified by their Wikidata QID (owner decision O2);
 * `x_{slug}` is reserved for things Wikidata does not have. Catalog files
 * are split by kind (`ontology/entities/{kind}.json`) so bot diffs stay
 * small (O6: JSON in the repo, indexed at build time). Pure: no I/O.
 */
import { z } from 'zod';

export const ENTITY_LANGS = ['en', 'es', 'fr', 'pt'] as const;
export type EntityLang = (typeof ENTITY_LANGS)[number];

export const QID_RE = /^Q[1-9]\d*$/;
export const LOCAL_ID_RE = /^x_[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const QidSchema = z.string().regex(QID_RE, 'not a Wikidata QID');
export const EntityIdSchema = z.string().refine((s) => QID_RE.test(s) || LOCAL_ID_RE.test(s), 'entity id must be a QID (Q…) or x_{slug}');

/** What an entity is. `state` = a country (sovereign or not) with an ISO code. */
export const EntityKindSchema = z.enum(['state', 'person', 'organization', 'armed_group', 'place', 'concept']);
export type EntityKind = z.infer<typeof EntityKindSchema>;

/** File name of each kind's catalog under ontology/entities/. */
export const ENTITY_FILE: Record<EntityKind, string> = {
  state: 'states.json',
  person: 'persons.json',
  organization: 'organizations.json',
  armed_group: 'armed-groups.json',
  place: 'places.json',
  concept: 'concepts.json',
};

const nonEmpty = z.string().trim().min(1);

export const LabelsSchema = z.object({
  en: nonEmpty,
  es: nonEmpty.optional(),
  fr: nonEmpty.optional(),
  pt: nonEmpty.optional(),
});

export const AliasesSchema = z.object({
  en: z.array(nonEmpty).optional(),
  es: z.array(nonEmpty).optional(),
  fr: z.array(nonEmpty).optional(),
  pt: z.array(nonEmpty).optional(),
});

/** Why an actor is in the catalog: the corpus term that selected it. */
export const CorpusEvidenceSchema = z.object({
  term: nonEmpty,
  events: z.number().int().positive(),
  trackers: z.number().int().positive(),
});

export const EntitySchema = z
  .object({
    id: EntityIdSchema,
    kind: EntityKindSchema,
    labels: LabelsSchema,
    aliases: AliasesSchema.default({}),
    /** Demonyms / adjectives (P1549 for states): "Iranian", "iraní"… */
    demonyms: AliasesSchema.optional(),
    description: z.string().optional(),
    /** Wikidata's own Spanish description, when it has one. */
    descriptionEs: z.string().optional(),
    /** ISO 3166-1 alpha-2, states only. */
    iso2: z.string().regex(/^[A-Z]{2}$/).optional(),
    /** Wikidata P31 (instance of) values used to classify the entity. */
    instanceOf: z.array(QidSchema).optional(),
    /** Country QIDs (P17 for organisations and places, P27 for people). */
    countries: z.array(QidSchema).optional(),
    coords: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).optional(),
    /** Wikipedia/Wikimedia sitelink count when fetched: a rough prominence signal. */
    sitelinks: z.number().int().nonnegative().optional(),
    corpus: CorpusEvidenceSchema.optional(),
  })
  .superRefine((e, ctx) => {
    if (e.kind === 'state' && !e.iso2) ctx.addIssue({ code: 'custom', path: ['iso2'], message: 'a state needs its ISO 3166-1 alpha-2 code' });
    if (e.kind !== 'state' && e.iso2) ctx.addIssue({ code: 'custom', path: ['iso2'], message: 'iso2 is for states only' });
  });
export type Entity = z.infer<typeof EntitySchema>;

export const CatalogProvenanceSchema = z.object({
  method: z.enum(['wikidata-sparql', 'curated']),
  /** Endpoint or document the data came from. */
  source: nonEmpty,
  /** How the entities were selected, in one paragraph. */
  selection: nonEmpty,
  fetchedAt: z.iso.datetime(),
  script: nonEmpty,
});

export const EntityFileSchema = z
  .object({
    version: z.literal(1),
    kind: EntityKindSchema,
    provenance: CatalogProvenanceSchema,
    entities: z.array(EntitySchema),
  })
  .superRefine((f, ctx) => {
    const seen = new Set<string>();
    f.entities.forEach((e, i) => {
      if (e.kind !== f.kind) ctx.addIssue({ code: 'custom', path: ['entities', i, 'kind'], message: `entity ${e.id} is ${e.kind} in the ${f.kind} file` });
      if (seen.has(e.id)) ctx.addIssue({ code: 'custom', path: ['entities', i, 'id'], message: `duplicate entity ${e.id}` });
      seen.add(e.id);
    });
  });
export type EntityFile = z.infer<typeof EntityFileSchema>;

/**
 * ontology/entities/discovered.json — entities the daily candidate queue
 * added (scripts/ontology/discover-entities.ts): names the extractor kept
 * meeting in events that Wikidata matched with confidence. Any kind but
 * `state`; one writer (that script); every addition is also in
 * ontology/candidates/audit.json. ontology/entities/overrides.json still
 * rejects an id or a term for good.
 */
export const DISCOVERED_ENTITY_FILE = 'discovered.json';

export const DiscoveredEntitySchema = z.intersection(
  EntitySchema,
  z.object({
    /** Day the entity was added (YYYY-MM-DD). */
    addedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** The candidate term that led to it, with its evidence (also `corpus`). */
    corpus: CorpusEvidenceSchema,
  }),
);
export type DiscoveredEntity = z.infer<typeof DiscoveredEntitySchema>;

export const DiscoveredEntityFileSchema = z
  .object({
    version: z.literal(1),
    method: nonEmpty,
    entities: z.array(DiscoveredEntitySchema),
  })
  .superRefine((f, ctx) => {
    const seen = new Set<string>();
    f.entities.forEach((e, i) => {
      if (e.kind === 'state') ctx.addIssue({ code: 'custom', path: ['entities', i, 'kind'], message: 'states come from the ISO query, never from discovery' });
      if (seen.has(e.id)) ctx.addIssue({ code: 'custom', path: ['entities', i, 'id'], message: `duplicate entity ${e.id}` });
      seen.add(e.id);
    });
  });
export type DiscoveredEntityFile = z.infer<typeof DiscoveredEntityFileSchema>;

/**
 * Validate a whole catalog (every kind file): ids unique across files and
 * every state's ISO code unique. Returns the problems, empty when valid.
 */
export function catalogProblems(files: unknown[]): string[] {
  const problems: string[] = [];
  const ids = new Map<string, string>();
  const isos = new Map<string, string>();
  for (const raw of files) {
    const parsed = EntityFileSchema.safeParse(raw);
    if (!parsed.success) {
      const kind = (raw as { kind?: string })?.kind ?? '?';
      for (const i of parsed.error.issues.slice(0, 20)) problems.push(`${kind}: ${i.path.join('.')} ${i.message}`);
      continue;
    }
    for (const e of parsed.data.entities) {
      const prev = ids.get(e.id);
      if (prev) problems.push(`${e.id} is in both ${prev} and ${parsed.data.kind}`);
      ids.set(e.id, parsed.data.kind);
      if (e.iso2) {
        const other = isos.get(e.iso2);
        if (other) problems.push(`ISO ${e.iso2} is used by ${other} and ${e.id}`);
        isos.set(e.iso2, e.id);
      }
    }
  }
  return problems;
}

// ── Event → entity references (ON-05) ──

/**
 * Where an event happened, from the gazetteer (src/lib/gazetteer.ts):
 * the place name, its coordinates and kind, and the catalog entity when the
 * place is one.
 */
export const EventPlaceSchema = z.object({
  name: nonEmpty,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  kind: z.enum(['point', 'center', 'country']),
  id: EntityIdSchema.optional(),
});

export const EventEntitiesSchema = z.object({
  /** Catalog entities the event names, in order of first mention (title first). */
  entities: z.array(EntityIdSchema),
  /** The entity that opens the title, read as the one acting ("Iran Submits…"). */
  agent: EntityIdSchema.optional(),
  place: EventPlaceSchema.optional(),
});
export type EventEntities = z.infer<typeof EventEntitiesSchema>;

/**
 * ontology/event-entities/{tracker}.json — written by
 * scripts/ontology/extract-entities.ts. The references live beside the
 * events instead of inside the ~20k bot-edited event files (see the spec,
 * §6.2 step 4), keyed by the event's id within its tracker.
 */
export const EventEntitiesFileSchema = z
  .object({
    version: z.literal(1),
    tracker: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    /** `fetchedAt` of the catalog the references were extracted with. */
    catalog: z.string(),
    events: z.record(z.string(), EventEntitiesSchema),
  })
  .superRefine((f, ctx) => {
    for (const [id, ev] of Object.entries(f.events)) {
      if (new Set(ev.entities).size !== ev.entities.length) ctx.addIssue({ code: 'custom', path: ['events', id, 'entities'], message: 'duplicate entity' });
      if (ev.agent && !ev.entities.includes(ev.agent)) ctx.addIssue({ code: 'custom', path: ['events', id, 'agent'], message: 'agent is not among the entities' });
    }
  });
export type EventEntitiesFile = z.infer<typeof EventEntitiesFileSchema>;

// ── Happenings (ON-06) ──

export const HAPPENING_ID_RE = /^hp_\d{8}_[0-9a-f]{6}$/;
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * A fact in the world, told by events of several trackers (§4, class
 * "Suceso"). Each member event carries `happening: id`.
 */
export const HappeningSchema = z
  .object({
    id: z.string().regex(HAPPENING_ID_RE),
    /** The earliest member's date. */
    date: IsoDate,
    /** The title of the member with the best-tier source. */
    title: nonEmpty,
    members: z
      .array(z.object({ tracker: z.string().min(1), event: z.string().min(1), date: IsoDate, title: z.string() }))
      .min(2),
    /** Union of the members' sources, best tier first. */
    sources: z.array(z.object({ url: z.string(), name: z.string().optional(), tier: z.number().int().min(1).max(4).optional() })),
    /**
     * Normalised article keys that paired the members. Empty for a group of
     * two mutually related trackers whose titles agree without a shared
     * article (scripts/ontology/lib/happenings.ts `titleOnlyPairs`).
     */
    articles: z.array(z.string()),
  })
  .superRefine((h, ctx) => {
    const trackers = h.members.map((m) => m.tracker);
    if (new Set(trackers).size !== trackers.length) ctx.addIssue({ code: 'custom', path: ['members'], message: 'two members from one tracker' });
    if (h.id.slice(3, 11) !== h.date.replace(/-/g, '')) ctx.addIssue({ code: 'custom', path: ['id'], message: 'id date is not the happening date' });
  });
export type Happening = z.infer<typeof HappeningSchema>;

/** ontology/happenings/{YYYY-MM}.json */
export const HappeningFileSchema = z
  .object({
    version: z.literal(1),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    happenings: z.array(HappeningSchema),
  })
  .superRefine((f, ctx) => {
    f.happenings.forEach((h, i) => {
      if (!h.date.startsWith(f.month)) ctx.addIssue({ code: 'custom', path: ['happenings', i, 'date'], message: `not in ${f.month}` });
    });
  });

// ── Relations between events (ON-12) ──

const RelationEndSchema = z.object({
  tracker: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  event: z.string().min(1),
  date: IsoDate,
  title: z.string(),
});

/**
 * "from {type} to" (src/lib/ontology/relations.ts): `causes` — from led to
 * to, from is the earlier; `respondsTo` — from reacts to to, from is the later.
 */
export const EventRelationSchema = z
  .object({
    type: z.enum(['causes', 'respondsTo']),
    from: RelationEndSchema,
    to: RelationEndSchema,
    source: z.enum(['title', 'detail', 'title-cross']),
    rule: z.enum(['response-cue', 'consequence-cue']),
    cue: nonEmpty,
    clause: nonEmpty,
    score: z.number().min(0).max(1),
    common: z.array(z.string()).min(1),
    days: z.number().int().min(0),
  })
  .superRefine((r, ctx) => {
    const [earlier, later] = r.type === 'causes' ? [r.from, r.to] : [r.to, r.from];
    if (earlier.date > later.date) ctx.addIssue({ code: 'custom', path: ['type'], message: `${r.type}: the earlier end is dated after the later one` });
    if (r.from.tracker === r.to.tracker && r.from.event === r.to.event) ctx.addIssue({ code: 'custom', path: ['to'], message: 'an event cannot relate to itself' });
    if ((r.source === 'title-cross') !== (r.from.tracker !== r.to.tracker)) ctx.addIssue({ code: 'custom', path: ['source'], message: 'title-cross is for, and only for, ends in two trackers' });
  });
export type EventRelationRecord = z.infer<typeof EventRelationSchema>;

/** ontology/relations/{YYYY-MM}.json — by the month of the later event. */
export const RelationFileSchema = z
  .object({
    version: z.literal(1),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    relations: z.array(EventRelationSchema),
  })
  .superRefine((f, ctx) => {
    const seen = new Set<string>();
    f.relations.forEach((r, i) => {
      const later = r.type === 'causes' ? r.to : r.from;
      if (!later.date.startsWith(f.month)) ctx.addIssue({ code: 'custom', path: ['relations', i], message: `later event not in ${f.month}` });
      const k = `${r.type}|${r.from.tracker}/${r.from.event}|${r.to.tracker}/${r.to.event}`;
      if (seen.has(k)) ctx.addIssue({ code: 'custom', path: ['relations', i], message: `duplicate relation ${k}` });
      seen.add(k);
    });
  });
