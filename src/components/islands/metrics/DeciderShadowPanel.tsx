/**
 * /metrics/ panel for the decision model's shadow mode
 * (docs/proposals/decision-models.md, "Modo sombra"). It reads
 *   public/_metrics/decider-shadow.json   scripts/decider-shadow.ts (decider-shadow.yml)
 * at runtime, like the other observability files, so runs after the last
 * deploy still show. A missing or empty file renders "no shadow runs yet",
 * never zeros and never an error.
 *
 * Nothing here decides anything: the panel shows how policy B would have
 * routed the light scan's candidates next to the keywords, how often each
 * agreed with the heavy scan, and whether the promotion gate is met.
 */
import type { CSSProperties } from 'react';
import type { DaySummary, ShadowFile } from '../../../../scripts/lib/decider-shadow';
import { Panel, cell, num, FONT_MONO, isStale } from './ObservabilityPanels';

export type ShadowDay = DaySummary & { latencyP50: number | null };

/* ── Pure helpers (tested) ── */

/** k of n as a percentage; null when there is nothing to divide by. */
export function percent(k: number, n: number): number | null {
  return n > 0 ? (100 * k) / n : null;
}

export function formatPercent(p: number | null): string {
  return p == null ? '—' : `${Math.round(p)}%`;
}

export function formatMs(ms: number | null): string {
  if (ms == null) return '—';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Days of the file, newest first. */
export function sortedDays(file: ShadowFile): [string, ShadowDay][] {
  return Object.entries(file.days ?? {}).sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0));
}

export interface ShadowTotals {
  days: number;
  daysWithData: number;
  runs: number;
  candidates: number;
  asked: number;
  transitions: Record<string, number>;
  vsHeavy: DaySummary['vsHeavy'];
}

/** A day "has data" when the shadow run re-routed at least one candidate on it. */
export function hasData(d: DaySummary): boolean {
  return (d.candidates ?? 0) > 0;
}

export function totals(file: ShadowFile): ShadowTotals {
  const t: ShadowTotals = {
    days: 0, daysWithData: 0, runs: 0, candidates: 0, asked: 0, transitions: {},
    vsHeavy: { n: 0, kwRight: 0, bRight: 0, droppedHeavyAgreed: 0, droppedHeavyDisagreed: 0 },
  };
  for (const [, d] of sortedDays(file)) {
    t.days++;
    if (hasData(d)) t.daysWithData++;
    t.runs += d.runs ?? 0;
    t.candidates += d.candidates ?? 0;
    t.asked += d.asked ?? 0;
    for (const [k, v] of Object.entries(d.transitions ?? {})) t.transitions[k] = (t.transitions[k] ?? 0) + v;
    const h = d.vsHeavy;
    if (h) {
      t.vsHeavy.n += h.n;
      t.vsHeavy.kwRight += h.kwRight;
      t.vsHeavy.bRight += h.bRight;
      t.vsHeavy.droppedHeavyAgreed += h.droppedHeavyAgreed;
      t.vsHeavy.droppedHeavyDisagreed += h.droppedHeavyDisagreed;
    }
  }
  return t;
}

/** Transitions split into what stayed, the two moves policy B makes, and anything else. */
export function splitTransitions(tr: Record<string, number>): { unchanged: number; rescued: number; dropped: number; other: number } {
  const out = { unchanged: 0, rescued: 0, dropped: 0, other: 0 };
  for (const [k, v] of Object.entries(tr ?? {})) {
    const [kw, b] = k.split('→');
    if (kw === b) out.unchanged += v;
    else if (kw === 'discard' && b === 'queue') out.rescued += v;
    else if (kw === 'queue' && b === 'discard') out.dropped += v;
    else out.other += v;
  }
  return out;
}

/*
 * Promotion gate. TODO: switch to src/lib/decider-gate.ts once it is merged
 * (written in parallel); until then the same three thresholds live here, read
 * from the proposal, so the panel and the gate cannot be compared yet.
 */
export const GATE = {
  minDays: 7,
  minPointsOverKeywords: 15,
  maxContradictedShare: 0.05,
  minDrops: 30,
} as const;

export type GateStatus = 'met' | 'not-met' | 'not-enough-data';

export interface GateCheck {
  id: 'days' | 'agreement' | 'drops';
  threshold: string;
  status: GateStatus;
  detail: string;
}

export interface GateResult {
  checks: GateCheck[];
  /** True only when every check is met. */
  met: boolean;
}

