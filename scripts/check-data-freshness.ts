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
 * The KPI signal heals itself (#544, self-healing round 2026-12-19): the KPI
 * rotation (kpi-refresh.yml) re-verifies stale KPIs every day and grows when
 * the trend lags. So a stale share over the threshold alerts only when the
 * healing fails (scripts/kpi-refresh-trend.ts decideKpiAlarm): the share rose
 * or stayed flat for 3 days, the rotation updated nothing twice or stopped
 * running, or the projection slipped past 45 days. While it falls fast
 * enough the run is green and says so in the summary. Every run appends a
 * point to public/_metrics/freshness.json (the workflow commits it).
 *
 * Usage:
 *   npx tsx scripts/check-data-freshness.ts [--series f] [--rotation f] [--alert-out f] [--no-write] [--now ISO] [--root dir]
 *   npx tsx scripts/check-data-freshness.ts weekly-line [--series f]   (the Monday ops line, Spanish)
 *
 * Exit codes: 0 healthy or healing, 1 alert due (stale trackers, or the KPI
 * healing failed), 2 usage/read error.
 */

import { readFileSync, readdirSync, existsSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isStaleKpi, kpiAgeDays, KPI_STALE_DAYS } from '../src/lib/kpi-freshness';
import {
  SERIES_PATH, computeTrend, decideKpiAlarm, makePoint, readSeries, trendLine, upsertPoint, weeklyLine,
  type AdaptiveRecord, type FreshnessSeries, type KpiAlarmDecision, type KpiTrend, type RotationRun,
} from './kpi-refresh-trend';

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
  /**
   * Age in days of every live KPI that is not stale, for the pace and the
   * projection in scripts/kpi-refresh-trend.ts.
   */
  freshAges?: number[];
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
  /** The KPI reason, when the stale share is at or over the threshold (also in `reasons`). */
  kpiReason?: string;
  activeCount: number;
  staleCount: number;
  freshest: TrackerFreshness | null;
  stalest: TrackerFreshness | null;
  trackers: TrackerFreshness[];
  kpis?: KpiFreshness;
}

/**
 * Every KPI on an active live tracker that is older than KPI_STALE_DAYS or
 * undated, oldest first. Historical trackers, day counters and `static`
 * KPIs (fixed figures of a closed period) are exempt and not counted in
 * `liveCount` (see src/lib/kpi-freshness.ts).
 */
export function collectStaleKpis(now: Date, root: string = ROOT): KpiFreshness {
  const trackersDir = join(root, 'trackers');
  const stale: StaleKpi[] = [];
  const freshAges: number[] = [];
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

    for (const k of kpis as Array<{ id?: string; label?: string; lastUpdated?: string; dayCounter?: unknown; static?: unknown }>) {
      if (!k || typeof k !== 'object' || k.dayCounter || k.static === true) continue;
      liveCount++;
      const dates = { lastUpdated: typeof k.lastUpdated === 'string' ? k.lastUpdated : undefined };
      if (!isStaleKpi(dates, now)) {
        freshAges.push(kpiAgeDays(dates, now) ?? 0);
        continue;
      }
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
  return { liveCount, stale, freshAges };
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

  let kpiReason: string | undefined;
  // Tertiary signal: the figures in the hero strip. A tracker whose events
  // move while its KPIs sit unchanged for months looks fresh to the checks
  // above and is not.
  if (kpis && kpis.liveCount > 0) {
    const ratio = kpis.stale.length / kpis.liveCount;
    if (kpis.stale.length > 0 && ratio >= KPI_STALE_RATIO) {
      kpiReason =
        `${kpis.stale.length}/${kpis.liveCount} KPIs on live trackers (${Math.round(ratio * 100)}%) ` +
        `were last verified more than ${KPI_STALE_DAYS}d ago or carry no date (${splitText(kpis)}).`;
      reasons.push(kpiReason);
    }
  }

  return {
    kpis,
    kpiReason,
    healthy: reasons.length === 0,
    reasons,
    activeCount: trackers.length,
    staleCount,
    freshest,
    stalest,
    trackers,
  };
}

// ── KPI self-heal (#544) ──

export interface RotationState {
  runs: RotationRun[];
  adaptive: AdaptiveRecord | null;
  /** KPIs each tracker's last attempt could not find. */
  notFound: Record<string, string[]>;
}

/** public/_metrics/kpi-refresh.json, written by kpi-refresh.yml; empty when missing. */
export function readRotation(path: string): RotationState {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    const notFound: Record<string, string[]> = {};
    for (const [slug, t] of Object.entries((s?.trackers ?? {}) as Record<string, { notFound?: unknown }>)) {
      if (Array.isArray(t?.notFound) && t.notFound.length) notFound[slug] = t.notFound.map(String);
    }
    return { runs: Array.isArray(s?.runs) ? s.runs : [], adaptive: s?.adaptive ?? null, notFound };
  } catch {
    return { runs: [], adaptive: null, notFound: {} };
  }
}

