#!/usr/bin/env tsx
/**
 * Data freshness check — the pipeline's last line of defence.
 *
 * Every other alarm watches a specific failure: a job that errored, a
 * credential that stopped authenticating, a workflow that would not parse.
 * Each one only fires for a failure mode somebody thought of in advance.
 *
 * This one watches the outcome instead. If tracker data stops moving forward
 * it reports, regardless of the cause — including causes we have not seen yet.
 * Every outage found in this repo would have tripped it:
 *
 *   - the revoked OAuth token (agents never ran)
 *   - the finalize timeout (data was produced but never committed)
 *   - the hourly GDELT stall (triage starved, state never committed)
 *
 * None of those raised an alert at the time. All of them stopped the data.
 *
 * Exit codes: 0 healthy, 1 stale (alert), 2 usage/read error.
 */

import { readFileSync, readdirSync, existsSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isStaleKpi, kpiAgeDays, KPI_STALE_DAYS } from '../src/lib/kpi-freshness';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * If not one single active tracker has been updated in this many days, the
 * pipeline is considered down. The nightly runs daily and the hourly scan
 * every six hours, so a healthy system refreshes something continuously; three
 * days is slack for a quiet news cycle plus a skipped run.
 */
const GLOBAL_STALE_DAYS = Number(process.env.FRESHNESS_GLOBAL_STALE_DAYS ?? 3);

/**
 * How many times its own configured cadence a tracker may exceed before it
 * counts as stale.
 *
 * The first version of this compared every tracker against a flat 30 days,
 * which measured almost nothing: configured cadences here run from 7 to 365
 * days, and 67 of 96 trackers are on 90 days or more, so most of the fleet sat
 * "past 30 days" permanently and by design. Judging each tracker against its
 * own cadence is what separates a genuinely stalled tracker from one that is
 * simply slow on purpose — uap-disclosure at 66 days on a 7-day cadence (9.4x)
 * is a real problem; a 180-day arc at 88 days is not.
 */
const STALE_CADENCE_FACTOR = Number(process.env.FRESHNESS_CADENCE_FACTOR ?? 2);

/**
 * Share of active trackers allowed to be stale before we report. This is about
 * the fleet, not any single tracker — individual ones legitimately go quiet.
 */
const STALE_TRACKER_RATIO = Number(process.env.FRESHNESS_STALE_RATIO ?? 0.35);

/**
 * Share of live-tracker KPIs allowed to be older than KPI_STALE_DAYS (30)
 * before we report (E4-02). A KPI is the figure in the hero strip; on
 * 2026-12-07, 73% of live KPIs were more than 90 days old while the strip
 * showed them as current, and nothing here looked at KPIs at all — a tracker
 * whose events moved counted as fresh. Every stale KPI is listed regardless;
 * this threshold only decides whether the run alerts. A ratio, not "any KPI",
 * because a single slow-moving figure (an annual GDP, a census) is normal and
 * an alarm that is always red stops being read. Set it to 0 to alert on any.
 */
const KPI_STALE_RATIO = Number(process.env.FRESHNESS_KPI_STALE_RATIO ?? 0.5);

export interface StaleKpi {
  slug: string;
  id: string;
  label: string;
  lastUpdated: string | null;
  /** Days since lastUpdated; null when the KPI carries no usable date. */
  ageDays: number | null;
}

export interface KpiFreshness {
  /** KPIs on active live trackers, day counters excluded. */
  liveCount: number;
  stale: StaleKpi[];
}

/**
 * The two kinds of stale KPI, which call for different fixes (#544): an
 * undated one was never stamped by anybody, so nothing can say when it was
 * last true; a dated one was checked once and not since, which is what the
 * KPI refresh rotation (kpi-refresh.yml) re-verifies.
 */
export function splitStaleKpis(kpis: KpiFreshness): { undated: number; old: number } {
  const undated = kpis.stale.filter((k) => k.ageDays === null).length;
  return { undated, old: kpis.stale.length - undated };
}

const splitText = (kpis: KpiFreshness): string => {
  const { undated, old } = splitStaleKpis(kpis);
  return `${undated} undated, ${old} dated more than ${KPI_STALE_DAYS}d ago`;
};

export interface TrackerFreshness {
  slug: string;
  lastRun: string | null;
  daysSince: number | null;
  /** Longest configured update interval, in days. */
  cadenceDays: number;
  /** daysSince / cadenceDays — how far past its own schedule it has drifted. */
  overdueRatio: number | null;
}

export interface FreshnessReport {
  healthy: boolean;
  reasons: string[];
  activeCount: number;
  staleCount: number;
  freshest: TrackerFreshness | null;
  stalest: TrackerFreshness | null;
  trackers: TrackerFreshness[];
  kpis?: KpiFreshness;
}

/**
 * Every KPI on an active live tracker that is older than KPI_STALE_DAYS or
 * undated, oldest first. Historical trackers and day counters are exempt
 * (see src/lib/kpi-freshness.ts).
 */
