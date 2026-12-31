/**
 * One silhouette per kind of name in the network, as on the map (map-shapes.ts):
 * four round dots told a person from a country by orange or green alone. The
 * buttons and the key draw the same ones in CSS (graph-explorer.css).
 */
import type { Kind } from './network';

type Pen = Pick<CanvasRenderingContext2D, 'beginPath' | 'arc' | 'rect' | 'moveTo' | 'lineTo' | 'closePath'>;

/** The outline of a kind round (x, y), about as big as a circle of radius `r`: person ●, group ■, place a map pin, topic ◆. */
export function traceKind(pen: Pen, kind: Kind, x: number, y: number, r: number): void {
  pen.beginPath();
  if (kind === 'group') {
    const s = r * 0.9;
    pen.rect(x - s, y - s, 2 * s, 2 * s);
  } else if (kind === 't') {
    const s = r * 1.22;
    pen.moveTo(x, y - s);
    pen.lineTo(x + s, y);
    pen.lineTo(x, y + s);
    pen.lineTo(x - s, y);
    pen.closePath();
  } else if (kind === 'place') {
    pen.arc(x, y, r, Math.PI * 0.75, Math.PI * 0.25);
    pen.lineTo(x, y + r * Math.SQRT2);
    pen.closePath();
  } else pen.arc(x, y, r, 0, 7);
}
