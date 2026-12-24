/**
 * figure-check.ts — what validate-tracker-data.ts asks of the figures: each
 * one is a figure (src/lib/figures.ts), a page has one of each, and the
 * members of ontology/figures.json agree. settle-figures.ts keeps every rule
 * here for whatever a bot writes. Pure.
 */
import { casualtyTier, figureProblem, sameMeasure } from '../../src/lib/figures';
import type { CasualtyRow, EconItem, KpiItem } from '../../src/lib/schemas';
import type { Row } from './rows-file';
import { FIGURE_FILES, memberValue, parseMember, standing, type FigureFile, type SharedFigure } from './shared-figures';

export type Corpus = ReadonlyMap<string, Partial<Record<FigureFile, readonly Row[]>>>;
export interface FigureIssue { ref: string; message: string }

const text = (v: unknown): string => String(v ?? '');

export function figureIssues(corpus: Corpus, figures: readonly SharedFigure[]): { errors: FigureIssue[]; warnings: FigureIssue[] } {
  const errors: FigureIssue[] = [];
  const warnings: FigureIssue[] = [];
  const members = new Set(figures.flatMap((f) => f.members));
  for (const [tracker, files] of corpus) {
    for (const file of ['kpis', 'econ'] as const) {
      for (const row of files[file] ?? []) {
        if (typeof row.value !== 'string' || typeof row.label !== 'string') continue; // Zod's to report
        const problem = figureProblem(row as unknown as KpiItem & EconItem);
        if (problem) errors.push({ ref: `${tracker}/${file}/${text(row.id)}`, message: problem });
      }
    }
    for (const row of files.casualties ?? []) {
      if (casualtyTier(row as unknown as CasualtyRow) !== row.tier) errors.push({ ref: `${tracker}/casualties/${text(row.id)}`, message: `source "${text(row.source)}" is a wiki: tier 4, or cite the original` });
    }
    for (const econ of files.econ ?? []) {
      const ref = `${tracker}/econ/${text(econ.id)}`;
      const kpi = members.has(ref) ? undefined : (files.kpis ?? []).find((k) => sameMeasure(k as never, econ as never));
      if (kpi) errors.push({ ref, message: `"${text(econ.label)}" is the KPI "${text(kpi.id)}" of the same page: keep the KPI` });
    }
  }
  for (const figure of figures) {
    const all = figure.members.flatMap((ref) => {
      const m = parseMember(ref);
      const row = corpus.get(m.tracker)?.[m.file]?.find((r) => r.id === m.id);
      if (!row) warnings.push({ ref, message: `ontology/figures.json lists it under "${figure.id}" and the row does not exist` });
      const value = row && memberValue(m, row);
      return row && value ? [{ member: m, row, ref, value }] : [];
    });
    const values = standing(figure, all).members;
    const other = values.find((v) => v.value !== values[0].value);
    if (other) errors.push({ ref: other.ref, message: `${figure.what}: "${other.value}" here and "${values[0].value}" in ${values[0].ref} (npx tsx scripts/settle-figures.ts gives both the newest)` });
    if (!figure.labels) continue;
    const label = new RegExp(figure.labels, 'i');
    for (const [tracker, files] of corpus) {
      for (const file of FIGURE_FILES) {
        for (const row of files[file] ?? []) {
          const ref = `${tracker}/${file}/${text(row.id)}`;
          if (!row.static && label.test(text(row.label ?? row.category)) && !members.has(ref) && !members.has(`${ref}/injured`)) warnings.push({ ref, message: `reads like "${figure.what}": add it to "${figure.id}" in ontology/figures.json, or name what is different in its label` });
        }
      }
    }
  }
  return { errors, warnings };
}