export function deciderGate(file: ShadowFile | null): GateResult {
  const t = totals(file ?? { version: 1, model: '', revision: '', lastWindowEnd: null, days: {} });
  const days: GateCheck = {
    id: 'days',
    threshold: `≥ ${GATE.minDays} days with data`,
    status: t.daysWithData >= GATE.minDays ? 'met' : 'not-enough-data',
    detail: `${t.daysWithData} day(s) with data`,
  };

  const kwPct = percent(t.vsHeavy.kwRight, t.vsHeavy.n);
  const bPct = percent(t.vsHeavy.bRight, t.vsHeavy.n);
  const agreement: GateCheck = {
    id: 'agreement',
    threshold: `policy B agrees with the heavy scan ≥ keywords + ${GATE.minPointsOverKeywords} points`,
    status: kwPct == null || bPct == null ? 'not-enough-data' : bPct - kwPct >= GATE.minPointsOverKeywords ? 'met' : 'not-met',
    detail: kwPct == null || bPct == null
      ? 'no candidate triaged by the heavy scan yet'
      : `B ${formatPercent(bPct)} vs keywords ${formatPercent(kwPct)} of ${t.vsHeavy.n} (${bPct - kwPct >= 0 ? '+' : ''}${(bPct - kwPct).toFixed(1)} points)`,
  };

  const drops = t.vsHeavy.droppedHeavyAgreed + t.vsHeavy.droppedHeavyDisagreed;
  const contradicted = drops > 0 ? t.vsHeavy.droppedHeavyDisagreed / drops : null;
  const dropCheck: GateCheck = {
    id: 'drops',
    threshold: `drops contradicted by the heavy scan < ${Math.round(GATE.maxContradictedShare * 100)}% with ≥ ${GATE.minDrops} drops`,
    status: drops < GATE.minDrops ? 'not-enough-data' : (contradicted ?? 1) < GATE.maxContradictedShare ? 'met' : 'not-met',
    detail: `${t.vsHeavy.droppedHeavyDisagreed} of ${drops} drop(s) contradicted${contradicted == null ? '' : ` (${formatPercent(contradicted * 100)})`}`,
  };

  const checks = [days, agreement, dropCheck];
  return { checks, met: checks.every((c) => c.status === 'met') };
}

export interface RescuedItem { day: string; title: string; url: string; tracker: string }

/** Rescued candidates, newest day first, one per URL. */
export function rescuedList(file: ShadowFile): RescuedItem[] {
  const seen = new Set<string>();
  const out: RescuedItem[] = [];
  for (const [day, d] of sortedDays(file)) {
    for (const r of d.rescued ?? []) {
      const key = r.url || r.title;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ day, ...r });
    }
  }
  return out;
}

/** Only http(s) links are rendered as links; anything else stays text. */
export function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

/* ── Panel ── */

const GATE_STYLE: Record<GateStatus, { icon: string; label: string; color: string }> = {
  met: { icon: '✓', label: 'met', color: 'var(--accent-green)' },
  'not-met': { icon: '✕', label: 'not met', color: 'var(--accent-red)' },
  'not-enough-data': { icon: '○', label: 'not enough data', color: 'var(--text-muted)' },
};

const RESCUED_SHOWN = 40;

const NO_HEAVY: DaySummary['vsHeavy'] = { n: 0, kwRight: 0, bRight: 0, droppedHeavyAgreed: 0, droppedHeavyDisagreed: 0 };

const link: CSSProperties = { color: 'var(--accent-blue)', textDecoration: 'underline' };

