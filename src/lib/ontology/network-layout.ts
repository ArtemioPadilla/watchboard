/**
 * ontology/network-layout.ts — where every name of the whole network stands,
 * and in which region. Build only (explorer.ts): the browser gets the result
 * in network.json, so the drawing of a thousand names opens at once and is the
 * same for every reader.
 *
 * Regions are communities of the ties themselves (Louvain, over `strength`),
 * not of our own categories: what the news tells together. Everything is
 * deterministic: names are visited in a fixed order and nothing is random.
 */
import { strength, type NetworkFile } from './network';

/** Regions smaller than this join the one they are most tied to. */
const MIN_REGION = 8;
/** Louvain's resolution: higher makes more, smaller regions. */
const RESOLUTION = 1.4;
const ROUNDS = 260;

type Weights = Array<Map<number, number>>;

function louvain(start: Weights, resolution: number): number[] {
  let w = start;
  let of = w.map((_, i) => i);
  for (;;) {
    const deg = w.map((m, i) => [...m].reduce((s, [j, x]) => s + (j === i ? 2 * x : x), 0));
    const total = deg.reduce((a, b) => a + b, 0) || 1;
    const com = w.map((_, i) => i);
    const sum = [...deg];
    let movedAny = false;
    for (let moved = true, pass = 0; moved && pass < 30; pass++) {
      moved = false;
      for (let i = 0; i < w.length; i++) {
        const to = new Map<number, number>();
        for (const [j, x] of w[i]) if (j !== i) to.set(com[j], (to.get(com[j]) ?? 0) + x);
        sum[com[i]] -= deg[i];
        let best = com[i];
        let gain = (to.get(best) ?? 0) - (resolution * sum[best] * deg[i]) / total;
        for (const [c, x] of [...to].sort((a, b) => a[0] - b[0])) {
          const g = x - (resolution * sum[c] * deg[i]) / total;
          if (g > gain + 1e-9) [best, gain] = [c, g];
        }
        sum[best] += deg[i];
        if (best !== com[i]) {
          com[i] = best;
          moved = movedAny = true;
        }
      }
    }
    if (!movedAny) return of;
    const ids = [...new Set(com)].sort((a, b) => a - b);
    const at = new Map(ids.map((c, i) => [c, i]));
    const next: Weights = ids.map(() => new Map());
    w.forEach((m, i) => m.forEach((x, j) => {
      const [a, b] = [at.get(com[i])!, at.get(com[j])!];
      // A tie inside a region is seen from both its ends.
      next[a].set(b, (next[a].get(b) ?? 0) + (a === b && i !== j ? x / 2 : x));
    }));
    of = of.map((c) => at.get(com[c])!);
    w = next;
  }
}

export interface Placed { region: number[]; x: number[]; y: number[] }