export function collectStaleKpis(now: Date, root: string = ROOT): KpiFreshness {
  const trackersDir = join(root, 'trackers');
  const stale: StaleKpi[] = [];
  let liveCount = 0;

  for (const slug of readdirSync(trackersDir)) {
    let config: { status?: string; temporal?: string; frozen?: unknown };
    try {
      config = JSON.parse(readFileSync(join(trackersDir, slug, 'tracker.json'), 'utf8'));
    } catch {
      continue;
    }
    if (config.status !== 'active' || (config.temporal ?? 'live') !== 'live') continue;
    // Frozen (scripts/lib/freezer.ts): not updated on purpose, so its age is
    // not a pipeline failure. The dashboard says it is paused.
    if (config.frozen) continue;

    let kpis: unknown;
    try {
      kpis = JSON.parse(readFileSync(join(trackersDir, slug, 'data', 'kpis.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!Array.isArray(kpis)) continue;

    for (const k of kpis as Array<{ id?: string; label?: string; lastUpdated?: string; dayCounter?: unknown }>) {
      if (!k || typeof k !== 'object' || k.dayCounter) continue;
      liveCount++;
      const dates = { lastUpdated: typeof k.lastUpdated === 'string' ? k.lastUpdated : undefined };
      if (!isStaleKpi(dates, now)) continue;
      stale.push({
        slug,
        id: String(k.id ?? '?'),
        label: String(k.label ?? ''),
        lastUpdated: dates.lastUpdated ?? null,
        ageDays: kpiAgeDays(dates, now),
      });
    }
  }

  // Undated first (they are the least trustworthy), then oldest first.
  stale.sort((a, b) => (b.ageDays ?? Infinity) - (a.ageDays ?? Infinity) || a.slug.localeCompare(b.slug));
  return { liveCount, stale };
}

export function collectFreshness(now: Date, root: string = ROOT): TrackerFreshness[] {
  const trackersDir = join(root, 'trackers');
  const out: TrackerFreshness[] = [];

  for (const slug of readdirSync(trackersDir)) {
    const configPath = join(trackersDir, slug, 'tracker.json');
    if (!existsSync(configPath)) continue;

    let config: {
      status?: string;
      frozen?: unknown;
      ai?: { updatePolicy?: { escalation?: number[] }; updateIntervalDays?: number };
    };
    try {
      config = JSON.parse(readFileSync(configPath, 'utf8'));
    } catch {
      continue;
    }
    if (config.status !== 'active' || config.frozen) continue;

    // The slowest step of the escalation ladder is the real deadline: a quiet
    // tracker is allowed to drift out to it before anything is wrong.
    const escalation = config.ai?.updatePolicy?.escalation;
    const cadenceDays =
      escalation && escalation.length
        ? Math.max(...escalation)
        : (config.ai?.updateIntervalDays ?? 1);

    let lastRun: string | null = null;
    try {
      const log = JSON.parse(
        readFileSync(join(trackersDir, slug, 'data', 'update-log.json'), 'utf8'),
      );
      lastRun = typeof log.lastRun === 'string' && log.lastRun ? log.lastRun : null;
    } catch {
      lastRun = null;
    }

    let daysSince: number | null = null;
    if (lastRun) {
      const parsed = new Date(lastRun);
      if (!Number.isNaN(parsed.getTime())) {
        daysSince = Math.floor((now.getTime() - parsed.getTime()) / 86_400_000);
      }
    }

    out.push({
      slug,
      lastRun,
      daysSince,
      cadenceDays,
      overdueRatio: daysSince === null ? null : daysSince / Math.max(cadenceDays, 1),
    });
  }

  return out;
}

export function evaluate(trackers: TrackerFreshness[], kpis?: KpiFreshness): FreshnessReport {
  const reasons: string[] = [];

  // Unknown lastRun counts as stale — a tracker we cannot date is not evidence
  // of health.
  const withDays = trackers.filter((t) => t.daysSince !== null) as Array<
    TrackerFreshness & { daysSince: number }
  >;

  const sorted = [...withDays].sort((a, b) => a.daysSince - b.daysSince);
  const freshest = sorted[0] ?? null;
  const stalest = sorted[sorted.length - 1] ?? null;

  // Stale relative to its own cadence, not a flat day count. An unknown
  // lastRun counts as stale — a tracker we cannot date is not evidence of
  // health.
  const staleTrackers = trackers.filter(
    (t) => t.overdueRatio === null || t.overdueRatio > STALE_CADENCE_FACTOR,
  );
  const staleCount = staleTrackers.length;

  if (trackers.length === 0) {
    reasons.push('No active trackers found — cannot assess freshness');
  } else {
    // Primary signal: is anything moving at all?
    if (!freshest) {
      reasons.push('No active tracker has a usable lastRun timestamp');
    } else if (freshest.daysSince > GLOBAL_STALE_DAYS) {
      reasons.push(
        `Nothing updated in ${freshest.daysSince}d — the freshest active tracker is ` +
          `${freshest.slug} (limit ${GLOBAL_STALE_DAYS}d). The pipeline is not writing data.`,
      );
    }

    // Secondary signal: a slow bleed where most of the fleet drifts past its
    // horizon while a couple of trackers keep the primary check satisfied.
    const ratio = staleCount / trackers.length;
    if (ratio >= STALE_TRACKER_RATIO) {
      reasons.push(
        `${staleCount}/${trackers.length} active trackers (${Math.round(ratio * 100)}%) ` +
          `are more than ${STALE_CADENCE_FACTOR}x past their own configured cadence.`,
      );
    }
  }

  // Tertiary signal: the figures in the hero strip. A tracker whose events
  // move while its KPIs sit unchanged for months looks fresh to the checks
  // above and is not.
  if (kpis && kpis.liveCount > 0) {
    const ratio = kpis.stale.length / kpis.liveCount;
    if (kpis.stale.length > 0 && ratio >= KPI_STALE_RATIO) {
      reasons.push(
        `${kpis.stale.length}/${kpis.liveCount} KPIs on live trackers (${Math.round(ratio * 100)}%) ` +
          `were last verified more than ${KPI_STALE_DAYS}d ago or carry no date (${splitText(kpis)}).`,
      );
    }
  }

  return {
    kpis,
    healthy: reasons.length === 0,
    reasons,
    activeCount: trackers.length,
    staleCount,
    freshest,
    stalest,
    trackers,
  };
}

function main(): void {
  let trackers: TrackerFreshness[];
  try {
    trackers = collectFreshness(new Date());
  } catch (err) {
    console.error('[freshness] Could not read trackers:', (err as Error).message);
    process.exit(2);
  }

  let kpis: KpiFreshness | undefined;
  try {
    kpis = collectStaleKpis(new Date());
  } catch (err) {
    console.error('[freshness] Could not read KPIs:', (err as Error).message);
    process.exit(2);
  }

  const report = evaluate(trackers, kpis);

  console.log(`[freshness] Active trackers: ${report.activeCount}`);
  if (report.freshest) {
    console.log(
      `[freshness] Freshest: ${report.freshest.slug} (${report.freshest.daysSince}d ago)`,
    );
  }
  if (report.stalest) {
    console.log(
      `[freshness] Stalest: ${report.stalest.slug} (${report.stalest.daysSince}d ago)`,
    );
  }
  console.log(
    `[freshness] Past ${STALE_CADENCE_FACTOR}x own cadence: ${report.staleCount}/${report.activeCount}`,
  );

  console.log(
    `[freshness] Live KPIs older than ${KPI_STALE_DAYS}d or undated: ${kpis.stale.length}/${kpis.liveCount} (${splitText(kpis)})`,
  );
  for (const k of kpis.stale) {
    console.log(
      `[freshness]   stale KPI ${k.slug}/${k.id} — ${k.ageDays === null ? 'undated' : `${k.ageDays}d`} — ${k.label}`,
    );
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderKpiSummary(kpis));
  }

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `healthy=${report.healthy}\n` +
        `summary=${report.reasons.join(' | ') || 'All good'}\n` +
        `freshest_days=${report.freshest?.daysSince ?? -1}\n` +
        `stale_count=${report.staleCount}\n` +
        `active_count=${report.activeCount}\n` +
        `kpi_stale_count=${kpis.stale.length}\n` +
        `kpi_undated_count=${splitStaleKpis(kpis).undated}\n` +
        `kpi_old_count=${splitStaleKpis(kpis).old}\n` +
        `kpi_live_count=${kpis.liveCount}\n`,
    );
  }

  // exitCode, not process.exit(): the stale-KPI list runs to a thousand
  // lines, and exiting with a piped stdout still buffered cut it in half.
  if (report.healthy) {
    console.log('[freshness] OK — data is moving');
    process.exitCode = 0;
    return;
  }

  for (const r of report.reasons) console.error(`[freshness] STALE: ${r}`);
  process.exitCode = 1;
}

/** Per-tracker table of stale live KPIs for the step summary, worst first. */
export function renderKpiSummary(kpis: KpiFreshness): string {
  const lines = [
    `### Live KPIs older than ${KPI_STALE_DAYS} days`,
    '',
    `${kpis.stale.length} of ${kpis.liveCount} KPIs on live trackers (${splitText(kpis)}). Every one is listed in the step log.`,
    '',
  ];
  if (kpis.stale.length === 0) return lines.join('\n') + '\n';
  const byTracker = new Map<string, StaleKpi[]>();
  for (const k of kpis.stale) byTracker.set(k.slug, [...(byTracker.get(k.slug) ?? []), k]);
  lines.push('| Tracker | Stale KPIs | Undated | Oldest |', '|---|---|---|---|');
  const rows = [...byTracker.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  for (const [slug, list] of rows) {
    const oldest = list[0];
    const age = oldest.ageDays === null ? 'undated' : `${oldest.ageDays}d`;
    const undated = list.filter((k) => k.ageDays === null).length;
    lines.push(`| ${slug} | ${list.length} | ${undated} | ${oldest.id} (${age}) |`);
  }
  return lines.join('\n') + '\n\n';
}

// Only run when executed directly, so the exported helpers stay importable.
if (process.argv[1] && process.argv[1].includes('check-data-freshness')) {
  main();
}
