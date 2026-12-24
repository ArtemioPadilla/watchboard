/**
 * alert-rows.ts — the light scan's alerts as a person reads them: the
 * headline without links, entities or the rest of the post, and one row for
 * the same headline from several places. Pure.
 */
import type { AlertEntry } from './alerts-file';
import { decodeEntities } from './html-entities';

export interface AlertRow extends AlertEntry {
  /** Other alerts with the same headline, folded into this one. */
  repeats: number;
}

/** The first paragraph of a post, without its links, the emoji it opens with or HTML entities. */
export function alertTitle(raw: string): string {
  const clean = decodeEntities(raw).split(/\n\s*\n/)[0].replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.replace(/^[^\p{L}\p{N}"'“‘«¿¡(]+/u, '') || raw.trim();
}

const key = (title: string): string => title.toLowerCase().normalize('NFKD').replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Newest first, as they come; a repeated headline keeps the first place and the worst severity. */
export function alertRows(entries: readonly AlertEntry[]): AlertRow[] {
  const rows = new Map<string, AlertRow>();
  for (const e of entries) {
    const title = alertTitle(e.title);
    const k = key(title);
    const same = rows.get(k);
    if (!same) { rows.set(k, { ...e, title, repeats: 0 }); continue; }
    same.repeats += 1;
    if (e.score > same.score) { same.score = e.score; same.severity = e.severity; }
  }
  return [...rows.values()];
}
