/** The node's events over time, as bars: months, or years for a long history. */
import { timelineBins, type ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { formatDay, xs } from '../../../lib/ontology/explorer-i18n';

export default function TimelineStrip({ months, asOf, locale }: { months: Record<string, number>; asOf: string; locale: ExplorerLocale }) {
  const { unit, bins, max, earlier } = timelineBins(months, asOf);
  if (bins.length === 0 || max === 0) return null;
  const total = bins.reduce((s, b) => s + b.count, 0);
  const peak = bins.reduce((a, b) => (b.count > a.count ? b : a));
  const W = 320;
  const H = 48;
  const bw = W / bins.length;
  const summary = xs('timelineSummary', locale, {
    total: total.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US'),
    from: formatDay(bins[0].key, locale),
    to: formatDay(bins[bins.length - 1].key, locale),
    peak: formatDay(peak.key, locale),
    peakCount: peak.count,
  });
  return (
    <figure className="gx-strip" data-unit={unit}>
      <figcaption className="gx-h2">{xs('timeline', locale)}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} preserveAspectRatio="none">
        {bins.map((b, i) => {
          const h = b.count ? Math.max(2, (b.count / max) * (H - 4)) : 0;
          return (
            <rect key={b.key} x={i * bw + 0.5} y={H - h} width={Math.max(bw - 1, 0.5)} height={h} className="gx-strip-bar">
              <title>{`${formatDay(b.key, locale)}: ${b.count}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="gx-strip-axis" aria-hidden="true">
        <span>{formatDay(bins[0].key, locale)}</span>
        <span>{formatDay(bins[bins.length - 1].key, locale)}</span>
      </div>
      {earlier > 0 && <p className="gx-note">{xs('timelineEarlier', locale, { n: earlier })}</p>}
    </figure>
  );
}
