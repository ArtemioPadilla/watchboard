/**
 * Topic vocabulary (ontology plan ON-03).
 *
 * A short, fixed list of themes — `ontology/topics.json`, at most
 * MAX_VOCABULARY topics — that replaces the free `tags` of tracker.json as
 * the way to say what a tracker is about. Each tracker carries 2–6 of them in
 * `topics` (written by scripts/ontology/assign-topics.ts, decision O5:
 * automatic, audited in ontology/topics-audit.json, reversible with
 * `--revert`). `tags` stay: the light scan's keyword index reads them.
 *
 * A topic id is kebab-case and never renamed (deprecate instead): the graph
 * name of a topic is `topic:<id>`. `aliases` are normalised tag forms that
 * signal the topic; they are how the 729 free tags map onto the vocabulary
 * and how the assigner shortlists candidates, not synonyms to display.
 */
import { z } from 'zod';
import raw from '../../../ontology/topics.json' with { type: 'json' };

/** Hard cap on the vocabulary size (spec §8, ON-03). */
export const MAX_VOCABULARY = 80;
/** Bounds on the topics of one tracker. */
export const MIN_TOPICS_PER_TRACKER = 2;
export const MAX_TOPICS_PER_TRACKER = 6;

const DOMAINS = [
  'conflict', 'security', 'governance', 'disaster', 'human-rights',
  'science', 'space', 'economy', 'culture', 'history',
] as const;

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const TopicSchema = z.object({
  id: z.string().regex(KEBAB),
  label: z.object({
    en: z.string().min(1),
    es: z.string().min(1),
    fr: z.string().min(1),
    pt: z.string().min(1),
  }),
  definition: z.string().min(10).max(200),
  /** Tracker domains where the topic is expected; used to shortlist candidates. */
  domains: z.array(z.enum(DOMAINS)).min(1),
  /** Normalised tag forms (see `normalizeTag`) that signal this topic. */
  aliases: z.array(z.string().regex(KEBAB)),
});

export const TopicsFileSchema = z
  .object({
    version: z.number().int().positive(),
    topics: z.array(TopicSchema).min(1).max(MAX_VOCABULARY),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.topics.forEach((t, i) => {
      if (seen.has(t.id)) ctx.addIssue({ code: 'custom', message: `duplicate topic id "${t.id}"`, path: ['topics', i, 'id'] });
      seen.add(t.id);
    });
  });

export type Topic = z.infer<typeof TopicSchema>;
export type TopicsFile = z.infer<typeof TopicsFileSchema>;

/** The vocabulary, validated once at import: a broken file fails the build, not a page. */
export const TOPICS_FILE: TopicsFile = TopicsFileSchema.parse(raw);
export const TOPICS: readonly Topic[] = TOPICS_FILE.topics;
export const TOPIC_IDS: ReadonlySet<string> = new Set(TOPICS.map((t) => t.id));

export function isTopicId(id: string): boolean {
  return TOPIC_IDS.has(id);
}

export function topicById(id: string): Topic | undefined {
  return TOPICS.find((t) => t.id === id);
}

/** A tracker's `topics`: 2–6 distinct ids from the vocabulary. */
export const TrackerTopicsSchema = z
  .array(
    z.string().refine(isTopicId, { error: (iss) => `unknown topic "${String(iss.input)}" (not in ontology/topics.json)` }),
  )
  .min(MIN_TOPICS_PER_TRACKER)
  .max(MAX_TOPICS_PER_TRACKER)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'topics must not repeat' });

/**
 * The comparable form of a free tag: diacritics folded, lower case, every run
 * of other characters turned into one hyphen ("Niño 3.4" → "nino-3-4",
 * "Fourth Transformation" → "fourth-transformation").
 */
export function normalizeTag(tag: string): string {
  return tag
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
