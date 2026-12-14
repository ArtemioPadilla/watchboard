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
