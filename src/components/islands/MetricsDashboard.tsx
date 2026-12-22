import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { t, getPreferredLocale } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import IslandErrorBoundary from './shared/IslandErrorBoundary';
import { IslandErrorFallback } from './shared/IslandErrorFallback';
import {
  LatencyPanel, AudiencePanel, QuotaStrip,
  type AudienceFileLite, type QuotaFileLite,
} from './metrics/ObservabilityPanels';
import type { LatencyFile } from '../../lib/latency';
import { DeciderShadowPanel } from './metrics/DeciderShadowPanel';
import { SocialEngagementPanel } from './metrics/SocialEngagementPanel';
import { TrafficPanel, isTrafficFile } from './metrics/TrafficPanel';
import { HistoryPanel } from './metrics/HistoryPanel';
import { parseTrafficHistory, type TrafficHistoryLite } from '../../lib/metrics-history';
import {
  SelfHealPanel, parseSelfHealFile, parseHeroFreshness, parseKpiContradictions,
  type SelfHealFileLite, type HeroFreshnessLite, type KpiContradictionsLite,
} from './metrics/SelfHealPanel';
import type { TrafficFile } from '../../../scripts/metrics/traffic-core';
import type { SocialEngagementFile } from '../../lib/schemas';
import type { ShadowFile } from '../../../scripts/lib/decider-shadow';

/* ── Types ── */

interface MetricsIndexEntry {
  file: string;
  timestamp: string;
  status: 'success' | 'failure' | 'degraded';
  trackerCount: number;
  errorCount: number;
  pipeline?: 'nightly' | 'hourly' | 'seed' | 'init';
}

interface ValidationError {
  tracker: string;
  file: string;
  field: string;
  message: string;
}

interface InventoryRow {
  kpis: number;
  timeline: number;
  mapPoints: number;
  mapLines: number;
  claims: number;
  political: number;
  casualties: number;
  events: number;
}

interface MetricsRun {
  timestamp: string;
  status: 'success' | 'failure' | 'degraded';
  trigger: 'schedule' | 'workflow_dispatch';
  trackersResolved: string[];
  validation: {
    jsonValid: boolean;
    schemaValid: boolean;
    errors: ValidationError[];
    fixAgentInvoked?: boolean;
    fixAgentResult?: 'success' | 'failure';
    errorsBeforeFix?: number;
    errorsAfterFix?: number;
  };
  inventory: Record<string, InventoryRow>;
}

interface DayBucket {
  date: string;
  runs: number;
  hasFailure: boolean;
}

/* ── Constants ── */

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
const FONT_MONO = "'JetBrains Mono', monospace";
/**
 * Red text that is legible on --accent-red-dim: --accent-red itself is 3.9:1
 * there, under the 4.5:1 AA minimum (A11Y-05). Same value as the mobile
 * story LIVE badge.
 */
const RED_ON_DIM = '#ff7b6b';
/** White on --accent-blue is 3.2:1; this blue gives 5.3:1 (A11Y-05). */
const ACTIVE_BG = '#2471a3';
const FONT_SERIF = "'Cormorant Garamond', serif";
const FONT_SANS = "'DM Sans', sans-serif";
const INVENTORY_KEYS: (keyof InventoryRow)[] = [
  'kpis', 'timeline', 'mapPoints', 'mapLines', 'claims', 'political', 'casualties', 'events',
];
const INVENTORY_COLORS: Record<string, string> = {
  kpis: '#3498db',
  timeline: '#a86cc1',
  mapPoints: '#2ecc71',
  mapLines: '#1abc9c',
  claims: '#f39c12',
  political: '#e74c3c',
  casualties: '#e67e22',
  events: '#9b59b6',
};

/* ── Keyframes injected once ── */

const STYLE_ID = 'metrics-dashboard-keyframes';

