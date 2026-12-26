/**
 * How far the other Max account may stand in for the primary subscription
 * once its plan limit is reached (scripts/ci/claude-fallback.ts has the why).
 */

/** Topics a night may update with the other account. Repo variable CLAUDE_FALLBACK_NIGHTLY_MAX overrides it. */
export const FALLBACK_NIGHTLY_MAX = 6;
/** Updates per heavy scan. Repo variable CLAUDE_FALLBACK_SCAN_MAX overrides it. */
export const FALLBACK_SCAN_MAX = 3;

/** A limit from a repo variable: a whole number ≥ 0 (0 turns the fallback off there), else the default. */
export function limitFrom(value: string | undefined, fallback: number): number {
  return value !== undefined && /^\d+$/.test(value.trim()) ? Number(value) : fallback;
}

/**
 * The topics a night may retry with the other account: the ones on the
 * shortest cadence first, and inside a cadence the nightly's own order (most
 * overdue, then most active).
 */
export function fallbackSlugs(slugs: readonly string[], max: number, intervalOf: (slug: string) => number): string[] {
  return slugs
    .map((slug, i) => ({ slug, i, days: intervalOf(slug) }))
    .sort((a, b) => a.days - b.days || a.i - b.i)
    .slice(0, Math.max(0, max))
    .map((x) => x.slug);
}
