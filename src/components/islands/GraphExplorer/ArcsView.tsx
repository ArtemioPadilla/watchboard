/**
 * Story arcs (arcs.ts): one story followed across days and trackers. The
 * chosen arc is drawn on a time axis with one lane per tracker (decorative,
 * hidden from assistive technology) and listed as an ordered list of steps,
 * each saying how it follows the step before it.
 */
import { useMemo, useState } from 'react';
import type { ExplorerArc, ExplorerNodeFile } from '../../../lib/ontology/explorer';
import { arcLayout, arcsForNode, eventPagePath, labelIn, type ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { formatDay, xs, type ExplorerStringKey } from '../../../lib/ontology/explorer-i18n';

interface Props {
  arcs: ExplorerArc[] | null;
  failed: boolean;
  file: ExplorerNodeFile | null;
  selected?: string;
  locale: ExplorerLocale;
  basePath: string;
  trackerNames: Record<string, string>;
  onSelect: (arcId: string) => void;
  onRetry: () => void;
}

const W = 720;
const LANE = 56;
const LINK_KEY: Record<string, ExplorerStringKey> = {
  causes: 'arcLinkCauses',
  respondsTo: 'arcLinkRespondsTo',
  happening: 'arcLinkHappening',
  thread: 'arcLinkThread',
};
const PAGE = 12;

export default function ArcsView({ arcs, failed, file, selected, locale, basePath, trackerNames, onSelect, onRetry }: Props) {
  const [shown, setShown] = useState(PAGE);
  const list = useMemo(() => (arcs ? arcsForNode(arcs, file?.arcs) : []), [arcs, file]);
  const arc = list.find((a) => a.id === selected) ?? list[0];
  const layout = useMemo(() => (arc ? arcLayout(arc, W, LANE, 32) : null), [arc]);
  const en = locale === 'en' ? undefined : 'en';
  const name = (slug: string) => trackerNames[slug] ?? file?.trackers[slug]?.n ?? slug;

  if (!arcs) {
    return failed ? (
      <div className="gx-error" role="alert">
        <p>{xs('loadError', locale)}</p>
        <button type="button" onClick={onRetry}>{xs('retry', locale)}</button>
      </div>
    ) : (
      <p className="gx-loading">{xs('loading', locale)}</p>
    );
  }

  return (
    <section className="gx-arcs" aria-labelledby="gx-arcs-heading" data-testid="graph-arcs">
      <h3 id="gx-arcs-heading" className="gx-h3">
        {file ? xs('arcsForNode', locale, { label: labelIn(file.node, locale) }) : xs('arcsAll', locale)}
      </h3>
      <p className="gx-note">{xs('arcsIntro', locale)}</p>
      {!arc && <p className="gx-empty">{xs('arcsNone', locale)}</p>}
      {arc && layout && (
        <div className="gx-arc" data-arc={arc.id}>
          <p className="gx-arc-summary">
            {xs('arcSteps', locale, {
              n: arc.steps.length,
              trackers: arc.trackers.map(name).join(', '),
              from: formatDay(arc.start, locale),
              to: formatDay(arc.end, locale),
            })}
          </p>
          <svg className="gx-arc-canvas" viewBox={`0 0 ${W} ${layout.lanes.length * LANE + 24}`} aria-hidden="true" focusable="false">
            {layout.lanes.map((slug, i) => (
              <g key={slug}>
                <line x1={0} x2={W} y1={i * LANE + LANE / 2} y2={i * LANE + LANE / 2} className="gx-lane" />
                <text x={4} y={i * LANE + 14} className="gx-lane-label">{name(slug)}</text>
              </g>
            ))}
            {layout.links.map((l) => {
              const a = layout.points[l.from];
              const b = layout.points[l.to];
              return <path key={`${l.from}-${l.to}`} d={`M${a.x},${a.y} C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`} className={`gx-arc-link gx-arc-link-${l.kind}`} />;
            })}
            {layout.points.map((p) => (
              <circle key={p.i} cx={p.x} cy={p.y} r={6} className="gx-arc-dot">
                <title>{arc.steps[p.i].ti}</title>
              </circle>
            ))}
            {layout.ticks.map((t) => (
              <text key={t.label} x={t.x} y={layout.lanes.length * LANE + 18} textAnchor={t.anchor} className="gx-tick">{formatDay(t.label, locale)}</text>
            ))}
          </svg>
          <ol className="gx-arc-steps">
            {arc.steps.map((s) => {
              const prev = s.link ? arc.steps.find((x) => `${x.tr}/${x.e}` === s.link!.to) : undefined;
              return (
                <li key={`${s.tr}/${s.e}`} className="gx-arc-step">
                  <div className="gx-event-meta">
                    <time dateTime={s.d}>{formatDay(s.d, locale)}</time>
                    <span className="gx-event-tracker">{name(s.tr)}</span>
                  </div>
                  {s.p ? (
                    <a className="gx-event-title" href={eventPagePath(s.tr, s.p, basePath)} lang={en} hrefLang={en}>{s.ti}</a>
                  ) : (
                    <span className="gx-event-title" lang={en}>{s.ti}</span>
                  )}
                  {prev && s.link && (
                    <p className="gx-arc-link-text">
                      {xs(LINK_KEY[s.link.kind] ?? 'arcLinkThread', locale)}: <span lang={en}>{prev.ti}</span> ({formatDay(prev.d, locale)})
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {list.length > 1 && (
        <div className="gx-arc-choices">
          <h4 className="gx-h4">{xs('arcChoose', locale)}</h4>
          <ul>
            {list.slice(0, shown).map((a) => (
              <li key={a.id}>
                <button type="button" className="gx-arc-choice" aria-current={a.id === arc?.id ? 'true' : undefined} onClick={() => onSelect(a.id)}>
                  <span lang={en}>{a.steps[a.steps.length - 1].ti}</span>
                  <span className="gx-muted"> · {a.trackers.map(name).join(', ')} · {formatDay(a.end, locale)}</span>
                </button>
              </li>
            ))}
          </ul>
          {list.length > shown && (
            <button type="button" className="gx-more wb-pill" onClick={() => setShown((n) => n + PAGE)}>{xs('showMore', locale)}</button>
          )}
        </div>
      )}
    </section>
  );
}
