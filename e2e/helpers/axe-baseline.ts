/**
 * The axe gate's baseline, in the shape of `npm run check-types`: the run
 * fails on a violation the baseline does not list and says, without failing,
 * which listed ones no longer occur.
 *
 * A signature is `rule|selector`, with everything that churns with the data
 * stripped from the selector: `:nth-child(5)` (the 5th tracker today, the
 * 6th tomorrow), attribute values (`[href="/iran-conflict/"]`) and React's
 * generated ids. 134 feed rows with the same defect are therefore ONE
 * signature, which is the point — the gate is about defects, not nodes, and a
 * baseline that changed every time a tracker was added is one nobody would
 * keep current.
 *
 * Pure (no Playwright, no fs) so tests/axe-baseline.test.ts can pin it.
 */

/** Matches axe-core's result shape closely enough without importing it. */
export interface AxeViolationLike {
  id: string;
  nodes: { target: unknown[] }[];
}

/** `{ "<page id>": ["rule|selector", …] }`, sorted, as committed. */
export type AxeBaseline = Record<string, string[]>;

export function normalizeSelector(selector: string): string {
  return selector
    .replace(/:nth-(?:last-)?(?:child|of-type)\(\s*[^)]*\)/g, '')
    .replace(/\[([\w:-]+)\s*[~|^$*]?=\s*(?:"[^"]*"|'[^']*'|[^\]]*)\]/g, '[$1]')
    // React useId() output, as axe escapes it: #\:r5\: or #«r5»
    .replace(/#(?:\\:|«)r[0-9a-z]+(?:\\:|»)/gi, '#react-id')
    .replace(/\s+/g, ' ')
    .trim();
}

/** axe targets are a string, or an array of them across iframes/shadow roots. */
function targetToString(target: unknown[]): string {
  return target
    .map((part) => (Array.isArray(part) ? part.join(' >>> ') : String(part)))
    .join(' >>> ');
}

export function signaturesOf(violations: AxeViolationLike[]): string[] {
  const set = new Set<string>();
  for (const v of violations) {
    for (const node of v.nodes) set.add(`${v.id}|${normalizeSelector(targetToString(node.target))}`);
  }
  return [...set].sort();
}

export interface BaselineDiff {
  /** Present now, absent from the baseline: these fail the gate. */
  added: string[];
  /** In the baseline, no longer present: fixed, worth an `--update`. */
  fixed: string[];
}

export function diffAgainstBaseline(current: string[], baseline: string[] | undefined): BaselineDiff {
  const base = new Set(baseline ?? []);
  const now = new Set(current);
  return {
    added: current.filter((s) => !base.has(s)),
    fixed: [...base].filter((s) => !now.has(s)).sort(),
  };
}

/** Stable serialisation: pages and signatures sorted, one per line. */
export function serializeBaseline(baseline: AxeBaseline): string {
  const sorted: AxeBaseline = {};
  for (const page of Object.keys(baseline).sort()) sorted[page] = [...new Set(baseline[page])].sort();
  return JSON.stringify(sorted, null, 2) + '\n';
}
