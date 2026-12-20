/**
 * The focused node and its neighbours, drawn as a static SVG (egoLayout in
 * explorer-view.ts: deterministic, nothing animates). Mouse and touch
 * re-centre on a click; the SVG is hidden from assistive technology because
 * the same connections are listed, as buttons, right under it
 * (NeighbourList), which is the keyboard path.
 */
import { useMemo } from 'react';
import type { ExplorerNeighbour, ExplorerNode } from '../../../lib/ontology/explorer';
import { egoLayout, LABEL_CHARS, labelIn, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import { evidenceText } from '../../../lib/ontology/explorer-i18n';

const W = 720;
const H = 520;

interface Props {
  node: ExplorerNode;
  neighbours: ExplorerNeighbour[];
  locale: ExplorerLocale;
  onFocusNode: (n: NodeRef) => void;
}

const short = (s: string, max = LABEL_CHARS) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

export default function EgoNetwork({ node, neighbours, locale, onFocusNode }: Props) {
  const laid = useMemo(() => egoLayout(neighbours, W, H), [neighbours]);
  return (
    <svg className="gx-canvas" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false" data-testid="graph-canvas">
      <g className="gx-edges">
        {laid.map((p) => (
          <line key={`l-${p.n.k}-${p.n.id}`} x1={W / 2} y1={H / 2} x2={p.x} y2={p.y} className={`gx-edge gx-edge-${p.n.k}`} strokeWidth={Math.max(1, p.r / 4)} />
        ))}
      </g>
      {laid.map((p) => {
        const label = labelIn(p.n, locale);
        const dx = p.anchor === 'start' ? p.r + 4 : p.anchor === 'end' ? -(p.r + 4) : 0;
        const dy = p.anchor === 'middle' ? (p.y < H / 2 ? -(p.r + 6) : p.r + 14) : 4;
        return (
          <g
            key={`n-${p.n.k}-${p.n.id}`}
            className={`gx-node gx-node-${p.n.k}`}
            data-node={`${p.n.k}:${p.n.id}`}
            onClick={() => onFocusNode({ k: p.n.k, id: p.n.id })}
          >
            <title>{`${label} — ${evidenceText(p.n, node.k, locale)}`}</title>
            <circle cx={p.x} cy={p.y} r={p.r} />
            <text x={p.x + dx} y={p.y + dy} textAnchor={p.anchor}>{short(label)}</text>
          </g>
        );
      })}
      <g className={`gx-node gx-node-centre gx-node-${node.k}`}>
        <circle cx={W / 2} cy={H / 2} r={22} />
        <text x={W / 2} y={H / 2 + 40} textAnchor="middle" className="gx-centre-label">{short(labelIn(node, locale), 34)}</text>
      </g>
    </svg>
  );
}
