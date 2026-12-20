/**
 * The focused node's connections as a list, grouped by kind (trackers;
 * people, groups and places; shared events), strongest evidence first, each
 * with the evidence in words. This is the keyboard and screen-reader view of
 * the network, and the default view on phones.
 */
import type { ExplorerNeighbour, NodeKind } from '../../../lib/ontology/explorer';
import {
  entityPagePath,
  groupNeighbours,
  labelIn,
  labelIsEnglish,
  trackerPagePath,
  type ExplorerLocale,
  type NodeRef,
} from '../../../lib/ontology/explorer-view';
import { evidenceText, xs } from '../../../lib/ontology/explorer-i18n';
import { kindLabel } from './SearchBox';

interface Props {
  neighbours: ExplorerNeighbour[];
  from: NodeKind;
  locale: ExplorerLocale;
  basePath: string;
  compact?: boolean;
  onFocusNode: (n: NodeRef) => void;
  headingId: string;
}

const GROUP_TITLE = { t: 'groupTrackers', e: 'groupEntities', h: 'groupHappenings' } as const;

export default function NeighbourList({ neighbours, from, locale, basePath, compact, onFocusNode, headingId }: Props) {
  const groups = groupNeighbours(neighbours);
  return (
    <section className={`gx-neighbours${compact ? ' is-compact' : ''}`} aria-labelledby={headingId} data-testid="graph-neighbours">
      <h3 id={headingId} className="gx-h3">{xs('connections', locale)}</h3>
      {groups.length === 0 && <p className="gx-empty">{xs('connectionsNone', locale)}</p>}
      {groups.map((g) => (
        <div key={g.k} className="gx-group">
          <h4 className="gx-h4">{xs(GROUP_TITLE[g.k], locale)}</h4>
          <ul className="gx-nb-list">
            {g.items.map((n) => {
              const label = labelIn(n, locale);
              const evidence = evidenceText(n, from, locale);
              const page = n.page ? (n.k === 't' ? trackerPagePath(n.id, locale, basePath) : n.k === 'e' ? entityPagePath(n.id, locale, basePath) : undefined) : undefined;
              return (
                <li key={`${n.k}:${n.id}`} className={`gx-nb gx-nb-${n.k}`} data-node={`${n.k}:${n.id}`}>
                  <button type="button" className="gx-nb-focus" onClick={() => onFocusNode({ k: n.k, id: n.id })} title={compact ? evidence : undefined}>
                    <span lang={labelIsEnglish(n, locale) || n.k === 'h' ? (locale === 'en' ? undefined : 'en') : undefined}>{label}</span>
                  </button>
                  {!compact && (
                    <>
                      <span className="gx-nb-kind">{kindLabel(n.k, n.s, locale)}</span>
                      {evidence && <span className="gx-nb-evidence">{evidence}</span>}
                      {page && (
                        <a className="gx-nb-page" href={page}>
                          {n.k === 't' ? xs('openDashboard', locale) : xs('openEntityPage', locale)}
                          <span className="sr-only">: {label}</span>
                        </a>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