/** "12-19 21/77 (10 changed, 11 verified)" for the last `n` runs, newest first. */
export function describeRuns(runs: RotationRun[], n = 3): string {
  const last = [...runs].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, n);
  if (!last.length) return 'no run recorded';
  return last
    .map((r) => `${r.at.slice(5, 10)}: ${r.changed + r.verified} of ${r.checked} KPIs on ${r.trackers} trackers (${r.changed} changed, ${r.verified} verified)`)
    .join(' · ');
}

/** What the rotation did and what it could not do, for the alert. */
export function selfHealLines(trend: KpiTrend, rotation: RotationState): string[] {
  const a = rotation.adaptive;
  const lines = [
    `Self-heal so far: the KPI rotation runs ${a ? `${a.count} trackers a day (${a.reason})` : 'at its default size (no adaptive decision recorded yet)'}.`,
    `Last rotation runs: ${describeRuns(rotation.runs)}.`,
  ];
  const nf = Object.entries(rotation.notFound).sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]));
  const total = nf.reduce((n, [, ids]) => n + ids.length, 0);
  const cant: string[] = [];
  if (total) {
    cant.push(
      `${total} KPIs the rotation looked for and could not confirm, on ${nf.length} trackers ` +
        `(${nf.slice(0, 5).map(([slug, ids]) => `${slug} ${ids.length}`).join(', ')}${nf.length > 5 ? ', …' : ''})`,
    );
  }
  if (a && a.count >= 20) cant.push('the rotation is at its cap of 20 trackers a day');
  if (!trend.belowThreshold) cant.push(`the pace needed is ${trend.neededPerDay} KPIs/day against ${trend.reVerifiedPerDay} now`);
  if (cant.length) lines.push(`Not fixed by itself: ${cant.join('; ')}.`);
  return lines;
}

export interface FreshnessVerdict {
  /** The job should be red: stale trackers, or the KPI healing failed. */
  alertDue: boolean;
  /** Send the ops alert and the issue comment now (at most once a day for the KPI part). */
  notify: boolean;
  /** Nothing is wrong and the KPI share is under the threshold: close the freshness issue. */
  closeIssue: boolean;
  /** Reasons other than the KPI share (tracker staleness). */
  otherReasons: string[];
  kpiFailing: boolean;
}

export function verdict(report: FreshnessReport, decision: KpiAlarmDecision): FreshnessVerdict {
  const otherReasons = report.reasons.filter((r) => r !== report.kpiReason);
  const kpiFailing = !!report.kpiReason && decision.state === 'failing';
  return {
    alertDue: otherReasons.length > 0 || kpiFailing,
    notify: otherReasons.length > 0 || (kpiFailing && decision.notify),
    closeIssue: otherReasons.length === 0 && !report.kpiReason && decision.recovered,
    otherReasons,
    kpiFailing,
  };
}

/** The ops alert / issue comment body (plain text, no run URL: ops-alert.sh adds it). */
export function renderAlert(report: FreshnessReport, v: FreshnessVerdict, trend: KpiTrend, decision: KpiAlarmDecision, rotation: RotationState): string {
  const lines: string[] = [];
  if (v.otherReasons.length) {
    lines.push('📉 Watchboard data is stale', '', ...v.otherReasons.map((r) => `- ${r}`), '');
    lines.push(`Freshest: ${report.freshest ? `${report.freshest.slug} (${report.freshest.daysSince}d ago)` : 'none'}`);
    lines.push(`Stale trackers: ${report.staleCount}/${report.activeCount}`);
  }
  if (v.kpiFailing) {
    if (lines.length) lines.push('');
    lines.push('📉 Stale KPIs are not healing by themselves', '', ...decision.reasons.map((r) => `- ${r}`), '');
    lines.push(`Now: ${trendLine(trend)}.`, ...selfHealLines(trend, rotation));
  } else if (report.kpiReason) {
    lines.push('', `KPIs (healing, no alert): ${trendLine(trend)}.`);
  }
  return lines.join('\n').trim() + '\n';
}

