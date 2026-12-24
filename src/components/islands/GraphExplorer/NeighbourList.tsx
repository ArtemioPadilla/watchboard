/**
 * Every connection of the node, in groups (people first), strongest first,
 * each with what it rests on. A press opens the news that ties the two.
 */
import type { ExplorerNeighbour, NodeKind } from '../../../lib/ontology/explorer';
import { groupNeighbours, labelIn, labelIsEnglish, nodeRefString, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import { evidenceText, xs } from '../../../lib/ontology/explorer-i18n';

interface Props {
  neighbours: ExplorerNeighbour[];
  from: NodeKind;
  locale: ExplorerLocale;
  onOpen: (n: NodeRef) => void;
}

export default function NeighbourList({ neighbours, from, locale, onOpen }: Props) {
  const groups = groupNeighbours(neighbours);
  return (
    <section className="gx-neighbours" id="gx-all" aria-labelledby="gx-connections" data-testid="graph-neighbours">
      <h2 id="gx-connections" className="gx-h2">{xs('connections', locale)}</h2>
      {groups.length === 0 && <p className="gx-note">{xs('connectionsNone', locale)}</p>}
      {groups.map((g) => (
        <div key={g.group}>
          <h3 className="gx-h3">{xs(`group_${g.group}`, locale)}</h3>
          <ul className="gx-nb-list">
            {g.items.map((n) => (
              <li key={nodeRefString(n)} className={`gx-nb gx-nb-${n.k}`} data-node={nodeRefString(n)}>
                <button type="button" onClick={() => onOpen({ k: n.k, id: n.id })}>
                  <span className="gx-nb-name" lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</span>
                  <span className="gx-nb-evidence">{evidenceText(n, from, locale)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
