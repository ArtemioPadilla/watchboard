/**
 * shared-figures.ts — one figure that several topics show, kept once.
 *
 * On 2026-12-24 Brent had ten values in seven topics, Gaza's dead were 74,944
 * on one page and 74,947 on its sibling, and Israel's soldiers 400+ and ~852.
 * `ontology/figures.json` lists which rows are the same figure; whoever has
 * the newest one gives it to the others, with its date and source. No model:
 * scripts/settle-figures.ts runs it after every writer, and
 * validate-tracker-data.ts fails when two members still differ. Pure.
 */
import { z } from 'zod';
import { splitSentences } from '../../src/lib/digest-text';
import { magnitude } from '../../src/lib/figures';
import { classifySource } from '../../src/lib/source-tiers';
import type { Row } from './rows-file';

export const FIGURE_FILES = ['kpis', 'econ', 'casualties'] as const;
export type FigureFile = (typeof FIGURE_FILES)[number];

export const FiguresSchema = z.object({
  $comment: z.string().optional(),
  figures: z.array(z.object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    /** What the members measure, for whoever adds one. */
    what: z.string().min(8),
    /** `tracker/kpis|econ|casualties/row-id`, and for a casualty row's injured `…/injured`. The first is the reference on a tie. */
    members: z.array(z.string().regex(/^[a-z0-9-]+\/(?:kpis|econ|casualties)\/[^/]+(?:\/injured)?$/)).min(2),
    /** A member that public data keeps (kpi-data/): it gives its figure like any other when it is the newest and never takes one, which `cli.ts restore` would undo. */
    feed: z.string().optional(),
    /** Labels that sound like this figure: a row outside the list that matches is reported. */
    labels: z.string().optional(),
  })),
});
export type SharedFigure = z.infer<typeof FiguresSchema>['figures'][number];

export interface Member { ref: string; tracker: string; file: FigureFile; id: string; injured: boolean }

export function parseMember(ref: string): Member {
  const [tracker, file, id, field] = ref.split('/');
  return { ref, tracker, file: file as FigureFile, id, injured: field === 'injured' };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const valueKey = (m: Member): string => (m.file === 'casualties' ? (m.injured ? 'injured' : 'killed') : 'value');
/** The figure of a member; what a casualty cell adds in brackets ("1,159+ (98+ since Jan 2026)") is its own. */
export const memberValue = (m: Member, row: Row): string => (m.file === 'casualties' ? str(row[valueKey(m)]).replace(/(?<=\d\S*)\s*\([^)]*\)$/, '') : str(row[valueKey(m)]));

/** The best tier any name in a source line may carry ("UN OCHA / Reuters" → 2). */
function sourceTier(row: Row): number {
  if (str(row.sourceUrl)) return classifySource({ url: row.sourceUrl }).bestTier;
  const known = str(row.source).split(/\s*[/;,]\s*/).map((name) => classifySource({ name })).filter((c) => c.kind !== 'unknown');
  return known.length ? Math.min(...known.map((c) => c.bestTier)) : 3;
}

/**
 * The member with the newest figure; the better source, then the list's
 * order, on the same day. An injured cell has no date of its own (the row's is
 * its dead's), so it only counts when there is nothing else.
 */
export function newest<T extends { member: Member; row: Row }>(all: readonly T[]): T {
  const members = all.some((m) => !m.member.injured) ? all.filter((m) => !m.member.injured) : all;
  const rank = (m: T): [string, number] => [str(m.row.lastUpdated).slice(0, 10), -sourceTier(m.row)];
  return members.reduce((best, m) => {
    const [d, t] = rank(m);
    const [bd, bt] = rank(best);
    return d > bd || (d === bd && t > bt) ? m : best;
  });
}

/** The members that must say the same and who they say it after. A feed that is behind the others stands aside until it catches up. */
export function standing<T extends { member: Member; row: Row }>(figure: SharedFigure, all: readonly T[]): { members: T[]; from?: T } {
  if (all.length < 2) return { members: [...all] };
  let from = newest(all);
  // A market price of the same day is the feed's; a rate may have been decided since the feed was read.
  const feed = all.find((m) => m.member.ref === figure.feed && m.member.file === 'econ');
  if (feed && str(feed.row.lastUpdated).slice(0, 10) >= str(from.row.lastUpdated).slice(0, 10)) from = feed;
  return { members: all.filter((m) => m.member.ref !== figure.feed || m === from), from };
}

/** A figure five times what it was overnight is a unit gone wrong, not news to spread to seven pages. */
export const JUMP = 5;
export function jumps(before: string, after: string): boolean {
  const a = magnitude(before);
  const b = magnitude(after);
  return a !== null && b !== null && a > 0 && b > 0 && Math.max(a / b, b / a) >= JUMP;
}

/** A note without the sentences that quote the figure it no longer goes with. */
function noteWithout(note: string, old: string): string {
  const n = /\d[\d,.]*\d/.exec(old)?.[0];
  return n && note.includes(n) ? splitSentences(note).filter((x) => !x.includes(n)).join(' ').trim() : note;
}

const KPI_CHANGE = ['delta', 'deltaNote', 'deltaDetail', 'trend', 'contested', 'contestNote'] as const;

/** `to`'s row with `from`'s figure, date and source; the same row when it already has them. */
export function withFigure(from: { member: Member; row: Row }, to: { member: Member; row: Row }): Row {
  const value = memberValue(from.member, from.row);
  const before = memberValue(to.member, to.row);
  if (value === before) return to.row;
  const next: Row = { ...to.row, [valueKey(to.member)]: value };
  // A casualty row's date and source are its dead's.
  if (to.member.injured) return next;
  next.lastUpdated = from.row.lastUpdated;
  next.source = from.row.source;
  if (from.row.sourceUrl) next.sourceUrl = from.row.sourceUrl;
  else delete next.sourceUrl;
  if (to.member.file === 'kpis') {
    for (const k of KPI_CHANGE) {
      if (from.member.file === 'kpis' && from.row[k] !== undefined) next[k] = from.row[k];
      else if (k !== 'contested') delete next[k];
    }
    if (from.member.file === 'econ' && str(from.row.change)) next.delta = from.row.change;
  } else if (to.member.file === 'econ') {
    // The old change described the old figure.
    next.change = from.member.file === 'econ' ? str(from.row.change) : str(from.row.delta);
    if (from.row.direction === 'up' || from.row.direction === 'down') next.direction = from.row.direction;
    else if (from.row.trend === 'up' || from.row.trend === 'down') next.direction = from.row.trend;
  } else {
    const c = classifySource({ name: str(from.row.source), url: from.row.sourceUrl });
    if (c.kind !== 'unknown') next.tier = c.bestTier;
    next.note = noteWithout(str(to.row.note), before);
  }
  return next;
}
