/**
 * The node and its strongest connections (networkLayout in explorer-view.ts),
 * topics on one side and names on the other. The names are buttons, not text
 * inside a scaled drawing: at 390 px the old one drew its labels at 6 px.
 * Pressing one opens the news that ties the two.
 */
import type { ExplorerNeighbour, ExplorerNode } from '../../../lib/ontology/explorer';
import { CENTRE_ROW, labelIn, labelIsEnglish, networkLayout, nodeRefString, ROW, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import { evidenceText, xs } from '../../../lib/ontology/explorer-i18n';

interface Props {
  node: ExplorerNode;
  neighbours: ExplorerNeighbour[];
  open?: NodeRef;
  locale: ExplorerLocale;
  onOpen: (n: NodeRef) => void;
}

export default function EgoNetwork({ node, neighbours, open, locale, onOpen }: Props) {
  const net = networkLayout(neighbours);
  const label = labelIn(node, locale);
  const openRef = open ? nodeRefString(open) : '';
  return (
    <div
      className="gx-net"
      role="group"
      aria-label={xs('networkLabel', locale, { label })}
      data-testid="graph-canvas"
      style={{ gridTemplateRows: `repeat(${net.upper}, ${ROW}rem) ${CENTRE_ROW}rem${net.lower ? ` repeat(${net.lower}, ${ROW}rem)` : ''}` }}
    >
      <svg viewBox={`0 0 100 ${net.height}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {net.nodes.map((p) => (
          <line key={nodeRefString(p.n)} x1={net.centre.x} y1={net.centre.y} x2={p.x} y2={p.y} className={`gx-edge gx-edge-${p.n.k}`} />
        ))}
      </svg>
      {net.nodes.map((p) => {
        const ref = nodeRefString(p.n);
        const evidence = evidenceText(p.n, node.k, locale);
        return (
          <button
            key={ref}
            type="button"
            className={`gx-node gx-node-${p.n.k}${p.upper ? ' is-upper' : ''}`}
            data-node={ref}
            aria-pressed={openRef === ref}
            title={evidence}
            style={{ gridColumn: p.side === 'left' ? 1 : 2, gridRow: p.row + (p.upper ? 1 : 2) }}
            onClick={() => onOpen({ k: p.n.k, id: p.n.id })}
          >
            <span className="gx-dot" aria-hidden="true" />
            <span className="gx-node-name" lang={labelIsEnglish(p.n, locale) ? 'en' : undefined}>{labelIn(p.n, locale)}</span>
            {evidence && <span className="sr-only">, {evidence}</span>}
          </button>
        );
      })}
      <p className={`gx-centre gx-node-${node.k}`} style={{ gridRow: net.upper + 1 }}>
        <span className="gx-dot" aria-hidden="true" />
        <span className="gx-node-name" lang={labelIsEnglish(node, locale) ? 'en' : undefined}>{label}</span>
      </p>
    </div>
  );
}
