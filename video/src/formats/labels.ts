/**
 * Where each map label goes so that none covers another: right of its pin,
 * else left, else below, else above; a label with no free spot is not drawn
 * (its pin still is). "GAZA CITY" and "RAFAH" were drawn on top of each other
 * in the 2026-12-18 deep dive. Pure: positions in, choices out.
 */

export interface LabelPin {
  x: number;
  y: number;
  label: string;
  /** The side tried first: away from the frame's right edge. */
  prefer?: 'left' | 'right';
}

export interface LabelSpot {
  show: boolean;
  align: 'left' | 'right';
  dy: number;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pin label metrics (ui.tsx Pin): 32 px JetBrains Mono, letter-spacing 2, offset 26 px from the dot. */
export const LABEL = { charW: 21.5, height: 40, gap: 26, top: -22, dot: 14, frameW: 1080, frameH: 1920 };

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export function labelBox(x: number, y: number, label: string, align: 'left' | 'right', dy: number): Box {
  const w = label.length * LABEL.charW;
  const y0 = y + LABEL.top + dy;
  return align === 'right' ? { x0: x + LABEL.gap, y0, x1: x + LABEL.gap + w, y1: y0 + LABEL.height } : { x0: x - LABEL.gap - w, y0, x1: x - LABEL.gap, y1: y0 + LABEL.height };
}

export function layoutLabels(pins: LabelPin[]): LabelSpot[] {
  const taken: Box[] = pins.map((p) => ({ x0: p.x - LABEL.dot, y0: p.y - LABEL.dot, x1: p.x + LABEL.dot, y1: p.y + LABEL.dot }));
  return pins.map((p, i) => {
    const first = p.prefer ?? (p.x > LABEL.frameW * 0.58 ? 'left' : 'right');
    const other = first === 'right' ? 'left' : 'right';
    const tries: [('left' | 'right'), number][] = [
      [first, 0],
      [other, 0],
      [first, 40],
      [first, -44],
      [other, 40],
      [other, -44],
    ];
    for (const [align, dy] of tries) {
      const box = labelBox(p.x, p.y, p.label, align, dy);
      const inFrame = box.x0 >= 0 && box.x1 <= LABEL.frameW && box.y0 >= 0 && box.y1 <= LABEL.frameH;
      if (inFrame && !taken.some((t, k) => k !== i && overlaps(box, t))) {
        taken.push(box);
        return { show: true, align, dy };
      }
    }
    return { show: false, align: first, dy: 0 };
  });
}
