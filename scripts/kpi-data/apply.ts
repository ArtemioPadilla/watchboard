/**
 * From an observation to a KPI edit (scripts/kpi-data/). Pure.
 *
 * Only the fields a data feed can vouch for are touched: `value`, `source`,
 * `sourceUrl`, `lastUpdated`, and `deltaDetail` and `trend` from what the same series said
 * before. Until 2026-12-24 the change was the difference with the value the
 * card happened to hold: Brazil's population "fell 3.6" when its source was
 * replaced, and the Fed's rise was dated by the card's last check. Without an
 * earlier reading there is no change to show. The free-text `delta` and
 * `deltaNote` described the previous change, so they go when the value changes (`deltaNote` is translatable: its removal sends the
 * locale kpis.json through the next write-back, which covers it from the
 * translation memory). Label, colour, contested flag and every translatable
 * string are left alone: a feed never rewrites what the KPI is about.
 */
import { KpiSchema, KPI_VALUE_MAX_LENGTH, type KpiItem } from '../../src/lib/schemas';
import { appendProp, applyEdits, parseLocated, removeProp, replaceValue, spliceOrStringify } from '../lib/json-splice';
import { publicUrl, type Observation, type SourceSpec } from './sources';

export interface ValueFormat {
  /** Divide the raw figure by this first (1e6 for "216.4 million"). */
  scale?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  /**
   * Show a range of ± this around the figure, for a target range published as
   * its mid-point (the Fed: 4.125 → "4.00–4.25%").
   */
  halfRange?: number;
  /** Thousands separators (default true). */
  group?: boolean;
}

export interface Mapping {
  tracker: string;
  kpi: string;
  source: SourceSpec;
  format: ValueFormat;
  /** Who publishes the figure, for the KPI's `source` line: "Banco de México (BIS policy-rate series)". */
  publisher: string;
  /** Why the series is this KPI, for reviewers. */
  note?: string;
}

function fixed(n: number, f: ValueFormat): string {
  const decimals = f.decimals ?? 0;
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: f.group ?? true,
  });
}

export function formatValue(raw: number, f: ValueFormat): string {
  const n = raw / (f.scale ?? 1);
  const body = f.halfRange ? `${fixed(n - f.halfRange, f)}–${fixed(n + f.halfRange, f)}` : fixed(n, f);
  return `${f.prefix ?? ''}${body}${f.suffix ?? ''}`;
}

/** First number in a display value ("~17.00 MXN" → 17, "3.75–4.00%" → 3.75, "₦1,380/$1" → 1380). */
export function leadingNumber(value: string): number | null {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(value);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export type Outcome = 'changed' | 'verified';

export interface KpiUpdate {
  kpi: KpiItem;
  outcome: Outcome;
  /** Keys removed from the KPI (delta, deltaNote). */
  removed: string[];
}

/**
 * The KPI after `obs`. `today` is YYYY-MM-DD; `lastUpdated` becomes today
 * (the figure was re-checked against its publisher today; the source line
 * says which period it is for).
 */
export function applyObservation(kpi: KpiItem, obs: Observation, m: Mapping, today: string): KpiUpdate {
  const value = formatValue(obs.value, m.format);
  if (value.length > KPI_VALUE_MAX_LENGTH) throw new Error(`${m.tracker}/${m.kpi}: formatted value over ${KPI_VALUE_MAX_LENGTH} characters`);
  const next: KpiItem = { ...kpi, source: `${m.publisher}, ${obs.period}`, sourceUrl: publicUrl(m.source, today), lastUpdated: today };
  const removed: string[] = [];
  let outcome: Outcome = 'verified';
  if (value !== kpi.value) {
    outcome = 'changed';
    next.value = value;
    delete next.deltaDetail;
    delete next.trend;
    for (const k of ['delta', 'deltaNote'] as const) {
      if (k in next) {
        delete next[k];
        removed.push(k);
      }
    }
  }
  if (obs.previous) {
    const change = Number(((obs.value - obs.previous.value) / (m.format.scale ?? 1)).toFixed(Math.max(m.format.decimals ?? 0, 2)));
    const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
    next.deltaDetail = { value: change, direction, period: obs.previous.period };
    next.trend = direction === 'flat' ? 'stable' : direction;
  }
  const checked = KpiSchema.safeParse(next);
  if (!checked.success) throw new Error(`${m.tracker}/${m.kpi}: ${checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return { kpi: next, outcome, removed };
}

// ── Writing the file ────────────────────────────────────────────────────────

/**
 * `kpis.json` text with the KPI whose id is `id` replaced by `next`, in the
 * file's own layout: one token edit at a time (changed values replaced, new
 * keys appended, removed keys cut), checked against the parsed result.
 */
export function spliceKpi(text: string, id: string, next: Record<string, unknown>): string {
  const expected = JSON.parse(text) as Array<Record<string, unknown>>;
  const index = expected.findIndex((k) => k && k.id === id);
  if (index < 0) throw new Error(`no KPI ${id}`);
  const before = expected[index];
  expected[index] = next;
  let out = text;
  const node = () => {
    const root = parseLocated(out);
    if (root.kind !== 'array') throw new Error('kpis.json is not an array');
    return root.items[index];
  };
  for (const key of Object.keys(before)) {
    if (!(key in next)) {
      const e = removeProp(out, node(), key);
      if (e) out = applyEdits(out, [e]);
    }
  }
  for (const [key, value] of Object.entries(next)) {
    if (key in before) {
      if (JSON.stringify(before[key]) === JSON.stringify(value)) continue;
      const e = replaceValue(node(), key, value);
      if (e) out = applyEdits(out, [e]);
    } else {
      out = applyEdits(out, [appendProp(out, node(), key, value)]);
    }
  }
  return spliceOrStringify(text, [{ start: 0, end: text.length, text: out }], expected).text;
}
