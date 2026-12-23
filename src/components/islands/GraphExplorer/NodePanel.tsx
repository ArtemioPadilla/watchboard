/**
 * The side panel of the focused node: what it is, its current role (when the
 * dated statements provide one), counts, its page, the event strip over time
 * and its latest events with date, tier and tracker.
 */
import { forwardRef } from 'react';
import type { ExplorerEvent, ExplorerNodeFile } from '../../../lib/ontology/explorer';
import {
  entityPagePath,
  eventPagePath,
  labelIn,
  labelIsEnglish,
  timelineBins,
  trackerPagePath,
  type ExplorerLocale,
} from '../../../lib/ontology/explorer-view';
import { formatDay, xs } from '../../../lib/ontology/explorer-i18n';
import { kindLabel } from './SearchBox';

interface Props {
  file: ExplorerNodeFile;
  events: ExplorerEvent[];
  asOf: string;
  locale: ExplorerLocale;
  basePath: string;
  onOpenArc: (arcId: string) => void;
}

function TimelineStrip({ months, asOf, locale }: { months: Record<string, number>; asOf: string; locale: ExplorerLocale }) {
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
      <figcaption className="gx-h3">{xs('timeline', locale)}</figcaption>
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

const NodePanel = forwardRef<HTMLHeadingElement, Props>(function NodePanel({ file, events, asOf, locale, basePath, onOpenArc }, headingRef) {
  const { node } = file;
  const label = labelIn(node, locale);
  const en = locale === 'en' ? undefined : 'en';
  const fmt = (n: number) => n.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US');
  const page = node.page ? (node.k === 't' ? trackerPagePath(node.id, locale, basePath) : node.k === 'e' ? entityPagePath(node.id, locale, basePath) : undefined) : undefined;
  const trackerName = (slug: string) => {
    const t = file.trackers[slug];
    return t ? (locale === 'es' && t.es ? t.es : t.n) : slug;
  };
  return (
    <aside className="gx-panel" aria-labelledby="gx-node-heading" data-testid="graph-panel" data-node={`${node.k}:${node.id}`}>
      <p className="gx-kind">{kindLabel(node.k, node.s, locale)}{node.date ? ` · ${formatDay(node.date, locale)}` : ''}</p>
      <h2 id="gx-node-heading" className="gx-node-title" tabIndex={-1} ref={headingRef} lang={labelIsEnglish(node, locale) || node.k === 'h' ? en : undefined}>
        {label}
      </h2>
      {node.desc && <p className="gx-desc" lang={en}>{node.desc}</p>}
      {node.roles && node.roles.length > 0 && (
        <div className="gx-roles" data-testid="graph-roles">
          <h3 className="gx-h3">{xs('currentRole', locale)}</h3>
          <ul>
            {node.roles.map((r) => (
              <li key={`${r.role}|${r.of ?? ''}`}>
                <span lang={en}>{r.role}{r.of ? `, ${r.of}` : ''}</span>
                {r.since && <span className="gx-muted"> ({xs('since', locale, { date: formatDay(r.since, locale) })})</span>}
                {r.sourceUrl && <> · <a href={r.sourceUrl} rel="noopener noreferrer">{locale === 'es' ? 'fuente' : 'source'}</a></>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="gx-counts">
        {node.k === 'h'
          ? xs('countsHappening', locale, { events: fmt(node.counts.events), trackers: fmt(node.counts.trackers) })
          : xs('counts', locale, { events: fmt(node.counts.events), trackers: fmt(node.counts.trackers), happenings: fmt(node.counts.happenings) })}
      </p>
      {page && (
        <p className="gx-page-link">
          <a href={page}>{node.k === 't' ? xs('openDashboard', locale) : xs('openEntityPage', locale)} →</a>
        </p>
      )}
      <TimelineStrip months={file.months} asOf={asOf} locale={locale} />
      <section aria-labelledby="gx-events-heading" className="gx-events">
        <h3 id="gx-events-heading" className="gx-h3">{xs('latestEvents', locale)}</h3>
        <p className="gx-note">
          {xs('latestNote', locale, { shown: fmt(events.length), total: fmt(node.counts.events) })}
          {locale !== 'en' && ` ${xs('englishTitles', locale)}`}
        </p>
        {events.length === 0 && <p className="gx-empty">{xs('eventsNone', locale)}</p>}
        <ol className="gx-event-list" data-testid="graph-events">
          {events.map((e) => (
            <li key={`${e.tr}/${e.id}`} className="gx-event">
              <div className="gx-event-meta">
                {e.d ? <time dateTime={e.d}>{formatDay(e.d, locale)}</time> : <span>—</span>}
                <span className={`gx-tier gx-tier-${e.tier ?? 0}`}>{e.tier ? xs('tier', locale, { n: e.tier }) : xs('tierNone', locale)}</span>
                {e.u && <span className="gx-unverified">{xs('unverified', locale)}</span>}
                <a className="gx-event-tracker" href={trackerPagePath(e.tr, locale, basePath)}>{trackerName(e.tr)}</a>
              </div>
              {e.p ? (
                <a className="gx-event-title" href={eventPagePath(e.tr, e.p, basePath)} lang={en} hrefLang={en}>{e.ti}</a>
              ) : (
                <span className="gx-event-title" lang={en}>{e.ti}</span>
              )}
              {e.a && (
                <button type="button" className="gx-arc-btn wb-pill" onClick={() => onOpenArc(e.a!)}>
                  {xs('inArc', locale)}<span className="sr-only">: {e.ti}</span>
                </button>
              )}
            </li>
          ))}
        </ol>
        <p className="gx-ai">{xs('aiLabel', locale)}</p>
      </section>
    </aside>
  );
});

export default NodePanel;
