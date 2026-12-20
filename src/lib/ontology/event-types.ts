/**
 * Event-type vocabulary (ON-01, decision O3).
 *
 * Every event keeps the free text the model wrote in `type` (302+ distinct
 * values: `diplomatic`, `diplomacy`, `negotiation`…). This module maps that
 * text onto a fixed vocabulary of ~20 types aligned with PLOVER where PLOVER
 * has a code, through the `aliases` table in `ontology/event-types.json`.
 * No event file is rewritten: `typeId` is derived at build time.
 *
 * Two levels: a type id is either a type (`diplomacy.talks`) or, for a raw
 * text too broad for any one type of its group, the group itself
 * (`diplomatic` → `diplomacy`). `other` is the catch-all at both levels.
 *
 * The aliases are written by `scripts/ontology/map-event-types.ts` (one
 * decision-model question per raw type; audit in
 * `ontology/event-types-audit.json`). A raw type with no alias yet resolves to
 * `undefined` from `typeIdFor` — `resolveTypeId` turns that into `other` for
 * surfaces that always need a value, and `event-lint.ts` flags it so the next
 * mapping run picks it up.
 */
import { z } from 'zod';
import vocabularyJson from '../../../ontology/event-types.json';

export const OTHER_TYPE_ID = 'other';
export const EVENT_TYPE_LOCALES = ['en', 'es', 'fr', 'pt'] as const;
export type EventTypeLocale = (typeof EVENT_TYPE_LOCALES)[number];

const LabelSchema = z.object({
  en: z.string().min(1),
  es: z.string().min(1),
  fr: z.string().min(1),
  pt: z.string().min(1),
});

/** `group.name` (two levels) or the bare catch-all `other`. */
const TYPE_ID_RE = /^(?:[a-z]+\.[a-z]+|other)$/;

export const EventTypeGroupSchema = z.object({
  id: z.string().regex(/^[a-z]+$/),
  label: LabelSchema,
  definition: z.string().min(10),
});

export const EventTypeSchema = z.object({
  id: z.string().regex(TYPE_ID_RE),
  group: z.string().regex(/^[a-z]+$/),
  /** PLOVER event-type codes this type corresponds to; empty where PLOVER has none (science, culture…). */
  plover: z.array(z.string().regex(/^[A-Z]+$/)),
  label: LabelSchema,
  definition: z.string().min(20),
});

export const EventTypesFileSchema = z
  .object({
    version: z.literal(1),
    description: z.string(),
    groups: z.array(EventTypeGroupSchema).min(1),
    types: z.array(EventTypeSchema).min(2),
    /** normalised raw `type` text → type id */
    aliases: z.record(z.string(), z.string()),
  })
  .superRefine((file, ctx) => {
    const groups = new Set(file.groups.map((g) => g.id));
    const ids = new Set<string>();
    for (const t of file.types) {
      if (ids.has(t.id)) ctx.addIssue({ code: 'custom', message: `duplicate type id ${t.id}` });
      ids.add(t.id);
      if (!groups.has(t.group)) ctx.addIssue({ code: 'custom', message: `type ${t.id} has unknown group ${t.group}` });
      if (t.id !== OTHER_TYPE_ID && !t.id.startsWith(`${t.group}.`)) {
        ctx.addIssue({ code: 'custom', message: `type ${t.id} is not under its group ${t.group}` });
      }
    }
    if (!ids.has(OTHER_TYPE_ID)) ctx.addIssue({ code: 'custom', message: 'the catch-all type "other" is missing' });
    for (const [raw, id] of Object.entries(file.aliases)) {
      if (!ids.has(id) && !groups.has(id)) ctx.addIssue({ code: 'custom', message: `alias "${raw}" points at unknown type ${id}` });
      if (normalizeRawType(raw) !== raw) {
        ctx.addIssue({ code: 'custom', message: `alias key "${raw}" is not normalised (expected "${normalizeRawType(raw)}")` });
      }
    }
  });

export type EventType = z.infer<typeof EventTypeSchema>;
export type EventTypeGroup = z.infer<typeof EventTypeGroupSchema>;
export type EventTypesFile = z.infer<typeof EventTypesFileSchema>;