/** A region (biggest first; -1 for a name tied to nobody) and a place in [0, 1000]² for each node. */
export function placeNetwork(file: Pick<NetworkFile, 'nodes' | 'links'>): Placed {
  const n = file.nodes.length;
  const w: Weights = file.nodes.map(() => new Map());
  const ties: Array<[number, number, number]> = [];
  for (let i = 0; i < file.links.length; i += 3) {
    const [a, b, c] = file.links.slice(i, i + 3);
    const s = strength(c, file.nodes[a][4], file.nodes[b][4]);
    w[a].set(b, s);
    w[b].set(a, s);
    ties.push([a, b, s]);
  }
  const raw = louvain(w, RESOLUTION);
  const members = (c: number): number[] => raw.flatMap((x, i) => (x === c && w[i].size ? [i] : []));
  for (const c of [...new Set(raw)].map((x) => ({ x, m: members(x) })).filter((g) => g.m.length && g.m.length < MIN_REGION).sort((a, b) => a.m.length - b.m.length || a.x - b.x)) {
    const to = new Map<number, number>();
    for (const i of c.m) for (const [j, s] of w[i]) if (raw[j] !== c.x) to.set(raw[j], (to.get(raw[j]) ?? 0) + s);
    const best = [...to].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    if (best) for (const i of c.m) raw[i] = best[0];
  }
  const order = [...new Set(raw)].map((x) => ({ x, m: members(x) })).filter((g) => g.m.length).sort((a, b) => b.m.length - a.m.length || a.m[0] - b.m[0]);
  const region = raw.map(() => -1);
  order.forEach((g, r) => g.m.forEach((i) => { region[i] = r; }));

  if (!order.length) return { region, x: region.map(() => 0), y: region.map(() => 0) };

  // ── Places: each region starts as a disc on a ring, then ties pull and names push ──
  const x = new Array<number>(n).fill(0);
  const y = new Array<number>(n).fill(0);
  const R = order.length;
  // Tied regions next to each other round the ring.
  const between = Array.from({ length: R }, () => new Array<number>(R).fill(0));
  for (const [a, b, s] of ties) if (region[a] !== region[b]) { between[region[a]][region[b]] += s; between[region[b]][region[a]] += s; }
  const ring = [0];
  while (ring.length < R) {
    const last = ring[ring.length - 1];
    let best = -1;
    for (let r = 0; r < R; r++) if (!ring.includes(r) && (best < 0 || between[last][r] / Math.sqrt(order[r].m.length) > between[last][best] / Math.sqrt(order[best].m.length))) best = r;
    ring.push(best);
  }
  ring.forEach((r, i) => {
    const a = (2 * Math.PI * i) / R;
    order[r].m.forEach((v, k) => {
      const t = k * 2.399963;
      const d = 9 * Math.sqrt(k);
      x[v] = Math.cos(a) * 330 + Math.cos(t) * d;
      y[v] = Math.sin(a) * 330 + Math.sin(t) * d;
    });
  });
  const on = region.flatMap((r, i) => (r >= 0 ? [i] : []));
  const size = file.nodes.map((v) => 5 + Math.min(9, Math.sqrt(v[4]) / 4));
  for (let round = 0; round < ROUNDS; round++) {
    const heat = 14 * (1 - round / ROUNDS) + 0.4;
    const fx = new Float64Array(n);
    const fy = new Float64Array(n);
    for (let p = 0; p < on.length; p++) for (let q = p + 1; q < on.length; q++) {
      const [a, b] = [on[p], on[q]];
      let dx = x[a] - x[b];
      const dy = y[a] - y[b];
      if (!dx && !dy) dx = 0.01;
      const d2 = dx * dx + dy * dy;
      if (d2 > 90000) continue;
      const d = Math.sqrt(d2);
      const near = size[a] + size[b] + 8;
      const f = ((region[a] === region[b] ? 60 : 210) / d2 + (d < near ? (near - d) * 0.35 : 0) / d);
      fx[a] += dx * f; fy[a] += dy * f; fx[b] -= dx * f; fy[b] -= dy * f;
    }
    for (const [a, b, s] of ties) {
      const f = s * (region[a] === region[b] ? 0.12 : 0.02);
      const [dx, dy] = [x[a] - x[b], y[a] - y[b]];
      fx[a] -= dx * f; fy[a] -= dy * f; fx[b] += dx * f; fy[b] += dy * f;
    }
    const cx = new Float64Array(R);
    const cy = new Float64Array(R);
    for (const i of on) { cx[region[i]] += x[i] / order[region[i]].m.length; cy[region[i]] += y[i] / order[region[i]].m.length; }
    for (const i of on) {
      fx[i] += (cx[region[i]] - x[i]) * 0.045 - x[i] * 0.004;
      fy[i] += (cy[region[i]] - y[i]) * 0.045 - y[i] * 0.004;
      const f = Math.hypot(fx[i], fy[i]);
      const k = f > heat ? heat / f : 1;
      x[i] += fx[i] * k;
      y[i] += fy[i] * k;
    }
  }
  const [x0, x1] = [Math.min(...on.map((i) => x[i])), Math.max(...on.map((i) => x[i]))];
  const [y0, y1] = [Math.min(...on.map((i) => y[i])), Math.max(...on.map((i) => y[i]))];
  const k = 1000 / Math.max(x1 - x0, y1 - y0, 1);
  return {
    region,
    x: x.map((v, i) => (region[i] < 0 ? 0 : Math.round(500 + (v - (x0 + x1) / 2) * k))),
    y: y.map((v, i) => (region[i] < 0 ? 0 : Math.round(500 + (v - (y0 + y1) / 2) * k))),
  };
}
