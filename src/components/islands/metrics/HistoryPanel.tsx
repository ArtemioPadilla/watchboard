/**
 * /metrics/ panel: visits over time by where they came from, and the weekly
 * social numbers under it on the same range. Reads at runtime
 *   public/_metrics/traffic-history.json    scripts/metrics/traffic-history.ts
 *   public/_metrics/social-engagement.json  (its `history`)
 * What is drawn is computed in src/lib/metrics-history.ts. A period nobody
 * measured is a labelled gap, never a zero.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import {
  ORIGINS, axisTicks, measuredFrom, placeAnnotations, shortDate, socialBars, visitBars,
  type HistoryRange, type Period, type SocialMetric, type ReadersLite, type SocialWeekLite, type TrafficHistoryLite,
} from '../../../lib/metrics-history';
import { Panel, cell, num, FONT_MONO, isStale } from './ObservabilityPanels';

const fmt = (v: number | null) => (v == null ? '—' : v.toLocaleString('en-US'));

interface Series { key: string; label: string; color: string }
interface Bar extends Period { values: Record<string, number | null> }

const VISIT_SERIES: Series[] = ORIGINS.map(({ key, label, color }) => ({ key, label, color }));
const SOCIAL_SERIES: Series[] = [
  { key: 'bluesky', label: 'Bluesky', color: '#338ced' },
  { key: 'telegram', label: 'Telegram', color: '#e76624' },
];

/** Drawn width of the container, so text keeps its size on a phone instead of shrinking with the viewBox. */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => { if (e.contentRect.width > 0) setWidth(Math.round(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const sumOf = (b: Bar) => {
  const measured = Object.values(b.values).filter((v): v is number => v != null);
  return measured.length ? measured.reduce((a, v) => a + v, 0) : null;
};
const periodText = (b: Period) => `${b.label}${b.partial ? ` (${b.measuredDays} of 7 days)` : ''}`;

/** Stacked bars on one axis. One Tab stop: arrows, Home and End move the selected bar; the pointer does the same. */
function Bars({ bars, series, unit, height, selected, onSelect, marks = [], reserveMarks = false, name }: {
  bars: Bar[]; series: Series[]; unit: string; height: number; selected: number; onSelect: (i: number) => void;
  marks?: { n: number; index: number }[]; reserveMarks?: boolean; name: string;
}) {
  const [ref, width] = useWidth(640);
  const clip = useId();
  const L = 40, R = 8, T = marks.length || reserveMarks ? 22 : 8, B = 22;
  const ticks = axisTicks(Math.max(0, ...bars.map((b) => sumOf(b) ?? 0)));
  const top = ticks[ticks.length - 1];
  const plotH = height - T - B;
  const band = (width - L - R) / Math.max(bars.length, 1);
  const barW = Math.min(24, Math.max(2, band - Math.max(2, band * 0.25)));
  const x = (i: number) => L + i * band + (band - barW) / 2;
  const y = (v: number) => T + plotH - (v / top) * plotH;
  const every = Math.max(1, Math.ceil(bars.length / Math.max(2, Math.floor((width - L - R) / 62))));
  const firstMeasured = bars.findIndex((b) => sumOf(b) != null);
  const gapUntil = firstMeasured < 0 ? bars.length : firstMeasured;

  const move = (e: KeyboardEvent) => {
    const to = { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: bars.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    onSelect(Math.max(0, Math.min(bars.length - 1, to)));
  };
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / band);
    if (i >= 0 && i < bars.length) onSelect(i);
  };
  const b = bars[selected];
  const valueText = b
    ? `${periodText(b)}: ${sumOf(b) == null ? 'not measured' : `${fmt(sumOf(b))} ${unit}. ${series.filter((s) => b.values[s.key]).map((s) => `${s.label} ${fmt(b.values[s.key])}`).join(', ')}`}`
    : '';

  return (
    <div
      ref={ref} role="slider" tabIndex={0} aria-label={name} aria-valuemin={1} aria-valuemax={bars.length} aria-valuenow={selected + 1} aria-valuetext={valueText}
      onKeyDown={move} onPointerMove={point} onPointerDown={point} style={{ width: '100%', touchAction: 'pan-y', cursor: 'crosshair' }}
    >
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ display: 'block', maxWidth: '100%' }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={width - R} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 3.5} textAnchor="end" fontSize={11} fontFamily={FONT_MONO} fill="var(--text-muted)">{t.toLocaleString('en-US')}</text>
          </g>
        ))}
        {b && <rect x={L + selected * band} y={T} width={band} height={plotH} fill="var(--text-primary)" opacity={0.08} />}
        {bars.map((bar, i) => {
          const total = sumOf(bar);
          if (!total) return null;
          let base = 0;
          const segs = series.filter((s) => (bar.values[s.key] ?? 0) > 0);
          return (
            <g key={bar.start} opacity={bar.partial ? 0.55 : 1} data-bar={bar.start}>
              <clipPath id={`${clip}-${i}`}><path d={roundTop(x(i), y(total), barW, y(0) - y(total))} /></clipPath>
              <g clipPath={`url(#${clip}-${i})`}>
                {segs.map((s, k) => {
                  const v = bar.values[s.key] as number;
                  const y1 = y(base + v), h = y(base) - y1;
                  base += v;
                  // The 2px gap between parts comes off the part above, unless it would swallow it.
                  return <rect key={s.key} x={x(i)} y={y1} width={barW} height={k > 0 && h > 3 ? h - 2 : h} fill={s.color} />;
                })}
              </g>
            </g>
          );
        })}
        {bars.map((bar, i) => (i % every === 0 ? (
          <text key={bar.start} x={L + i * band + band / 2} y={height - 6} textAnchor={i === 0 ? 'start' : 'middle'} dx={i === 0 ? -band / 2 : 0} fontSize={11} fontFamily={FONT_MONO} fill="var(--text-muted)">{shortDate(bar.start)}</text>
        ) : null))}
        {gapUntil > 0 && gapUntil * band > 90 && <text x={L + (gapUntil * band) / 2} y={T + plotH / 2} textAnchor="middle" fontSize={11} fill="var(--text-muted)">not measured</text>}
        {marks.map((m) => (
          <g key={m.n}>
            <line x1={L + m.index * band + band / 2} x2={L + m.index * band + band / 2} y1={T - 4} y2={T + plotH} stroke="var(--text-secondary)" strokeWidth={1} opacity={0.5} />
            <circle cx={L + m.index * band + band / 2} cy={T - 12} r={8} fill="var(--bg-card)" stroke="var(--text-secondary)" />
            <text x={L + m.index * band + band / 2} y={T - 8} textAnchor="middle" fontSize={11} fontFamily={FONT_MONO} fill="var(--text-primary)">{m.n}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function roundTop(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

const legend: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '0.35rem 1.1rem', listStyle: 'none', margin: '0 0 0.5rem', padding: 0, fontSize: '0.75rem', color: 'var(--text-secondary)' };

/** The legend is also the readout of the selected bar: every series, the value first. */
function Readout({ bar, series, unit }: { bar: Bar | undefined; series: Series[]; unit: string }) {
  if (!bar) return null;
  const total = sumOf(bar);
  return (
    <>
      <p style={{ margin: '0 0 0.35rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
        <strong style={{ color: 'var(--text-primary)', fontSize: '1.05rem' }}>{total == null ? 'Not measured' : `${fmt(total)} ${unit}`}</strong>
        {' · '}{periodText(bar)}
      </p>
      <ul style={legend}>
        {series.map((s) => (
          <li key={s.key} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 2, background: s.color }} />
            <strong style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>{fmt(bar.values[s.key])}</strong> {s.label}
          </li>
        ))}
      </ul>
    </>
  );
}

function BarsTable({ caption, bars, series, extra }: { caption: string; bars: Bar[]; series: Series[]; extra?: string }) {
  return (
    <div role="region" aria-label={caption} tabIndex={0} style={{ overflowX: 'auto', maxHeight: 360, overflowY: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
        <caption style={{ textAlign: 'left', fontSize: '0.75rem', color: 'var(--text-muted)', paddingBottom: '0.4rem' }}>{caption}{extra ? ` ${extra}` : ''}</caption>
        <thead><tr><th scope="col" style={cell}>Period</th>{series.length > 1 && <th scope="col" style={num}>Total</th>}{series.map((s) => <th key={s.key} scope="col" style={num}>{s.label}</th>)}</tr></thead>
        <tbody>
          {[...bars].reverse().map((b) => (
            <tr key={b.start}>
              <th scope="row" style={{ ...cell, fontWeight: 400 }}>{periodText(b)}</th>
              {series.length > 1 && <td style={num}>{fmt(sumOf(b))}</td>}
              {series.map((s) => <td key={s.key} style={num}>{fmt(b.values[s.key])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SOCIAL_CHARTS: { metric: SocialMetric; title: string; unit: string; note?: string }[] = [
  { metric: 'posts', title: 'Posts published', unit: 'posts' },
  { metric: 'interactions', title: 'Interactions', unit: 'interactions', note: 'Bluesky likes, reposts, replies and quotes. Telegram does not let a bot read them, so they are not measurable.' },
  { metric: 'clicks', title: 'Clicks to the site', unit: 'clicks', note: 'Pageviews that arrived through a link in our posts. Before that week the links did not say which channel they came from.' },
];
const RANGES: { key: HistoryRange; label: string }[] = [{ key: '30d', label: '30 days' }, { key: '90d', label: '90 days' }, { key: 'all', label: 'All' }];
const h3: CSSProperties = { fontSize: '0.95rem', margin: '1.25rem 0 0.35rem', color: 'var(--text-primary)', fontWeight: 600 };
const small: CSSProperties = { fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.35rem 0 0' };

const TOPICS_SHOWN = 15;

function Readers({ r }: { r: ReadersLite }) {
  const share = (n: number, of: number) => (of ? ` (${Math.round((100 * n) / of)} %)` : '');
  return (
    <section data-testid="history-readers">
      <h3 style={h3}>Who read, and what</h3>
      <p style={{ fontSize: '0.85rem', margin: '0 0 0.35rem', color: 'var(--text-secondary)' }}>
        <strong>{fmt(r.read)}</strong> of {fmt(r.visits)} visits in 30 days read something{share(r.read, r.visits)}; {fmt(r.automated)} look automated.
        {r.returning.filter((x) => x.people > 0).map((x) => ` Within ${x.days} days, ${fmt(x.back)} of ${fmt(x.people)} people came back${share(x.back, x.people)}.`)}
      </p>
      <div tabIndex={0} role="group" aria-label="Topics people read" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', maxWidth: '640px', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
          <thead><tr><th scope="col" style={cell}>Topic</th><th scope="col" style={num}>Read</th><th scope="col" style={num}>All visits</th></tr></thead>
          <tbody>
            {r.topics.filter((t) => t.read > 0).slice(0, TOPICS_SHOWN).map((t) => (
              <tr key={t.slug}><td style={cell}>{t.slug}</td><td style={num}>{fmt(t.read)}</td><td style={num}>{fmt(t.visits)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.countries && <p style={small}>By country, read of all visits: {r.countries.map((c) => `${c.country} ${fmt(c.read)} of ${fmt(c.visits)}`).join(', ')}.</p>}
      <p style={small}>Read: {r.rule} These topics are translated, sourced and re-verified first.</p>
    </section>
  );
}

/** The last whole period is what a reader wants first; a week still running is not it. */
const lastWhole = (bars: Period[]) => {
  for (let i = bars.length - 1; i >= 0; i--) if (!bars[i].partial) return i;
  return Math.max(0, bars.length - 1);
};

export function HistoryPanel({ traffic, social, now = new Date() }: { traffic: TrafficHistoryLite | null; social: SocialWeekLite[] | null; now?: Date }) {
  const [range, setRange] = useState<HistoryRange>('90d');
  const [picked, setPicked] = useState<{ range: HistoryRange; visits?: number; social?: number }>({ range: '90d' });
  if (!traffic && !social?.length) {
    return <Panel testId="history-panel" title="Visits and social over time" subtitle="Not collected yet — public/_metrics/traffic-history.json is written daily by the Daily Metrics workflow."><span /></Panel>;
  }
  const lastDay = traffic?.days[traffic.days.length - 1].date ?? new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const vBars: Bar[] = traffic ? visitBars(traffic.days, range) : [];
  const vSel = picked.range === range && picked.visits != null ? picked.visits : lastWhole(vBars);
  const vMarks = placeAnnotations(vBars, 'visits');
  const hasAutomated = vBars.some((b) => b.values.automated);
  const vSeries = hasAutomated ? VISIT_SERIES : VISIT_SERIES.filter((s) => s.key !== 'automated');
  const sPeriods = social?.length ? socialBars(social, 'posts', range, lastDay) : [];
  const sSel = picked.range === range && picked.social != null ? picked.social : lastWhole(sPeriods);
  const sMarks = placeAnnotations(sPeriods, 'social');
  const stale = traffic ? isStale(traffic.updatedAt, now, 48) : false;

  return (
    <Panel
      testId="history-panel"
      title="Visits and social over time"
      subtitle={traffic ? `Whole UTC days up to ${lastDay}; measured since ${traffic.firstDay}.${stale ? ' Stale: the daily collector has not run in two days.' : ''}` : 'Website visits: not collected yet.'}
    >
      <div role="group" aria-label="Time range" style={{ display: 'flex', gap: '0.5rem' }}>
        {RANGES.map(({ key, label }) => (
          <button
            key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}
            style={{
              minHeight: '28px', padding: '0.25rem 0.75rem', fontFamily: FONT_MONO, fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', border: '1px solid var(--accent-blue)',
              background: range === key ? 'var(--accent-blue)' : 'transparent', color: range === key ? 'var(--bg-primary, #000)' : 'var(--text-secondary)',
            }}
          >{label}</button>
        ))}
      </div>

      {vBars.length > 0 && (
        <section data-testid="history-visits">
          <h3 style={h3}>Visits per {range === '30d' ? 'day' : 'week'}, by where they came from</h3>
          <Readout bar={vBars[vSel]} series={vSeries} unit="visits" />
          <Bars bars={vBars} series={vSeries} unit="visits" height={260} selected={vSel} onSelect={(i) => setPicked({ ...picked, range, visits: i, social: picked.range === range ? picked.social : undefined })} marks={vMarks} name={`Visits per ${range === '30d' ? 'day' : 'week'} by origin`} />
          {vMarks.map((m) => <p key={m.n} style={small}><strong>{m.n}</strong> {shortDate(m.note.date)}: {m.note.label}</p>)}
          {hasAutomated && traffic?.automatedRule && <p style={small}>Likely automated: {traffic.automatedRule}</p>}
        </section>
      )}

      {traffic?.readers && <Readers r={traffic.readers} />}

      {sPeriods.length > 0 && social && (
        <section data-testid="history-social">
          <h3 style={h3}>Social per week</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '1rem 1.5rem' }}>
            {SOCIAL_CHARTS.map((c) => {
              const series = c.metric === 'interactions' ? SOCIAL_SERIES.slice(0, 1) : SOCIAL_SERIES;
              const bars: Bar[] = socialBars(social, c.metric, range, lastDay).map((b) => ({ ...b, values: Object.fromEntries(series.map((s) => [s.key, b[s.key as 'bluesky' | 'telegram']])) }));
              return (
                <div key={c.metric}>
                  <h4 style={{ fontSize: '0.8rem', margin: '0 0 0.25rem', color: 'var(--text-primary)', fontWeight: 600 }}>{c.title}</h4>
                  <Readout bar={bars[sSel]} series={series} unit={c.unit} />
                  <Bars bars={bars} series={series} unit={c.unit} height={170} selected={sSel} onSelect={(i) => setPicked({ ...picked, range, social: i, visits: picked.range === range ? picked.visits : undefined })} marks={c.metric === 'posts' ? sMarks : []} reserveMarks={sMarks.length > 0} name={`${c.title} per week`} />
                  {series.map((s) => ({ s, from: measuredFrom(socialBars(social, c.metric, range, lastDay), s.key as 'bluesky' | 'telegram') })).filter((x) => x.from).map(({ s, from }) => (
                    <p key={s.key} style={small}>{s.label} is measured from the week of {shortDate(from!)}.</p>
                  ))}
                  {c.note && <p style={small}>{c.note}</p>}
                </div>
              );
            })}
          </div>
          {sMarks.map((m) => <p key={m.n} style={small}><strong>{m.n}</strong> {shortDate(m.note.date)}: {m.note.label}</p>)}
        </section>
      )}

      <details style={{ marginTop: '1rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
        <summary style={{ cursor: 'pointer', minHeight: '24px' }}>The same numbers as tables, and how they are measured</summary>
        {vBars.length > 0 && <BarsTable caption="Visits by origin." bars={vBars} series={vSeries} />}
        {social && SOCIAL_CHARTS.map((c) => (
          <BarsTable key={c.metric} caption={`${c.title} per week.`} extra="A dash is not measured." bars={socialBars(social, c.metric, range, lastDay).map((b) => ({ ...b, values: { bluesky: b.bluesky, telegram: b.telegram } }))} series={SOCIAL_SERIES} />
        ))}
        <ul>{(traffic?.notes ?? []).map((n) => <li key={n}>{n}</li>)}<li>Faded bars are periods still being counted.</li></ul>
      </details>
    </Panel>
  );
}
