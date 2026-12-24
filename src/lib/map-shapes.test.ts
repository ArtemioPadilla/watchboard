import { describe, expect, it } from 'vitest';
import { FAMILY_SHAPES, shapeMarkup } from './map-shapes';
import { LEGEND_FAMILY_ORDER, type CategoryFamily } from './map-style';

const families = LEGEND_FAMILY_ORDER.filter((f): f is CategoryFamily => f !== 'other');

describe('family shapes', () => {
  it('has one silhouette per family, none shared', () => {
    const shapes = families.map((f) => JSON.stringify(FAMILY_SHAPES[f]));
    expect(shapes).not.toContain(undefined);
    expect(new Set(shapes).size).toBe(families.length);
  });
  it('draws colour, tier outline and hollow marks', () => {
    const svg = shapeMarkup('kinetic', { fill: '#c0392b', fillOpacity: 0.15, stroke: '#c9ccd6', strokeWidth: 2, dashArray: '2,3' });
    expect(svg).toContain('<polygon points="16,3 29,16 16,29 3,16"');
    expect(svg).toContain('fill="#c0392b" fill-opacity="0.15"');
    expect(svg).toContain('stroke-dasharray="2,3"');
    expect(shapeMarkup('political', { fill: '#fff', stroke: '#000', strokeWidth: 1 }).match(/<circle/g)).toHaveLength(2);
  });
});
