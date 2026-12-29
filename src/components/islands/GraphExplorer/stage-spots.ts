/**
 * Where each name stood on the screen, left by one drawing for the next: the
 * whole network and the one round a name fill the same box, so going from one
 * to the other the names walk to their new places instead of vanishing.
 */
export const spots = new Map<string, { x: number; y: number }>();

export function leave(at: Iterable<[string, { x: number; y: number }]>): void {
  spots.clear();
  for (const [ref, p] of at) spots.set(ref, { x: p.x, y: p.y });
}