function main(): void {
  const args = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  // --root: another checkout (tests); the default is this repo.
  const root = arg('--root') ?? ROOT;
  const seriesPath = arg('--series') ?? join(root, SERIES_PATH);

  if (args[0] === 'weekly-line') {
    console.log(weeklyLine(readSeries(seriesPath, KPI_STALE_RATIO), arg('--now') ? new Date(arg('--now')!) : new Date()));
    return;
  }

  const now = arg('--now') ? new Date(arg('--now')!) : new Date();
  let trackers: TrackerFreshness[];
  try {
    trackers = collectFreshness(now, root);
  } catch (err) {
    console.error('[freshness] Could not read trackers:', (err as Error).message);
    process.exit(2);
  }

  let kpis: KpiFreshness | undefined;
  try {
    kpis = collectStaleKpis(now, root);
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

  // The trend, and whether the self-heal is keeping up.
  const rotation = readRotation(arg('--rotation') ?? join(root, 'public', '_metrics', 'kpi-refresh.json'));
  const series: FreshnessSeries = readSeries(seriesPath, KPI_STALE_RATIO);
  const profile = { live: kpis.liveCount, stale: kpis.stale.length, freshAges: kpis.freshAges ?? [] };
  const trend = computeTrend(series.points, profile, rotation.runs, now, KPI_STALE_RATIO);
  const decision = decideKpiAlarm({ trend, runs: rotation.runs, now, lastAlertDate: series.alarm.lastAlertDate });
  const v = verdict(report, decision);
  const today = now.toISOString().slice(0, 10);
  const next: FreshnessSeries = {
    ...series,
    updatedAt: now.toISOString(),
    points: upsertPoint(
      series.points,
      makePoint(now, kpis.liveCount, kpis.stale.length, splitStaleKpis(kpis).undated, profile.freshAges.filter((a) => a < 7).length),
    ),
    trend,
    alarm: {
      state: decision.state,
      lastAlertDate: v.kpiFailing && v.notify ? today : series.alarm.lastAlertDate,
      recoveredAt: decision.recovered && series.alarm.state !== 'ok' ? now.toISOString() : series.alarm.recoveredAt,
    },
  };
  if (!args.includes('--no-write')) {
    mkdirSync(dirname(seriesPath), { recursive: true });
    writeFileSync(seriesPath, JSON.stringify(next, null, 2) + '\n');
  }
  console.log(`[freshness] KPI trend: ${trendLine(trend)}`);
  console.log(`[freshness] KPI self-heal: ${decision.state}${decision.reasons.length ? ` — ${decision.reasons.join('; ')}` : ''}`);

  const alertText = renderAlert(report, v, trend, decision, rotation);
  const alertOut = arg('--alert-out');
  if (alertOut) {
    mkdirSync(dirname(alertOut), { recursive: true });
    writeFileSync(alertOut, alertText);
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderTrendSummary(trend, decision, rotation) + renderKpiSummary(kpis));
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
        `kpi_live_count=${kpis.liveCount}\n` +
        `kpi_state=${decision.state}\n` +
        `trend_line=${trendLine(trend)}\n` +
        `alert_due=${v.alertDue}\n` +
        `notify=${v.notify}\n` +
        `close_issue=${v.closeIssue}\n`,
    );
  }

  // exitCode, not process.exit(): the stale-KPI list runs to a thousand
  // lines, and exiting with a piped stdout still buffered cut it in half.
  if (!v.alertDue) {
    console.log(report.healthy
      ? '[freshness] OK — data is moving'
      : `[freshness] OK — KPIs ${decision.state}: ${trendLine(trend)} (no alert while the share falls fast enough)`);
    process.exitCode = 0;
    return;
  }

  for (const r of v.otherReasons) console.error(`[freshness] STALE: ${r}`);
  if (v.kpiFailing) for (const r of decision.reasons) console.error(`[freshness] KPIs NOT HEALING: ${r}`);
  process.exitCode = 1;
}

/** The self-heal section of the step summary. */
export function renderTrendSummary(trend: KpiTrend, decision: KpiAlarmDecision, rotation: RotationState): string {
  const fmt = (x: number | null) => (x === null ? '—' : `${x > 0 ? '+' : ''}${Math.round(x * 1000) / 10} pts`);
  const lines = [
    '### KPI self-heal',
    '',
    `- Now: ${trendLine(trend)}`,
    `- Change: ${fmt(trend.change3d)} in 3 days, ${fmt(trend.change7d)} in 7 days`,
    `- Alarm state: **${decision.state}**${decision.reasons.length ? ` — ${decision.reasons.join('; ')}` : ''}`,
    `- Rotation: ${rotation.adaptive ? `${rotation.adaptive.count} trackers/run — ${rotation.adaptive.reason}` : 'default size, no adaptive decision recorded yet'}`,
    `- Last runs: ${describeRuns(rotation.runs)}`,
    '',
  ];
  return lines.join('\n') + '\n';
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
