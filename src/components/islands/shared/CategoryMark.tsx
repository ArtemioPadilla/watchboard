/** A category's mark (shape by family, colour by the topic) in a filter, a list or a card: the same one its points have on the map. */
import type { CategoryFamily } from '../../../lib/map-style';
import { FAMILY_SHAPES } from '../../../lib/map-shapes';

export default function CategoryMark({ family, color, on = true }: { family: CategoryFamily; color: string; on?: boolean }) {
  const { points, r, dot } = FAMILY_SHAPES[family];
  const paint = { fill: on ? color : 'none', stroke: color, strokeWidth: 3, strokeLinejoin: 'round' as const };
  return (
    <svg className="cat-mark" viewBox="0 0 32 32" aria-hidden="true" data-shape={family}>
      {points ? <polygon points={points} {...paint} /> : <circle cx={16} cy={16} r={r} {...paint} />}
      {dot && <circle className="cat-mark-dot" cx={16} cy={16} r={dot} />}
    </svg>
  );
}
