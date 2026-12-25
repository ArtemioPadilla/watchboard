/**
 * corrections.ts — the public corrections log (review item E6-02).
 *
 * `src/data/corrections.json` lists every correction to published data that
 * a reader could have seen: what was wrong, what changed, and where the fix
 * is recorded (a PR, an issue or a commit). `/corrections/` and
 * `/es/corrections/` render it newest first. A correction is added by hand in
 * the same PR that fixes the data, or by the maintainer when a reader's
 * data-correction issue is resolved.
 *
 * Validated at build time: a malformed entry fails the page, it is never
 * dropped silently.
 */
import { z } from 'zod';
import raw from '../data/corrections.json';

const Bilingual = z.object({
  en: z.string().min(1),
  es: z.string().min(1),
});

export const CORRECTION_SECTIONS = [
  'hero',
  'kpis',
  'timeline',
  'map',
  'military',
  'casualties',
  'economic',
  'claims',
  'political',
  'digests',
  'other',
] as const;

export const CorrectionSchema = z.object({
  /** Stable anchor: `YYYY-MM-DD-short-slug`. */
  id: z.string().regex(/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/, 'id must be YYYY-MM-DD-slug'),
  /** Day the correction was published. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  /** Tracker slugs affected, or ["*"] for a correction across every tracker. */
  trackers: z.array(z.string().regex(/^(\*|[a-z0-9-]+)$/)).min(1),
  sections: z.array(z.enum(CORRECTION_SECTIONS)).min(1),
  /** What readers saw that was wrong. */
  wrong: Bilingual,
  /** What was changed. */
  fixed: Bilingual,
  /** One line per fact, when a single review corrected many of a topic. */
  items: z.array(Bilingual).min(1).optional(),
  /** Where the fix is recorded: a GitHub PR, issue or commit URL. */
  reference: z.string().url().regex(/^https:\/\/github\.com\//, 'reference must be a GitHub URL'),
});

export type Correction = z.infer<typeof CorrectionSchema>;

export const CorrectionsFileSchema = z
  .array(CorrectionSchema)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((c, i) => {
      if (seen.has(c.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `duplicate id ${c.id}` });
      seen.add(c.id);
      if (!c.id.startsWith(c.date)) {
        ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `id ${c.id} does not start with its date ${c.date}` });
      }
    });
  });

/** Newest first; same-day entries keep file order. */
export function sortCorrections(list: readonly Correction[]): Correction[] {
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.date.localeCompare(a.c.date) || a.i - b.i)
    .map(({ c }) => c);
}

export function parseCorrections(input: unknown): Correction[] {
  return sortCorrections(CorrectionsFileSchema.parse(input));
}

/** The validated log, newest first. Throws on a malformed file. */
export function loadCorrections(): Correction[] {
  return parseCorrections(raw);
}

/** What each part of a topic is called for a reader: the names its page uses. */
export const SECTION_NAMES: Record<'en' | 'es', Record<(typeof CORRECTION_SECTIONS)[number], string>> = {
  en: { hero: 'Opening summary', kpis: 'The figures', timeline: 'Events', map: 'Map', military: 'Military operations', casualties: 'Human toll', economic: 'Economic impact', claims: 'Disputed questions', political: 'Who is who', digests: 'Daily summaries', other: 'Other' },
  es: { hero: 'Resumen inicial', kpis: 'Las cifras', timeline: 'Eventos', map: 'Mapa', military: 'Operaciones militares', casualties: 'Costo humano', economic: 'Impacto económico', claims: 'Preguntas en disputa', political: 'Quién es quién', digests: 'Resúmenes diarios', other: 'Otros' },
};
