/**
 * death-rows.ts — does a casualty row say something its own tracker denies?
 *
 * From May to December 2026 ukraine-war showed "Civilians — Killed (UN
 * verified): 58,930+". That is the UN's count of killed AND injured; it has
 * verified almost 18,000 dead. The KPI above it said so (17,994) and nobody
 * compared the two. Two checks, both about the `killed` figure of a row:
 *
 *   casualties-as-deaths  the row's own note or source calls that same figure
 *                         "casualties" (killed + injured), and the row does
 *                         not say it is a combined count
 *   kpi-disagrees         a KPI about the same people (same distinctive words
 *                         and period in the label) states deaths that are more
 *                         than TOLERANCE away, and was checked no earlier
 *
 * A row a little behind its KPI (73,928 against 74,944) is old, not wrong:
 * its date says so. Only the order of magnitude is a contradiction.
 */
import { periodTokens, subjectWords } from '../check-kpi-contradictions';

export const TOLERANCE = 0.25;

export interface DeathRow {
  id?: unknown;
  category?: unknown;
  killed?: unknown;
  injured?: unknown;
  source?: unknown;
  note?: unknown;
  lastUpdated?: unknown;
}

export interface KpiRow {
  id?: unknown;
  label?: unknown;
  value?: unknown;
  lastUpdated?: unknown;
  dayCounter?: unknown;
}

export interface RowProblem {
  tracker: string;
  rowId: string;
  category: string;
  killed: string;
  kind: 'casualties-as-deaths' | 'kpi-disagrees';
  evidence: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const day = (v: unknown) => str(v).slice(0, 10);
const COMBINED = /\b(?:casualt|injur|wounded|combined|and\/or|missing|kia\s*\+)/i;

/** Plain numbers of at least 50 in a cell, years aside: "74,944", "~7,039+". */
function counts(text: string): number[] {
  return [...text.matchAll(/(?<![\d.,])\d{1,3}(?:,\d{3})+|(?<![\d.,])\d{2,}(?![\d,.]*%)/g)]
    .map((m) => m[0])
    .filter((n) => !/^(?:19|20)\d{2}$/.test(n))
    .map((n) => Number(n.replace(/,/g, '')))
    .filter((n) => n >= 50);
}

/** "Palestinians", "civilians" → singular, so a plural does not hide the match. */
const keyOf = (label: string) => [...new Set(subjectWords(label).distinctive.map((w) => w.replace(/s$/, '')))].sort().join(' ');
const speaksOfDeaths = (label: string) => /\b(?:kill|death|dead|fatalit|toll)/i.test(label);

export function rowProblem(tracker: string, row: DeathRow, kpis: readonly KpiRow[], year = new Date().getUTCFullYear()): RowProblem | null {
  const killed = str(row.killed);
  const category = str(row.category);
  const own = counts(killed);
  if (!own.length || COMBINED.test(killed) || /casualt/i.test(category)) return null;
  const base = { tracker, rowId: str(row.id), category, killed };

  const text = `${str(row.note)} ${str(row.source)}`;
  for (const m of text.matchAll(/(\d{1,3}(?:,\d{3})+|\d{2,})\+?\s+(?:[a-z-]+\s+){0,2}casualties\b/gi)) {
    if (Number(m[1].replace(/,/g, '')) === own[0]) {
      return { ...base, kind: 'casualties-as-deaths', evidence: `its own note says "${m[0]}" (killed and injured together)` };
    }
  }

  // One figure only: "India: 527 / Pakistan: 350–1,000" is not one count.
  if (own.length !== 1) return null;
  const key = keyOf(category);
  const periods = periodTokens(category, year).join('|');
  for (const k of kpis) {
    const label = str(k?.label);
    if (!k || k.dayCounter || !speaksOfDeaths(label) || keyOf(label) !== key || !key || periodTokens(label, year).join('|') !== periods) continue;
    const theirs = counts(str(k.value));
    if (theirs.length !== 1 || COMBINED.test(str(k.value))) continue;
    if (day(k.lastUpdated) && day(row.lastUpdated) && day(k.lastUpdated) < day(row.lastUpdated)) continue;
    if (Math.abs(own[0] - theirs[0]) / Math.max(own[0], theirs[0]) > TOLERANCE) {
      return { ...base, kind: 'kpi-disagrees', evidence: `KPI "${label}" says ${str(k.value)} (${day(k.lastUpdated) || 'undated'})` };
    }
  }
  return null;
}