export function DeciderShadowPanel({ data, now = new Date() }: { data: ShadowFile | null; now?: Date }) {
  const days = data ? sortedDays(data) : [];
  if (!data || days.length === 0) {
    return (
      <Panel testId="decider-shadow-panel" title="Decision model · shadow mode" subtitle="No shadow runs yet — public/_metrics/decider-shadow.json is written by the Decider shadow workflow, which re-routes light-scan candidates with policy B without changing what the scan does.">
        <span />
      </Panel>
    );
  }
  const t = totals(data);
  const tt = splitTransitions(t.transitions);
  const gate = deciderGate(data);
  const rescued = rescuedList(data);
  // Runs lag the scan by 8 h and run several times a day; past 36 h the writer has stopped.
  const stale = isStale(data.lastWindowEnd ?? undefined, now, 36);

  const agreeCells = (h: DaySummary['vsHeavy']) => {
    const kw = percent(h.kwRight, h.n);
    const b = percent(h.bRight, h.n);
    return (
      <>
        <td style={num}>{h.n}</td>
        <td style={num}>{formatPercent(kw)}</td>
        <td style={num}>{formatPercent(b)}</td>
        <td style={num}>{h.droppedHeavyAgreed} / {h.droppedHeavyDisagreed}</td>
      </>
    );
  };

  return (
    <Panel
      testId="decider-shadow-panel"
      title={`Decision model · shadow mode · ${t.days} day(s)`}
      subtitle={`Policy B (model decides queue vs discard and the tracker; keyword alerts are never touched) re-routes light-scan candidates next to the keywords. Agreement is measured on the candidates the heavy scan has since triaged. Model ${data.model}${data.revision ? ` @ ${data.revision.slice(0, 7)}` : ''}. Window up to ${data.lastWindowEnd ? `${data.lastWindowEnd.slice(0, 16).replace('T', ' ')} UTC` : '—'}${stale ? ' — stale' : ''}.`}
    >
      <div data-testid="decider-gate" style={{ marginBottom: '1rem', padding: '0.6rem 0.9rem', border: '1px solid var(--border)', borderLeft: `3px solid ${gate.met ? 'var(--accent-green)' : 'var(--accent-amber)'}` }}>
        <div style={{ fontFamily: FONT_MONO, fontSize: '0.65rem', letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>
          Promotion gate: {gate.met ? 'all three thresholds met' : 'not met yet'}
        </div>
        <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
          {gate.checks.map((c) => {
            const st = GATE_STYLE[c.status];
            return (
              <li key={c.id} data-gate={c.id} data-status={c.status} style={{ marginBottom: '0.2rem' }}>
                <span style={{ color: st.color, fontFamily: FONT_MONO }}>{st.icon} {st.label}</span>
                {' — '}{c.threshold}: {c.detail}
              </li>
            );
          })}
        </ul>
      </div>

      {/* 13 columns overflow on narrow screens: a focusable, named region keeps the scroll reachable by keyboard (axe scrollable-region-focusable). */}
      <div role="region" aria-label="Shadow mode per day" tabIndex={0} style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
          <caption style={{ textAlign: 'left', fontSize: '0.72rem', color: 'var(--text-muted)', paddingBottom: '0.4rem' }}>
            Per day: keywords → policy B transitions, and agreement with the heavy scan (drops = keyword queue that B would discard).
          </caption>
          <thead>
            <tr>
              <th scope="col" style={cell}>Day (UTC)</th>
              <th scope="col" style={num}>Runs</th>
              <th scope="col" style={num}>Candidates</th>
              <th scope="col" style={num}>Asked</th>
              <th scope="col" style={num}>Latency p50</th>
              <th scope="col" style={num}>Unchanged</th>
              <th scope="col" style={num}>discard → queue</th>
              <th scope="col" style={num}>queue → discard</th>
              <th scope="col" style={num}>Other</th>
              <th scope="col" style={num}>Heavy-triaged</th>
              <th scope="col" style={num}>Keywords agree</th>
              <th scope="col" style={num}>B agrees</th>
              <th scope="col" style={num} title="drops the heavy scan also discarded / drops it acted on">Drops confirmed / contradicted</th>
            </tr>
          </thead>
          <tbody>
            {days.map(([day, d]) => {
              const s = splitTransitions(d.transitions);
              return (
                <tr key={day} data-day={day}>
                  <th scope="row" style={{ ...cell, fontFamily: FONT_MONO, fontWeight: 400 }}>{day}</th>
                  <td style={num}>{d.runs}</td>
                  <td style={num}>{d.candidates}</td>
                  <td style={num}>{d.asked}</td>
                  <td style={num}>{formatMs(d.latencyP50)}</td>
                  <td style={num}>{s.unchanged}</td>
                  <td style={num}>{s.rescued}</td>
                  <td style={num}>{s.dropped}</td>
                  <td style={num}>{s.other}</td>
                  {agreeCells(d.vsHeavy ?? NO_HEAVY)}
                </tr>
              );
            })}
            <tr data-day="total">
              <th scope="row" style={{ ...cell, fontWeight: 700 }}>All days</th>
              <td style={num}>{t.runs}</td>
              <td style={num}>{t.candidates}</td>
              <td style={num}>{t.asked}</td>
              <td style={num}>—</td>
              <td style={num}>{tt.unchanged}</td>
              <td style={num}>{tt.rescued}</td>
              <td style={num}>{tt.dropped}</td>
              <td style={num}>{tt.other}</td>
              {agreeCells(t.vsHeavy)}
            </tr>
          </tbody>
        </table>
      </div>

      <details style={{ marginTop: '1rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
        <summary style={{ cursor: 'pointer' }}>
          Rescued for a human to check ({rescued.length}): keyword discards that policy B would queue
        </summary>
        {rescued.length === 0 ? (
          <p style={{ color: 'var(--text-muted)' }}>None recorded.</p>
        ) : (
          <ul data-testid="decider-rescued" style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem' }}>
            {rescued.slice(0, RESCUED_SHOWN).map((r) => {
              const href = safeHref(r.url);
              return (
                <li key={`${r.day}|${r.url || r.title}`} style={{ marginBottom: '0.25rem' }}>
                  <span style={{ fontFamily: FONT_MONO, color: 'var(--text-muted)' }}>{r.day} · {r.tracker || 'no tracker'}</span>{' — '}
                  {href ? <a href={href} target="_blank" rel="noopener noreferrer" style={link}>{r.title}</a> : r.title}
                </li>
              );
            })}
          </ul>
        )}
        {rescued.length > RESCUED_SHOWN && (
          <p style={{ color: 'var(--text-muted)' }}>… and {rescued.length - RESCUED_SHOWN} more in decider-shadow.json.</p>
        )}
      </details>
    </Panel>
  );
}
