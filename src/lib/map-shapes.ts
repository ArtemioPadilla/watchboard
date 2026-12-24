/**
 * One silhouette per category family (map-style.ts), the same on the 2D map,
 * the 3D globe, the filters and the selection card, so a category is told
 * apart by its shape as well as by its colour (two reds of ukraine-war had a
 * contrast of 1.42 as 10 px dots). Pure geometry in a 32 × 32 box.
 */
import type { CategoryFamily } from './map-style';

export interface FamilyShape {
  /** Polygon corners; absent for the round families. */
  points?: string;
  /** Radius of a round family. */
  r?: number;
  /** A light centre: politics, against the plain circle of a place. */
  dot?: number;
}

export const FAMILY_SHAPES: Record<CategoryFamily, FamilyShape> = {
  kinetic: { points: '16,3 29,16 16,29 3,16' },
  front: { points: '16,3 27,9.5 27,22.5 16,29 5,22.5 5,9.5' },
  military: { points: '5,5 27,5 27,27 5,27' },
  civilian: { points: '16,4 29,27 3,27' },
  infrastructure: { points: '16,3 28.5,12 24,27 8,27 3.5,12' },
  political: { r: 12, dot: 4.5 },
  place: { r: 11 },
};

export interface MarkStyle {
  fill: string;
  fillOpacity?: number;
  stroke: string;
  /** In the 32-unit box. */
  strokeWidth: number;
  dashArray?: string;
  /** Colour of the light centre. */
  dot?: string;
}

/** The silhouette as SVG elements for a 32 × 32 viewBox. Values come from our own tables, never from data. */
export function shapeMarkup(family: CategoryFamily, s: MarkStyle): string {
  const shape = FAMILY_SHAPES[family];
  const paint = `fill="${s.fill}" fill-opacity="${s.fillOpacity ?? 1}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linejoin="round"${s.dashArray ? ` stroke-dasharray="${s.dashArray}"` : ''}`;
  const body = shape.points ? `<polygon points="${shape.points}" ${paint}/>` : `<circle cx="16" cy="16" r="${shape.r}" ${paint}/>`;
  return shape.dot ? `${body}<circle cx="16" cy="16" r="${shape.dot}" fill="${s.dot ?? s.stroke}"/>` : body;
}
