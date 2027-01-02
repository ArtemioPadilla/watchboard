/**
 * Which days the network shows: the last seven, thirty or all, the day they
 * end on, and a button that plays them from the first one on file. The bars
 * are the news of each day — of the name chosen, when there is one, which
 * makes the strip its own story.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { addDays, daysBetween } from '../../../lib/time-window';
import { ACTIVITY_START, SPAN_DAYS, SPANS, type Span } from '../../../lib/ontology/activity';
import { formatDay, xs } from '../../../lib/ontology/explorer-i18n';
import { KIND_CLASS, type Kind } from '../../../lib/ontology/network';
import type { ExplorerLocale } from '../../../lib/ontology/explorer-view';

interface Props {
  span: Span;
  day: string;
  last: string;
  /** News a day since ACTIVITY_START. */
  daily: readonly number[];
  kind?: Kind;
  playing: boolean;
  locale: ExplorerLocale;
  onSpan: (s: Span) => void;
  onDay: (day: string) => void;
  onPlay: () => void;
}

const HIGH = 44;

export default function GraphTime({ span, day, last, daily, kind, playing, locale, onSpan, onDay, onPlay }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [span === 'all']);
  const days = daysBetween(ACTIVITY_START, last) + 1;
  const step = wide / days;
  // Heights by the square root: one day of three hundred would flatten the rest.
  const most = Math.sqrt(Math.max(1, ...daily));
  const at = daysBetween(ACTIVITY_START, day);
  const long = span === 'all' ? 0 : SPAN_DAYS[span];
  const months = daily.map((_, i) => addDays(ACTIVITY_START, i)).filter((d) => d.endsWith('-01'));
  const every = Math.max(1, Math.ceil(40 / Math.max(1, wide / Math.max(1, months.length))));

  return (
    <div className="gx-time" data-testid="graph-time" data-day={day} data-span={span}>
      {span !== 'all' && (
        <>
          <button type="button" className="wb-pill wb-pill--main" data-testid="graph-play" aria-pressed={playing} onClick={onPlay}>{xs(playing ? 'pause' : 'play', locale)}</button>
          <div ref={box} className={`gx-strip ${kind ? KIND_CLASS[kind] : ''}`} style={{ '--gx-from': `${Math.max(0, at - long + 1) * step}px`, '--gx-long': `${Math.min(long, at + 1) * step}px` } as CSSProperties}>
            <svg viewBox={`0 0 ${Math.max(1, wide)} ${HIGH}`} preserveAspectRatio="none" aria-hidden="true">
              {daily.slice(0, days).map((n, i) => (n ? <rect key={i} x={i * step} width={Math.max(1, step - 0.5)} y={HIGH - (Math.sqrt(n) / most) * (HIGH - 3)} height={(Math.sqrt(n) / most) * (HIGH - 3)} /> : null))}
            </svg>
            <input type="range" min={long - 1} max={days - 1} value={at} aria-label={xs('timeLabel', locale)} aria-valuetext={formatDay(day, locale)} onChange={(e) => onDay(addDays(ACTIVITY_START, Number(e.target.value)))} />
            <span aria-hidden="true" className="gx-months">{months.map((d, i) => (i % every ? null : <span key={d} style={{ left: daysBetween(ACTIVITY_START, d) * step }}>{new Date(`${d}T12:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : 'en-US', { month: 'short', timeZone: 'UTC' })}</span>))}</span>
          </div>
        </>
      )}
      <div className="gx-pick" role="group" aria-label={xs('spanLabel', locale)}>
        {SPANS.map((s) => <button key={s} type="button" className="wb-pill" aria-pressed={span === s} data-span={s} onClick={() => onSpan(s)}>{xs(s === 'all' ? 'spanAll' : `span${s}`, locale)}</button>)}
      </div>
    </div>
  );
}