/** Lowercase, trimmed, inner whitespace collapsed: the form alias keys are stored in. */
export function normalizeRawType(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Parsed once at module load: a malformed vocabulary fails the build, not a page. */
export const EVENT_TYPES: EventTypesFile = EventTypesFileSchema.parse(vocabularyJson);

/**
 * Types and groups by id. A group is presented as a type of its own (group =
 * itself, no PLOVER code) so callers need not tell the two levels apart.
 */
const byId = (file: EventTypesFile): Map<string, EventType> => {
  const m = new Map<string, EventType>();
  for (const g of file.groups) m.set(g.id, { id: g.id, group: g.id, plover: [], label: g.label, definition: g.definition });
  for (const t of file.types) m.set(t.id, t);
  return m;
};
const DEFAULT_BY_ID = byId(EVENT_TYPES);

/** Every id an alias may point at: the types and the groups. */
export function validTypeIds(vocabulary: EventTypesFile = EVENT_TYPES): Set<string> {
  return new Set((vocabulary === EVENT_TYPES ? DEFAULT_BY_ID : byId(vocabulary)).keys());
}

/**
 * The vocabulary id for a raw event `type`, or `undefined` when the text has
 * no alias yet. Case- and whitespace-insensitive. A raw type that already is
 * a type id (`diplomacy.talks`, `other`) maps to itself; a bare group name
 * (`diplomacy`) is ordinary raw text and goes through `aliases` like any other.
 */
export function typeIdFor(rawType: unknown, vocabulary: EventTypesFile = EVENT_TYPES): string | undefined {
  if (typeof rawType !== 'string') return undefined;
  const key = normalizeRawType(rawType);
  if (!key) return undefined;
  // Own keys only: a raw type such as "constructor" must not hit Object.prototype.
  if (Object.hasOwn(vocabulary.aliases, key)) return vocabulary.aliases[key];
  return vocabulary.types.some((t) => t.id === key) ? key : undefined;
}

/** Like `typeIdFor`, but an unmapped or missing type is `other`. */
export function resolveTypeId(rawType: unknown, vocabulary: EventTypesFile = EVENT_TYPES): string {
  return typeIdFor(rawType, vocabulary) ?? OTHER_TYPE_ID;
}

export function getEventType(id: string, vocabulary: EventTypesFile = EVENT_TYPES): EventType | undefined {
  return (vocabulary === EVENT_TYPES ? DEFAULT_BY_ID : byId(vocabulary)).get(id);
}

function pickLocale(locale: string | undefined): EventTypeLocale {
  return (EVENT_TYPE_LOCALES as readonly string[]).includes(locale ?? '') ? (locale as EventTypeLocale) : 'en';
}

/** Label of a vocabulary type in a locale (English fallback); the id itself for an unknown id. */
export function eventTypeLabel(id: string, locale?: string, vocabulary: EventTypesFile = EVENT_TYPES): string {
  const t = getEventType(id, vocabulary);
  return t ? t.label[pickLocale(locale)] : id;
}

/** Group id ("conflict", "science"…) of an event's raw `type`; `other` when unmapped. */
export function eventTypeGroupId(rawType: unknown, vocabulary: EventTypesFile = EVENT_TYPES): string {
  return getEventType(resolveTypeId(rawType, vocabulary), vocabulary)?.group ?? OTHER_TYPE_ID;
}

/** Label of a vocabulary type's group ("Conflict", "Diplomacy"…) in a locale. */
export function eventTypeGroupLabel(id: string, locale?: string, vocabulary: EventTypesFile = EVENT_TYPES): string {
  const t = getEventType(id, vocabulary);
  return t ? eventTypeLabel(t.group, locale, vocabulary) : id;
}

/**
 * What an event's type badge shows. The text is the normalised group label
 * ("Conflict", "Diplomacy"…): one mapping per raw text means a broad raw type
 * such as `military` lands on one type (`conflict.assault`) even for a
 * deployment, and the group is right for all of them. The type label and the
 * model's raw text stay in the tooltip, and the id in a data attribute.
 */
export function eventTypeBadge(
  rawType: string,
  locale?: string,
  vocabulary: EventTypesFile = EVENT_TYPES,
): { id: string; text: string; title: string } {
  const id = resolveTypeId(rawType, vocabulary);
  return {
    id,
    text: eventTypeGroupLabel(id, locale, vocabulary),
    title: `${eventTypeLabel(id, locale, vocabulary)} · ${rawType}`,
  };
}