function ensureKeyframes() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    @keyframes md-fadeSlideIn {
      from { opacity: 0; transform: translateY(-8px); }
      to   { opacity: 1; transform: translateY(0); }
    }
    @keyframes md-pulse {
      0%, 100% { opacity: 1; }
      50%      { opacity: 0.4; }
    }
    @keyframes md-barAppear {
      from { transform: scaleY(0); }
      to   { transform: scaleY(1); }
    }
  `;
  document.head.appendChild(style);
}

/* ── Helpers ── */

function relativeTime(iso: string): string {
  const locale = getPreferredLocale();
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return t('metrics.justNow', locale);
  if (mins < 60) return `${mins}${t('metrics.mAgo', locale)}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}${t('metrics.hAgo', locale)}`;
  const days = Math.floor(hours / 24);
  return days === 1 ? `1 ${t('metrics.dayAgo', locale)}` : `${days} ${t('metrics.daysAgo', locale)}`;
}

function formatFullDate(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function dateKey(iso: string): string {
  return iso.slice(0, 10);
}

/* ── Summary computation ── */

interface SummaryStats {
  totalRuns: number;
  successCount: number;
  successRate: number;
  lastRunIso: string;
  lastRunRelative: string;
  totalSchemaErrors: number;
  allPassing: boolean;
}

function computeSummary(entries: MetricsIndexEntry[]): SummaryStats {
  const total = entries.length;
  const successes = entries.filter(e => e.status === 'success').length;
  const rate = total > 0 ? (successes / total) * 100 : 100;
  const totalErrors = entries.reduce((sum, e) => sum + e.errorCount, 0);
  const sorted = [...entries].sort((a, b) =>
    new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  const latest = sorted[0];
  return {
    totalRuns: total,
    successCount: successes,
    successRate: rate,
    lastRunIso: latest?.timestamp ?? '',
    lastRunRelative: latest ? relativeTime(latest.timestamp) : 'N/A',
    totalSchemaErrors: totalErrors,
    allPassing: latest?.status === 'success',
  };
}

/* ── 30-day calendar computation ── */

function build30DayCalendar(entries: MetricsIndexEntry[]): DayBucket[] {
  const bucketMap = new Map<string, DayBucket>();
  for (const e of entries) {
    const dk = dateKey(e.timestamp);
    const existing = bucketMap.get(dk);
    if (existing) {
      existing.runs++;
      if (e.status === 'failure') existing.hasFailure = true;
    } else {
      bucketMap.set(dk, { date: dk, runs: 1, hasFailure: e.status === 'failure' });
    }
  }

  const today = new Date();
  const days: DayBucket[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dk = d.toISOString().slice(0, 10);
    days.push(bucketMap.get(dk) ?? { date: dk, runs: 0, hasFailure: false });
  }
  return days;
}

/* ── Inventory helpers ── */

function inventoryTotal(inv: InventoryRow): number {
  return INVENTORY_KEYS.reduce((s, k) => s + inv[k], 0);
}

/* ══════════════════════════════════════════════════
   Section 1: System Status Banner
   ══════════════════════════════════════════════════ */

function SystemStatusBanner({ summary }: { summary: SummaryStats }) {
  const locale = useLocale();
  const isHealthy = summary.allPassing;
  const borderColor = isHealthy ? 'var(--accent-green)' : 'var(--accent-red)';
  const dotColor = borderColor;
  const label = isHealthy ? t('metrics.allOperational', locale) : t('metrics.serviceDegraded', locale);

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderLeft: `4px solid ${borderColor}`,
      borderRadius: '8px',
      padding: '1.25rem 1.5rem',
      marginBottom: '1.5rem',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: '0.75rem',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <span style={{
          width: '10px',
          height: '10px',
          borderRadius: '50%',
          background: dotColor,
          boxShadow: `0 0 8px ${dotColor}`,
          display: 'inline-block',
          flexShrink: 0,
          animation: isHealthy ? 'none' : 'md-pulse 1.5s ease-in-out infinite',
        }} />
        <span style={{
          fontFamily: FONT_SANS,
          fontSize: '1rem',
          fontWeight: 600,
          color: 'var(--text-primary)',
        }}>
          {label}
        </span>
      </div>
      {summary.lastRunIso && (
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.7rem',
          color: 'var(--text-muted)',
          letterSpacing: '0.03em',
        }}>
          {t('metrics.lastSuccessfulUpdate', locale)} {formatFullDate(summary.lastRunIso)}
        </span>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════
   Section 2: KPI Summary Row
   ══════════════════════════════════════════════════ */

function KpiCard({ label, value, color, subtext }: {
  label: string;
  value: string;
  color?: string;
  subtext?: string;
}) {
  return (
    <div style={{
      background: 'var(--bg-card)',
      padding: '1.25rem',
      position: 'relative',
      overflow: 'hidden',
      transition: 'background 0.2s',
    }}>
      <div style={{
        fontFamily: FONT_MONO,
        fontSize: '0.6rem',
        letterSpacing: '0.12em',
        textTransform: 'uppercase' as const,
        color: 'var(--text-muted)',
        marginBottom: '0.5rem',
      }}>
        {label}
      </div>
      <div style={{
        fontFamily: FONT_SERIF,
        fontSize: '2rem',
        fontWeight: 700,
        lineHeight: 1,
        marginBottom: '0.35rem',
        color: color ?? 'var(--text-primary)',
      }}>
        {value}
      </div>
      {subtext && (
        <div style={{
          fontFamily: FONT_SANS,
          fontSize: '0.68rem',
          color: 'var(--text-muted)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap' as const,
        }}>
          {subtext}
        </div>
      )}
    </div>
  );
}

function KpiSummaryRow({ summary }: { summary: SummaryStats }) {
  const locale = useLocale();
  const rateColor = summary.successRate >= 90
    ? 'var(--accent-green)'
    : summary.successRate >= 70
      ? 'var(--accent-amber)'
      : 'var(--accent-red)';

  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(4, 1fr)',
      gap: '1px',
      background: 'var(--border)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      overflow: 'hidden',
      marginBottom: '1.5rem',
    }}>
      <KpiCard
        label={t('metrics.totalRuns', locale)}
        value={String(summary.totalRuns)}
        subtext={`${summary.successCount} ${t('metrics.successful', locale)}`}
      />
      <KpiCard
        label={t('metrics.successRate', locale)}
        value={`${summary.successRate.toFixed(0)}%`}
        color={rateColor}
        subtext={`${summary.totalRuns - summary.successCount} ${t('metrics.failures', locale)}`}
      />
      <KpiCard
        label={t('metrics.lastRun', locale)}
        value={summary.lastRunRelative}
        color="var(--accent-blue)"
        subtext={summary.lastRunIso ? formatShortDate(summary.lastRunIso) : undefined}
      />
      <KpiCard
        label={t('metrics.schemaErrors', locale)}
        value={String(summary.totalSchemaErrors)}
        color={summary.totalSchemaErrors > 0 ? 'var(--accent-red)' : 'var(--accent-green)'}
        subtext={`${t('metrics.across', locale)} ${summary.totalRuns} ${t('metrics.runs', locale)}`}
      />
    </div>
  );
}

/* ══════════════════════════════════════════════════
   Section 3: Uptime Calendar (30 days)
   ══════════════════════════════════════════════════ */

function UptimeCalendar({ entries }: { entries: MetricsIndexEntry[] }) {
  const locale = useLocale();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const days = useMemo(() => build30DayCalendar(entries), [entries]);

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      padding: '1.25rem 1.5rem',
      marginBottom: '1.5rem',
    }}>
      <div style={{
        fontFamily: FONT_MONO,
        fontSize: '0.6rem',
        letterSpacing: '0.12em',
        textTransform: 'uppercase' as const,
        color: 'var(--text-muted)',
        marginBottom: '1rem',
      }}>
        {t('metrics.runHistory30d', locale)}
      </div>

      <div style={{
        display: 'flex',
        gap: '3px',
        alignItems: 'flex-end',
        height: '40px',
        position: 'relative',
      }}>
        {days.map((day, i) => {
          const barColor = day.runs === 0
            ? 'var(--border-light)'
            : day.hasFailure
              ? 'var(--accent-red)'
              : 'var(--accent-green)';
          const barHeight = day.runs === 0 ? '4px' : '100%';
          const isHovered = hoveredIdx === i;

          return (
            <div
              key={day.date}
              style={{
                flex: 1,
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-end',
                position: 'relative',
                cursor: 'default',
              }}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <div style={{
                width: '100%',
                height: barHeight,
                background: barColor,
                borderRadius: '2px 2px 0 0',
                opacity: isHovered ? 1 : 0.8,
                transition: 'opacity 0.15s',
                transformOrigin: 'bottom',
                animation: `md-barAppear 0.4s ease ${i * 0.02}s both`,
              }} />

              {/* Tooltip */}
              {isHovered && (
                <div style={{
                  position: 'absolute',
                  bottom: 'calc(100% + 8px)',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  background: '#1a1d28',
                  border: '1px solid var(--border-light)',
                  borderRadius: '6px',
                  padding: '6px 10px',
                  whiteSpace: 'nowrap' as const,
                  zIndex: 20,
                  pointerEvents: 'none',
                  animation: 'md-fadeSlideIn 0.15s ease',
                }}>
                  <div style={{
                    fontFamily: FONT_MONO,
                    fontSize: '0.7rem',
                    color: 'var(--text-primary)',
                    marginBottom: '2px',
                  }}>
                    {new Date(day.date + 'T12:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', weekday: 'short',
                    })}
                  </div>
                  <div style={{
                    fontFamily: FONT_MONO,
                    fontSize: '0.65rem',
                    color: day.runs === 0
                      ? 'var(--text-muted)'
                      : day.hasFailure
                        ? 'var(--accent-red)'
                        : 'var(--accent-green)',
                  }}>
                    {day.runs === 0
                      ? t('metrics.noRuns', locale)
                      : day.hasFailure
                        ? `${day.runs} run${day.runs > 1 ? 's' : ''} \u00b7 ${t('metrics.failure', locale)}`
                        : `${day.runs} run${day.runs > 1 ? 's' : ''} \u00b7 ${t('metrics.allPassed', locale)}`}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Date labels */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        marginTop: '6px',
      }}>
        <span style={{ fontFamily: FONT_MONO, fontSize: '0.55rem', color: 'var(--text-muted)' }}>
          {new Date(days[0].date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
        </span>
        <span style={{ fontFamily: FONT_MONO, fontSize: '0.55rem', color: 'var(--text-muted)' }}>
          {t('metrics.today', locale)}
        </span>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   Section 4: Per-Tracker Health Table
   ══════════════════════════════════════════════════ */

function TrackerHealthTable({ latestRun }: { latestRun: MetricsRun | null }) {
  if (!latestRun) return null;
  const inventoryEntries = Object.entries(latestRun.inventory);
  if (inventoryEntries.length === 0) return null;

  // Compute max total for bar scaling
  const maxTotal = Math.max(...inventoryEntries.map(([, inv]) => inventoryTotal(inv)), 1);

  // Compute peer average for events
  const eventCounts = inventoryEntries.map(([, inv]) => inv.events);
  const avgEvents = eventCounts.reduce((s, c) => s + c, 0) / eventCounts.length;

  // Sort by total descending
  const sorted = [...inventoryEntries].sort(
    (a, b) => inventoryTotal(b[1]) - inventoryTotal(a[1]),
  );

  const thBase: React.CSSProperties = {
    textAlign: 'left',
    padding: '0.65rem 1rem',
    fontFamily: FONT_MONO,
    fontSize: '0.6rem',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: 'var(--text-muted)',
    borderBottom: '1px solid var(--border)',
    whiteSpace: 'nowrap',
  };

  const tdBase: React.CSSProperties = {
    padding: '0.65rem 1rem',
    fontFamily: FONT_MONO,
    fontSize: '0.75rem',
    color: 'var(--text-primary)',
    borderBottom: '1px solid var(--border)',
    verticalAlign: 'middle',
  };

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      overflow: 'hidden',
      marginBottom: '1.5rem',
    }}>
      <div style={{
        padding: '1rem 1.25rem 0.75rem',
        fontFamily: FONT_MONO,
        fontSize: '0.6rem',
        letterSpacing: '0.12em',
        textTransform: 'uppercase' as const,
        color: 'var(--text-muted)',
      }}>
        Per-Tracker Data Health
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{
          width: '100%',
          borderCollapse: 'collapse',
          minWidth: '600px',
        }}>
          <thead>
            <tr>
              <th style={thBase}>Tracker</th>
              <th style={{ ...thBase, textAlign: 'right' }}>Items</th>
              <th style={{ ...thBase, width: '40%' }}>Distribution</th>
              <th style={{ ...thBase, textAlign: 'center' }}>Health</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(([tracker, inv]) => {
              const total = inventoryTotal(inv);
              const barWidth = (total / maxTotal) * 100;

              // Health assessment based on events count vs peers
              let healthColor = 'var(--accent-green)';
              let healthLabel = 'OK';
              if (inv.events === 0 && avgEvents > 2) {
                healthColor = 'var(--accent-red)';
                healthLabel = 'NO EVENTS';
              } else if (inv.events > 0 && inv.events < avgEvents * 0.3) {
                healthColor = 'var(--accent-amber)';
                healthLabel = 'LOW';
              }

              // Build stacked bar segments
              const segments: { key: string; width: number; color: string }[] = [];
              for (const k of INVENTORY_KEYS) {
                const pct = total > 0 ? (inv[k] / total) * barWidth : 0;
                if (pct > 0) {
                  segments.push({ key: k, width: pct, color: INVENTORY_COLORS[k] });
                }
              }

              return (
                <tr key={tracker} style={{ transition: 'background 0.15s' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-card-hover)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <td style={tdBase}>{tracker}</td>
                  <td style={{ ...tdBase, textAlign: 'right', color: 'var(--text-secondary)' }}>
                    {total}
                  </td>
                  <td style={{ ...tdBase, padding: '0.65rem 1rem' }}>
                    <div style={{
                      display: 'flex',
                      height: '8px',
                      borderRadius: '4px',
                      overflow: 'hidden',
                      background: 'var(--bg-secondary)',
                    }}>
                      {segments.map(seg => (
                        <div
                          key={seg.key}
                          style={{
                            width: `${seg.width}%`,
                            background: seg.color,
                            opacity: 0.85,
                          }}
                          title={`${seg.key}: ${inv[seg.key as keyof InventoryRow]}`}
                        />
                      ))}
                    </div>
                  </td>
                  <td style={{ ...tdBase, textAlign: 'center' }}>
                    <span style={{
                      fontFamily: FONT_MONO,
                      fontSize: '0.6rem',
                      fontWeight: 600,
                      letterSpacing: '0.06em',
                      padding: '2px 8px',
                      borderRadius: '3px',
                      background: healthColor === 'var(--accent-green)'
                        ? 'var(--accent-green-dim)'
                        : healthColor === 'var(--accent-amber)'
                          ? 'var(--accent-amber-dim)'
                          : 'var(--accent-red-dim)',
                      color: healthColor === 'var(--accent-red)' ? RED_ON_DIM : healthColor,
                    }}>
                      {healthLabel}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* Legend */}
      <div style={{
        padding: '0.75rem 1.25rem',
        borderTop: '1px solid var(--border)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '12px',
      }}>
        {INVENTORY_KEYS.map(k => (
          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span style={{
              width: '8px',
              height: '8px',
              borderRadius: '2px',
              background: INVENTORY_COLORS[k],
              opacity: 0.85,
              flexShrink: 0,
            }} />
            <span style={{
              fontFamily: FONT_MONO,
              fontSize: '0.55rem',
              color: 'var(--text-muted)',
              textTransform: 'capitalize' as const,
            }}>
              {k === 'mapPoints' ? 'points' : k === 'mapLines' ? 'lines' : k}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   Section 5: Run Log (expandable)
   ══════════════════════════════════════════════════ */

function RunLogEntry({ entry, onExpand, isExpanded, run, loadingRun }: {
  entry: MetricsIndexEntry;
  onExpand: () => void;
  isExpanded: boolean;
  run: MetricsRun | null;
  loadingRun: boolean;
}) {
  const isSuccess = entry.status === 'success';

  // Determine badge style: SUCCESS, FAILURE, or FIXED (if fix agent was invoked and succeeded)
  let badgeLabel = isSuccess ? 'SUCCESS' : 'FAILURE';
  let badgeBg = isSuccess ? 'var(--accent-green-dim)' : 'var(--accent-red-dim)';
  let badgeColor = isSuccess ? 'var(--accent-green)' : RED_ON_DIM;

  // We can only know about fix-agent from the expanded run data
  if (run?.validation.fixAgentInvoked && run.validation.fixAgentResult === 'success') {
    badgeLabel = 'FIXED';
    badgeBg = 'var(--accent-amber-dim)';
    badgeColor = 'var(--accent-amber)';
  }

  return (
    <div data-run-entry={entry.timestamp} style={{
      borderBottom: '1px solid var(--border)',
    }}>
      {/* Summary row */}
      <button
        onClick={onExpand}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          padding: '0.85rem 1.25rem',
          background: isExpanded ? 'var(--bg-card-hover)' : 'var(--bg-card)',
          border: 'none',
          cursor: 'pointer',
          width: '100%',
          textAlign: 'left',
          transition: 'background 0.15s',
          flexWrap: 'wrap',
        }}
        onMouseEnter={e => {
          if (!isExpanded) (e.currentTarget as HTMLElement).style.background = 'var(--bg-card-hover)';
        }}
        onMouseLeave={e => {
          if (!isExpanded) (e.currentTarget as HTMLElement).style.background = 'var(--bg-card)';
        }}
      >
        {/* Expand indicator */}
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.65rem',
          color: 'var(--text-muted)',
          width: '12px',
          textAlign: 'center',
          flexShrink: 0,
          transition: 'transform 0.2s',
          transform: isExpanded ? 'rotate(90deg)' : 'none',
        }}>
          {'\u25B6'}
        </span>

        {/* Date/time */}
        <div style={{ minWidth: '120px' }}>
          <div style={{
            fontFamily: FONT_MONO,
            fontSize: '0.75rem',
            color: 'var(--text-primary)',
            lineHeight: 1.3,
          }}>
            {formatShortDate(entry.timestamp)}
          </div>
          <div style={{
            fontFamily: FONT_MONO,
            fontSize: '0.65rem',
            color: 'var(--text-muted)',
            lineHeight: 1.3,
          }}>
            {formatTime(entry.timestamp)}
          </div>
        </div>

        {/* Status badge */}
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.6rem',
          fontWeight: 600,
          letterSpacing: '0.06em',
          padding: '3px 10px',
          borderRadius: '3px',
          background: badgeBg,
          color: badgeColor,
        }}>
          {badgeLabel}
        </span>

        {/* Pipeline badge */}
        {(() => {
          const pipeline = entry.pipeline ?? 'nightly';
          const pipelineColors: Record<string, { bg: string; color: string }> = {
            nightly: { bg: 'rgba(155, 89, 182, 0.15)', color: '#b98ce0' },
            hourly: { bg: 'rgba(52, 152, 219, 0.15)', color: '#5dade2' },
            seed: { bg: 'rgba(46, 204, 113, 0.15)', color: '#58d68d' },
            init: { bg: 'rgba(243, 156, 18, 0.15)', color: '#f5b041' },
          };
          const style = pipelineColors[pipeline] ?? pipelineColors.nightly;
          return (
            <span style={{
              fontFamily: FONT_MONO,
              fontSize: '0.55rem',
              fontWeight: 600,
              letterSpacing: '0.06em',
              textTransform: 'uppercase' as const,
              padding: '2px 8px',
              borderRadius: '3px',
              background: style.bg,
              color: style.color,
            }}>
              {pipeline}
            </span>
          );
        })()}

        {/* Trigger badge */}
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.55rem',
          letterSpacing: '0.06em',
          textTransform: 'uppercase' as const,
          padding: '2px 8px',
          borderRadius: '3px',
          border: '1px solid var(--border)',
          color: 'var(--text-muted)',
          background: 'transparent',
        }}>
          {/* Infer trigger from entry: schedule entries come at regular times */}
          CRON
        </span>

        {/* Spacer */}
        <div style={{ flex: 1 }} />

        {/* Tracker count */}
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.65rem',
          color: 'var(--text-secondary)',
          padding: '2px 8px',
          background: 'var(--bg-secondary)',
          borderRadius: '4px',
        }}>
          {entry.trackerCount} trackers
        </span>

        {/* Error count */}
        {entry.errorCount > 0 && (
          <span style={{
            fontFamily: FONT_MONO,
            fontSize: '0.65rem',
            fontWeight: 600,
            color: RED_ON_DIM,
            padding: '2px 8px',
            background: 'var(--accent-red-dim)',
            borderRadius: '4px',
          }}>
            {entry.errorCount} error{entry.errorCount > 1 ? 's' : ''}
          </span>
        )}
      </button>

      {/* Expanded detail */}
      {isExpanded && (
        <div style={{
          padding: '1rem 1.25rem 1.25rem',
          background: 'var(--bg-secondary)',
          borderTop: '1px solid var(--border)',
          animation: 'md-fadeSlideIn 0.3s ease',
        }}>
          {loadingRun ? (
            <div style={{
              padding: '1.5rem',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontFamily: FONT_SANS,
              fontSize: '0.82rem',
            }}>
              Loading run details...
            </div>
          ) : run ? (
            <RunExpandedDetail run={run} />
          ) : (
            <div style={{
              padding: '1.5rem',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontFamily: FONT_SANS,
              fontSize: '0.82rem',
            }}>
              Failed to load run data
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function RunExpandedDetail({ run }: { run: MetricsRun }) {
  const inventoryEntries = Object.entries(run.inventory);

  const thStyle: React.CSSProperties = {
    textAlign: 'left',
    padding: '0.65rem 1rem',
    fontFamily: FONT_MONO,
    fontSize: '0.6rem',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: 'var(--text-muted)',
    borderBottom: '1px solid var(--border)',
    whiteSpace: 'nowrap',
  };

  const tdStyle: React.CSSProperties = {
    padding: '0.65rem 1rem',
    fontFamily: FONT_MONO,
    fontSize: '0.75rem',
    color: 'var(--text-primary)',
    borderBottom: '1px solid var(--border)',
  };

  return (
    <div>
      {/* Meta row */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        flexWrap: 'wrap',
        marginBottom: '1rem',
      }}>
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.6rem',
          letterSpacing: '0.1em',
          textTransform: 'uppercase' as const,
          color: 'var(--text-muted)',
        }}>
          Resolved:
        </span>
        {run.trackersResolved.map(t => (
          <span key={t} style={{
            fontFamily: FONT_MONO,
            fontSize: '0.65rem',
            padding: '2px 8px',
            borderRadius: '3px',
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            color: 'var(--text-primary)',
          }}>
            {t}
          </span>
        ))}

        {/* Fix agent badge */}
        {run.validation.fixAgentInvoked && (
          <span style={{
            fontFamily: FONT_MONO,
            fontSize: '0.6rem',
            fontWeight: 600,
            letterSpacing: '0.05em',
            textTransform: 'uppercase' as const,
            padding: '3px 10px',
            borderRadius: '3px',
            background: 'var(--accent-amber-dim)',
            color: 'var(--accent-amber)',
            border: '1px solid var(--accent-amber)',
          }}>
            Fix Agent: {run.validation.fixAgentResult}
            {run.validation.errorsBeforeFix != null &&
              ` (${run.validation.errorsBeforeFix} \u2192 ${run.validation.errorsAfterFix})`}
          </span>
        )}
      </div>

      {/* Validation errors */}
      {run.validation.errors.length > 0 && (
        <div style={{ marginBottom: '1.25rem' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '0.5rem',
          }}>
            <span style={{
              fontFamily: FONT_MONO,
              fontSize: '0.6rem',
              letterSpacing: '0.12em',
              textTransform: 'uppercase' as const,
              color: 'var(--accent-red)',
            }}>
              Validation Errors
            </span>
            <span style={{
              fontFamily: FONT_MONO,
              fontSize: '0.6rem',
              fontWeight: 600,
              padding: '1px 6px',
              borderRadius: '3px',
              background: 'var(--accent-red-dim)',
              color: RED_ON_DIM,
            }}>
              {run.validation.errors.length}
            </span>
          </div>
          <div style={{
            maxHeight: '240px',
            overflow: 'auto',
            border: '1px solid var(--border)',
            borderRadius: '6px',
          }}>
            <table style={{
              width: '100%',
              borderCollapse: 'collapse',
              background: 'var(--bg-card)',
            }}>
              <thead>
                <tr>
                  <th style={thStyle}>Tracker</th>
                  <th style={thStyle}>File</th>
                  <th style={thStyle}>Field</th>
                  <th style={thStyle}>Error</th>
                </tr>
              </thead>
              <tbody>
                {run.validation.errors.map((err, i) => (
                  <tr key={i}>
                    <td style={tdStyle}>{err.tracker}</td>
                    <td style={{ ...tdStyle, color: 'var(--accent-amber)' }}>{err.file}</td>
                    <td style={{ ...tdStyle, color: 'var(--accent-blue)' }}>{err.field}</td>
                    <td style={{
                      ...tdStyle,
                      color: 'var(--text-secondary)',
                      fontFamily: FONT_SANS,
                      fontSize: '0.75rem',
                    }}>
                      {err.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Data inventory table */}
      {inventoryEntries.length > 0 && (
        <div>
          <div style={{
            fontFamily: FONT_MONO,
            fontSize: '0.6rem',
            letterSpacing: '0.12em',
            textTransform: 'uppercase' as const,
            color: 'var(--text-muted)',
            marginBottom: '0.5rem',
          }}>
            Data Inventory
          </div>
          <div style={{
            overflow: 'auto',
            border: '1px solid var(--border)',
            borderRadius: '6px',
            maxHeight: '400px',
          }}>
            <table style={{
              width: '100%',
              borderCollapse: 'collapse',
              background: 'var(--bg-card)',
            }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
                <tr>
                  <th style={{ ...thStyle, background: 'var(--bg-card)' }}>Tracker</th>
                  {INVENTORY_KEYS.map(k => (
                    <th key={k} style={{
                      ...thStyle,
                      textAlign: 'right',
                      background: 'var(--bg-card)',
                    }}>
                      {k === 'mapPoints' ? 'Pts'
                        : k === 'mapLines' ? 'Lines'
                          : k.charAt(0).toUpperCase() + k.slice(1)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {inventoryEntries.map(([tracker, inv]) => (
                  <tr key={tracker}>
                    <td style={tdStyle}>{tracker}</td>
                    {INVENTORY_KEYS.map(k => {
                      const val = inv[k];
                      return (
                        <td key={k} style={{
                          ...tdStyle,
                          textAlign: 'right',
                          color: val > 0 ? 'var(--text-primary)' : 'var(--text-muted)',
                          opacity: val > 0 ? 1 : 0.35,
                        }}>
                          {val}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The run log is paginated: with 90 days of hourly + nightly runs it held
 * ~1,400 rows and made /metrics/ ~79,000 px tall (review 2026-12, F-10).
 * Newest first, RUN_LOG_PAGE_SIZE rows a page.
 */
export const RUN_LOG_PAGE_SIZE = 25;

/** Clamp `page` into range and return the slice bounds for it. Pure. */
export function runLogPage(total: number, page: number, size: number = RUN_LOG_PAGE_SIZE): {
  page: number; pageCount: number; start: number; end: number;
} {
  const pageCount = Math.max(1, Math.ceil(Math.max(0, total) / size));
  const p = Math.min(Math.max(0, Math.floor(page) || 0), pageCount - 1);
  return { page: p, pageCount, start: p * size, end: Math.min(total, (p + 1) * size) };
}

const pagerButtonStyle = (disabled: boolean): React.CSSProperties => ({
  fontFamily: FONT_MONO,
  fontSize: '0.6rem',
  fontWeight: 600,
  letterSpacing: '0.08em',
  padding: '6px 12px',
  borderRadius: '6px',
  border: '1px solid var(--border)',
  background: 'transparent',
  color: disabled ? 'var(--text-muted)' : 'var(--text-primary)',
  opacity: disabled ? 0.4 : 1,
  cursor: disabled ? 'default' : 'pointer',
});

export function RunLog({ entries, expandedTimestamp, loadedRuns, loadingTimestamp, onToggle, initialPage = 0 }: {
  entries: MetricsIndexEntry[];
  expandedTimestamp: string | null;
  loadedRuns: Map<string, MetricsRun>;
  loadingTimestamp: string | null;
  onToggle: (entry: MetricsIndexEntry) => void;
  initialPage?: number;
}) {
  const [requestedPage, setRequestedPage] = useState(initialPage);
  // A new filter (nightly / hourly / all) starts again from the newest runs.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    setRequestedPage(0);
  }, [entries]);
  const { page, pageCount, start, end } = runLogPage(entries.length, requestedPage);
  const visible = entries.slice(start, end);

  return (
    <div data-testid="run-log" style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      overflow: 'hidden',
      marginBottom: '1.5rem',
    }}>
      <div style={{
        padding: '1rem 1.25rem 0',
        fontFamily: FONT_MONO,
        fontSize: '0.6rem',
        letterSpacing: '0.12em',
        textTransform: 'uppercase' as const,
        color: 'var(--text-muted)',
        marginBottom: '0.75rem',
      }}>
        Run Log{entries.length > 0 && ` · ${entries.length.toLocaleString('en-US')} runs`}
      </div>
      {visible.map(entry => (
        <RunLogEntry
          key={entry.timestamp}
          entry={entry}
          isExpanded={expandedTimestamp === entry.timestamp}
          onExpand={() => onToggle(entry)}
          run={loadedRuns.get(entry.timestamp) ?? null}
          loadingRun={loadingTimestamp === entry.timestamp}
        />
      ))}
      {pageCount > 1 && (
        <nav
          aria-label="Run log pages"
          data-testid="run-log-pager"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            padding: '0.75rem 1.25rem',
            borderTop: '1px solid var(--border)',
            fontFamily: FONT_MONO,
            fontSize: '0.6rem',
            color: 'var(--text-muted)',
          }}
        >
          <button
            type="button"
            onClick={() => setRequestedPage(page - 1)}
            disabled={page === 0}
            style={pagerButtonStyle(page === 0)}
          >
            ‹ Newer
          </button>
          <span aria-live="polite">
            {start + 1}–{end} of {entries.length.toLocaleString('en-US')} · page {page + 1} / {pageCount}
          </span>
          <button
            type="button"
            onClick={() => setRequestedPage(page + 1)}
            disabled={page >= pageCount - 1}
            style={pagerButtonStyle(page >= pageCount - 1)}
          >
            Older ›
          </button>
        </nav>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════
   Section 6: Error Trend Chart
   ══════════════════════════════════════════════════ */

function ErrorTrendChart({ entries }: { entries: MetricsIndexEntry[] }) {
  const recent = useMemo(
    () => [...entries]
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .slice(-30),
    [entries],
  );

  const hasErrors = recent.some(r => r.errorCount > 0);
  if (!hasErrors || recent.length < 2) return null;

  const maxErrors = Math.max(...recent.map(r => r.errorCount), 1);
  const w = 600;
  const h = 100;
  const padX = 24;
  const padY = 16;
  const chartW = w - padX * 2;
  const chartH = h - padY * 2;
  const step = chartW / Math.max(recent.length - 1, 1);

  const points = recent.map((r, i) => ({
    x: padX + i * step,
    y: h - padY - (r.errorCount / maxErrors) * chartH,
    entry: r,
  }));

  const linePath = points.map(p => `${p.x},${p.y}`).join(' ');
  const areaPath = `${points[0].x},${h - padY} ${linePath} ${points[points.length - 1].x},${h - padY}`;

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      padding: '1.25rem 1.5rem',
      marginBottom: '1.5rem',
    }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        marginBottom: '0.75rem',
      }}>
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.6rem',
          letterSpacing: '0.12em',
          textTransform: 'uppercase' as const,
          color: 'var(--text-muted)',
        }}>
          Error Trend
        </span>
        <span style={{
          fontFamily: FONT_MONO,
          fontSize: '0.55rem',
          // No extra opacity: --text-muted is already the lightest colour that
          // passes WCAG AA contrast, and axe failed /metrics/ on this label once
          // the error-trend panel had runs to show.
          color: 'var(--text-muted)',
        }}>
          last {recent.length} runs
        </span>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        style={{
          width: '100%',
          maxWidth: '600px',
          display: 'block',
        }}
      >
        {/* Grid lines */}
        {[0.25, 0.5, 0.75, 1].map(frac => {
          const y = h - padY - frac * chartH;
          return (
            <line
              key={frac}
              x1={padX}
              y1={y}
              x2={w - padX}
              y2={y}
              stroke="var(--border)"
              strokeWidth="0.5"
              strokeDasharray="4 4"
            />
          );
        })}

        {/* Zero line */}
        <line
          x1={padX}
          y1={h - padY}
          x2={w - padX}
          y2={h - padY}
          stroke="var(--border-light)"
          strokeWidth="0.5"
        />

        {/* Area fill */}
        <polygon
          points={areaPath}
          fill="var(--accent-red)"
          opacity="0.1"
        />

        {/* Line */}
        <polyline
          points={linePath}
          fill="none"
          stroke="var(--accent-red)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Dots */}
        {points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={p.entry.errorCount > 0 ? 3.5 : 2.5}
            fill={p.entry.errorCount > 0 ? 'var(--accent-red)' : 'var(--accent-green)'}
            opacity={p.entry.errorCount > 0 ? 1 : 0.6}
          />
        ))}

        {/* Y axis labels */}
        <text
          x={padX - 4}
          y={padY + 4}
          textAnchor="end"
          fill="var(--text-muted)"
          fontSize="7"
          fontFamily={FONT_MONO}
        >
          {maxErrors}
        </text>
        <text
          x={padX - 4}
          y={h - padY + 3}
          textAnchor="end"
          fill="var(--text-muted)"
          fontSize="7"
          fontFamily={FONT_MONO}
        >
          0
        </text>

        {/* X axis labels: first and last */}
        <text
          x={points[0].x}
          y={h - 2}
          textAnchor="start"
          fill="var(--text-muted)"
          fontSize="7"
          fontFamily={FONT_MONO}
        >
          {formatShortDate(recent[0].timestamp)}
        </text>
        <text
          x={points[points.length - 1].x}
          y={h - 2}
          textAnchor="end"
          fill="var(--text-muted)"
          fontSize="7"
          fontFamily={FONT_MONO}
        >
          {formatShortDate(recent[recent.length - 1].timestamp)}
        </text>
      </svg>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   Main Component
   ══════════════════════════════════════════════════ */


// ── Build health (public/_health/status.json, written by scripts/generate-health.ts on every deploy) ──
// The file existed since the health script shipped and nothing read it; a
// write-only artefact is the pattern docs/silent-failure-patterns.md warns
// about. This strip is its first consumer.
interface HealthStatus {
  lastBuild: string;
  trackers: Record<string, { lastEvent: string | null; lastDigest: string | null; digestGap: number; lastUpdated: string | null }>;
  digestGaps: string[];
  healthy: boolean;
}

function HealthStrip({ health }: { health: HealthStatus }) {
  const trackerCount = Object.keys(health.trackers).length;
  const gaps = health.digestGaps.length;
  const built = new Date(health.lastBuild);
  const builtLabel = Number.isNaN(built.getTime()) ? health.lastBuild : built.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const color = health.healthy ? 'var(--accent-green)' : 'var(--accent-amber)';
  return (
    <div
      data-testid="health-strip"
      style={{
        display: 'flex', flexWrap: 'wrap', gap: '1.25rem', alignItems: 'center',
        padding: '0.6rem 1.25rem', marginBottom: '1rem',
        background: 'var(--bg-card)', border: '1px solid var(--border)', borderLeft: `3px solid ${color}`,
        fontFamily: "'JetBrains Mono', monospace", fontSize: '0.65rem', color: 'var(--text-secondary)',
      }}
    >
      <span style={{ color, fontWeight: 700, letterSpacing: '0.08em' }}>
        {health.healthy ? '● BUILD HEALTHY' : '● DIGEST GAPS'}
      </span>
      <span>Last build: {builtLabel}</span>
      <span>{trackerCount} trackers checked</span>
      <span style={{ color: gaps > 0 ? 'var(--accent-amber)' : undefined }}>
        {gaps} with digest gap{gaps === 1 ? '' : 's'}{gaps > 0 ? `: ${health.digestGaps.slice(0, 5).join(', ')}${gaps > 5 ? '…' : ''}` : ''}
      </span>
    </div>
  );
}

export default function MetricsDashboard() {
  return (
    <IslandErrorBoundary fallback={<IslandErrorFallback feature="the ingestion metrics dashboard" />}>
      <MetricsDashboardInner />
    </IslandErrorBoundary>
  );
}

function MetricsDashboardInner() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const locale = useLocale();
  const [index, setIndex] = useState<MetricsIndexEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedTimestamp, setExpandedTimestamp] = useState<string | null>(null);
  const [loadingTimestamp, setLoadingTimestamp] = useState<string | null>(null);
  const [loadedRuns, setLoadedRuns] = useState<Map<string, MetricsRun>>(new Map());
  const [latestRun, setLatestRun] = useState<MetricsRun | null>(null);
  const [pipelineFilter, setPipelineFilter] = useState<'all' | 'nightly' | 'hourly'>('all');
  const [latency, setLatency] = useState<LatencyFile | null>(null);
  const [audience, setAudience] = useState<AudienceFileLite | null>(null);
  const [quota, setQuota] = useState<QuotaFileLite | null>(null);
  const [deciderShadow, setDeciderShadow] = useState<ShadowFile | null>(null);
  const [engagement, setEngagement] = useState<SocialEngagementFile | null>(null);
  const [traffic, setTraffic] = useState<TrafficFile | null>(null);
  const [trafficHistory, setTrafficHistory] = useState<TrafficHistoryLite | null>(null);
  const [selfHeal, setSelfHeal] = useState<SelfHealFileLite | null>(null);
  const [heroFreshness, setHeroFreshness] = useState<HeroFreshnessLite | null>(null);
  const [kpiContradictions, setKpiContradictions] = useState<KpiContradictionsLite | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    ensureKeyframes();
    return () => { mountedRef.current = false; };
  }, []);

  // Fetch build health; absent on deploys older than generate-health.ts, and
  // that is fine: the strip simply does not render.
  useEffect(() => {
    fetch(`${BASE}/_health/status.json`)
      .then(r => (r.ok ? r.json() : null))
      .then((h: HealthStatus | null) => {
        if (!mountedRef.current || !h || typeof h !== 'object' || !('trackers' in h)) return;
        setHealth(h);
      })
      .catch(() => { /* strip stays hidden */ });
  }, []);

  // Daily observability files (O-01, AUD-03, AI-07). Each is optional: a
  // missing file leaves its panel saying "not collected yet".
  useEffect(() => {
    const load = <T,>(file: string, ok: (v: unknown) => v is T, set: (v: T) => void) =>
      fetch(`${BASE}/_metrics/${file}`)
        .then(r => (r.ok ? r.json() : null))
        .then((v: unknown) => { if (mountedRef.current && ok(v)) set(v); })
        .catch(() => { /* panel shows "not collected yet" */ });
    const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object';
    load<LatencyFile>('latency.json', (v): v is LatencyFile => isObj(v) && Array.isArray(v.stages), setLatency);
    load<AudienceFileLite>('audience.json', (v): v is AudienceFileLite => isObj(v) && Array.isArray(v.series) && isObj(v.totals), setAudience);
    load<QuotaFileLite>('quota.json', (v): v is QuotaFileLite => isObj(v) && 'latest' in v, setQuota);
    // Decision-model shadow mode (docs/proposals/decision-models.md); absent until decider-shadow.yml runs.
    load<ShadowFile>('decider-shadow.json', (v): v is ShadowFile => isObj(v) && isObj(v.days), setDeciderShadow);
    // Posts and interactions per channel × kind × week (scripts/metrics/social-engagement.ts).
    load<SocialEngagementFile>('social-engagement.json', (v): v is SocialEngagementFile =>
      isObj(v) && Array.isArray(v.rows) && Array.isArray(v.highlights) && isObj(v.followers) && isObj(v.sources) && isObj(v.coverageStart), setEngagement);
    // Website sessions by channel, entry page and depth (scripts/metrics/traffic.ts).
    load<TrafficFile>('traffic.json', isTrafficFile, setTraffic);
    // Self-heal watchdog record (#651) and the data monitors (#661); each parser
    // returns null for anything that is not its file, and the panel says "no data yet".
    const parsed = <T,>(file: string, parse: (v: unknown) => T | null, set: (v: T) => void) =>
      fetch(`${BASE}/_metrics/${file}`)
        .then(r => (r.ok ? r.json() : null))
        .then((v: unknown) => { const p = parse(v); if (mountedRef.current && p) set(p); })
        .catch(() => { /* panel shows "no data yet" */ });
    parsed('traffic-history.json', parseTrafficHistory, setTrafficHistory);
    parsed('self-heal.json', parseSelfHealFile, setSelfHeal);
    parsed('hero-freshness.json', parseHeroFreshness, setHeroFreshness);
    parsed('kpi-contradictions.json', parseKpiContradictions, setKpiContradictions);
  }, []);

  // Fetch index
  useEffect(() => {
    fetch(`${BASE}/_metrics/index.json`)
      .then(r => r.json())
      .then((data: MetricsIndexEntry[]) => {
        if (!mountedRef.current) return;
        setIndex(data);
        setLoading(false);

        // Auto-load the latest run for the health table
        const sorted = [...data].sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        );
        if (sorted.length > 0) {
          fetch(`${BASE}/_metrics/runs/${sorted[0].file}`)
            .then(r2 => r2.json())
            .then((run: MetricsRun) => {
              if (!mountedRef.current) return;
              setLatestRun(run);
              setLoadedRuns(prev => {
                const next = new Map(prev);
                next.set(sorted[0].timestamp, run);
                return next;
              });
            })
            .catch(() => {/* non-critical */});
        }
      })
      .catch(() => { if (mountedRef.current) setLoading(false); });
  }, []);

  const filteredEntries = useMemo(
    () => pipelineFilter === 'all'
      ? index
      : index.filter(e => (e.pipeline ?? 'nightly') === pipelineFilter),
    [index, pipelineFilter],
  );

  const sortedEntries = useMemo(
    () => [...filteredEntries].sort((a, b) =>
      new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    ),
    [filteredEntries],
  );

  const summary = useMemo(() => computeSummary(filteredEntries), [filteredEntries]);

  const handleToggle = useCallback(async (entry: MetricsIndexEntry) => {
    // Collapse if already expanded
    if (expandedTimestamp === entry.timestamp) {
      setExpandedTimestamp(null);
      return;
    }

    setExpandedTimestamp(entry.timestamp);

    // Already loaded
    if (loadedRuns.has(entry.timestamp)) return;

    // Fetch
    setLoadingTimestamp(entry.timestamp);
    try {
      const r = await fetch(`${BASE}/_metrics/runs/${entry.file}`);
      const data: MetricsRun = await r.json();
      if (!mountedRef.current) return;
      setLoadedRuns(prev => {
        const next = new Map(prev);
        next.set(entry.timestamp, data);
        return next;
      });
    } catch {
      // leave as null
    }
    if (mountedRef.current) setLoadingTimestamp(null);
  }, [expandedTimestamp, loadedRuns]);

  if (loading) {
    return (
      <div style={{
        padding: '4rem 2rem',
        textAlign: 'center',
        color: 'var(--text-muted)',
        fontFamily: FONT_SANS,
        fontSize: '0.85rem',
      }}>
        <div style={{
          width: '24px',
          height: '24px',
          border: '2px solid var(--border)',
          borderTopColor: 'var(--accent-blue)',
          borderRadius: '50%',
          animation: 'md-pulse 1s linear infinite',
          margin: '0 auto 1rem',
        }} />
        {t('metrics.loadingStatus', locale)}
      </div>
    );
  }

  if (index.length === 0) {
    return (
      <div style={{
        padding: '4rem 2rem',
        textAlign: 'center',
        color: 'var(--text-muted)',
        fontFamily: FONT_SANS,
        fontSize: '0.85rem',
      }}>
        {t('metrics.noRunsYet', locale)}
      </div>
    );
  }

  return (
    <div style={{ fontFamily: FONT_SANS }}>
      {/* Section 1: System Status Banner */}
      <SystemStatusBanner summary={summary} />

      {/* Build health from _health/status.json (E2.H6): digest gaps + last build */}
      {health && <HealthStrip health={health} />}

      {/* Claude Max quota from the nightly (AI-07) */}
      <QuotaStrip data={quota} />

      {/* Visits and social over time: the question people open this page with */}
      <HistoryPanel traffic={trafficHistory} social={engagement?.history ?? null} />

      {/* Pipeline filter pills */}
      <div style={{
        display: 'flex',
        gap: '4px',
        marginBottom: '1.5rem',
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: '8px',
        padding: '4px',
        width: 'fit-content',
      }}>
        {([
          { key: 'all' as const, label: t('metrics.filterAll', locale) },
          { key: 'nightly' as const, label: t('metrics.filterNightly', locale) },
          { key: 'hourly' as const, label: t('metrics.filterHourly', locale) },
        ]).map(({ key, label }) => {
          const isActive = pipelineFilter === key;
          return (
            <button
              key={key}
              onClick={() => setPipelineFilter(key)}
              style={{
                fontFamily: FONT_MONO,
                fontSize: '0.6rem',
                fontWeight: 600,
                letterSpacing: '0.08em',
                padding: '6px 14px',
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                transition: 'all 0.15s',
                background: isActive ? ACTIVE_BG : 'transparent',
                color: isActive ? '#fff' : 'var(--text-muted)',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Section 2: KPI Summary Row */}
      <KpiSummaryRow summary={summary} />

      {/* Self-heal watchdog and data monitors (#651, #661) */}
      <SelfHealPanel data={selfHeal} hero={heroFreshness} kpi={kpiContradictions} />

      {/* Latency SLO per stage (O-01) and audience series (AUD-03) */}
      <LatencyPanel data={latency} />
      <AudiencePanel data={audience} visits7d={traffic?.site?.['7d'].sessions ?? null} />
      <TrafficPanel data={traffic} />
      <SocialEngagementPanel data={engagement} />
      <DeciderShadowPanel data={deciderShadow} />

      {/* Section 3: Uptime Calendar */}
      <UptimeCalendar entries={filteredEntries} />

      {/* Section 4: Per-Tracker Health Table */}
      <TrackerHealthTable latestRun={latestRun} />

      {/* Section 5: Run Log */}
      <RunLog
        entries={sortedEntries}
        expandedTimestamp={expandedTimestamp}
        loadedRuns={loadedRuns}
        loadingTimestamp={loadingTimestamp}
        onToggle={handleToggle}
      />

      {/* Section 6: Error Trend Chart (conditional) */}
      <ErrorTrendChart entries={filteredEntries} />
    </div>
  );
}
