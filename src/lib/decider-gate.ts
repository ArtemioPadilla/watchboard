/**
 * The automatic gate in front of the heavy scan's decision-model prefilter
 * (docs/proposals/decision-models.md, phase 2). Pure: it reads the shadow
 * file that decider-shadow.yml writes (public/_metrics/decider-shadow.json)
 * and says whether the evidence there is strong enough to let policy B drop
 * candidates before the Claude triage.
 *
 * Open only when all of these hold, summed over every day in the file:
 *   - at least MIN_DAYS days on which the heavy scan had triaged some of the
 *     shadow's candidates (a day with no comparison is not evidence);
 *   - policy B agreed with the heavy scan at least MIN_LIFT_PP percentage
 *     points more often than the keywords did (bRight/n − kwRight/n);
 *   - of the keyword-queued candidates policy B dropped, the heavy scan used
 *     fewer than MAX_MISS_RATE, over at least MIN_DROPS drops — the drop is the
 *     only thing the prefilter does, so it is measured on its own;
 *   - the file measured the same model and revision the prefilter runs, when
 *     the caller names them (evidence about one checkpoint says nothing about
 *     another).
 * Anything unreadable closes the gate.
 */

export const GATE_THRESHOLDS = {
  minDays: 7,
  minLiftPp: 15,
  maxMissRate: 0.05,
  minDrops: 30,
} as const;

export type GateThresholds = { -readonly [K in keyof typeof GATE_THRESHOLDS]: number };

export interface GateResult {
  open: boolean;
  /** Days with at least one candidate the heavy scan had triaged. */
  days: number;
  /** Candidates the heavy scan had triaged, summed over those days. */
  n: number;
  kwAgreement: number | null;
  bAgreement: number | null;
  /** (bRight − kwRight) / n, in percentage points. */
  liftPp: number | null;
  drops: number;
  /** droppedHeavyDisagreed / drops. */
  missRate: number | null;
  /** Why the gate is closed; empty when open. */
  reasons: string[];
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function evaluateGate(
  file: unknown,
  expect: { model?: string; revision?: string } = {},
  thresholds: GateThresholds = { ...GATE_THRESHOLDS },
): GateResult {
  const result: GateResult = {
    open: false, days: 0, n: 0, kwAgreement: null, bAgreement: null, liftPp: null, drops: 0, missRate: null, reasons: [],
  };
  const f = file && typeof file === 'object' ? (file as Record<string, unknown>) : null;
  const days = f?.days && typeof f.days === 'object' ? (f.days as Record<string, unknown>) : null;
  if (!f || !days) {
    result.reasons.push('no shadow data');
    return result;
  }
  if (expect.model && f.model !== expect.model) {
    result.reasons.push(`the shadow measured ${String(f.model)}, not ${expect.model}`);
  }
  if (expect.revision && f.revision !== expect.revision) {
    result.reasons.push(`the shadow measured revision ${String(f.revision).slice(0, 12)}, not ${expect.revision.slice(0, 12)}`);
  }

  let kwRight = 0;
  let bRight = 0;
  let agreed = 0;
  let disagreed = 0;
  for (const day of Object.values(days)) {
    const v = (day as { vsHeavy?: Record<string, unknown> } | null)?.vsHeavy;
    if (!v) continue;
    const n = num(v.n);
    if (n === 0) continue;
    result.days++;
    result.n += n;
    kwRight += num(v.kwRight);
    bRight += num(v.bRight);
    agreed += num(v.droppedHeavyAgreed);
    disagreed += num(v.droppedHeavyDisagreed);
  }
  result.drops = agreed + disagreed;
  if (result.n > 0) {
    result.kwAgreement = kwRight / result.n;
    result.bAgreement = bRight / result.n;
    // From the integer counts, not the two ratios: +15.000 must not become 14.999….
    result.liftPp = ((bRight - kwRight) * 100) / result.n;
  }
  if (result.drops > 0) result.missRate = disagreed / result.drops;

  if (result.days < thresholds.minDays) result.reasons.push(`${result.days} of ${thresholds.minDays} days with data`);
  if (result.liftPp == null || result.liftPp < thresholds.minLiftPp) {
    result.reasons.push(`agreement lift ${result.liftPp == null ? 'unknown' : `${result.liftPp.toFixed(1)} pp`} < ${thresholds.minLiftPp} pp`);
  }
  if (result.drops < thresholds.minDrops) result.reasons.push(`${result.drops} of ${thresholds.minDrops} measured drops`);
  if (result.missRate == null || result.missRate >= thresholds.maxMissRate) {
    result.reasons.push(
      `drops the heavy scan used ${result.missRate == null ? 'unknown' : `${(result.missRate * 100).toFixed(1)} %`} ≥ ${thresholds.maxMissRate * 100} %`,
    );
  }
  result.open = result.reasons.length === 0;
  return result;
}

/** One line for logs and the step summary. */
export function describeGate(g: GateResult): string {
  const pct = (x: number | null) => (x == null ? '—' : `${(x * 100).toFixed(1)} %`);
  const stats =
    `${g.days} days, ${g.n} triaged; agreement keywords ${pct(g.kwAgreement)}, policy B ${pct(g.bAgreement)}` +
    ` (lift ${g.liftPp == null ? '—' : `${g.liftPp.toFixed(1)} pp`}); ${g.drops} drops, heavy used ${pct(g.missRate)}`;
  return g.open ? `gate OPEN — ${stats}` : `gate closed (${g.reasons.join('; ')}) — ${stats}`;
}
