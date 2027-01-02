/**
 * The whole graph as a map, or a part of it: a thousand names on a canvas,
 * each always in the same place (network-layout.ts), so going from all of it
 * to a region and back never moves what the reader had found. From afar the
 * regions have names; closer, the names themselves appear as they fit.
 *
 * The canvas is for the eye. The regions are buttons over it, and every name
 * is in the lists beside it, which is the way in for a keyboard or a screen
 * reader. No dot covers another: they step aside, just enough (`spread`). A
 * line can be pressed too: it is the news that name both ends.
 */
import { traceKind } from '../../../lib/ontology/kind-shape';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { placeNames, spread, type Kind, type NameBox, type Network, type NetNode, type Point, type Region } from '../../../lib/ontology/network';
import type { Activity } from '../../../lib/ontology/activity';
import { labelIn, type ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { xs } from '../../../lib/ontology/explorer-i18n';
import { news } from './news-count';
import { leave, spots as before } from './stage-spots';
import { useMotionPreference } from '../shared/useMotionPreference';

interface Props {
  net: Network;
  /** What is drawn; null for all of it. */
  shown: ReadonlySet<string> | null;
  /** Places of their own, for a selection; else each name stands where it always does. */
  places?: ReadonlyMap<string, Point>;
  hidden: ReadonlySet<Kind>;
  /** The news of the days on the screen: sizes and lines are theirs, not of all time. */
  activity?: Activity | null;
  /** What grew the most in them, named first. */
  grew?: readonly string[];
  /** Named over the drawing while nothing is left out. */
  regions: Region[];
  selected?: string;
  /** The tie whose news are open. */
  tie?: readonly [string, string];
  /** The reader's own names: ringed. */
  picked: readonly string[];
  locale: ExplorerLocale;
  regionName: (r: Region) => string;
  onSelect: (ref: string | undefined) => void;
  onRegion: (lead: string) => void;
  onTie: (a: string, b: string) => void;
  /** A second press on a name: its own network. */
  onOwn: (ref: string) => void;
}

/** What stands in the middle, and pixels per unit: across, and up and down. */
interface View { x: number; y: number; sx: number; sy: number }
const NONE: readonly string[] = [];
const CLOSEST = 14;
/** A wide screen may stretch the drawing this much, so it is not a square in the middle. */
const STRETCH = 1.5;
const MARGIN = 38;
const GLIDE_MS = 420;
const NAMED_AT_MOST = 150;
/** Two presses this close are one double press. */
const DOUBLE_MS = 380;
interface Tie { a: NetNode; b: NetNode; s: number; n: number }
/** Room for what the drawing says, over it. */
export const told = (w: number): NameBox => ({ ref: '', x: 0, y: 0, w: Math.min(330, w * 0.78), h: 66 });
/** Room for the key, under the drawing. */
export const keyed = (w: number, h: number): NameBox => ({ ref: '', x: 0, y: h - (w < 460 ? 52 : 32), w: Math.min(430, w), h: 52 });
/** Lines of a few days: past these they are a grey cloud. */
const TIES_AT_MOST = 130;
/** A name with no news in the days shown: there, and no more. */
const QUIET = 1.3;
const COLOURS: Record<Kind, string> = { person: '--accent-amber', group: '--accent-purple', place: '--accent-green', t: '--accent-blue' };

export default function GraphMap({ net, shown, places, hidden, activity, grew = NONE, regions, selected, tie, picked, locale, regionName, onSelect, onRegion, onTie, onOwn }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [hover, setHover] = useState<string>();
  const [line, setLine] = useState<Tie | null>(null);
  const lastPress = useRef({ ref: '', at: 0, x: 0, y: 0 });
  /** How far each has stepped aside, in the graph's own units, and where it is going. */
  const aside = useRef(new Map<string, { x: number; y: number }>());
  const came = useRef(false);
  const [fonts, setFonts] = useState(false);
  const { still } = useMotionPreference();
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const glide = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const { w, h } = size;

  const nodes = useMemo(() => [...net.nodes.values()].filter((n) => n.region >= 0 && !hidden.has(n.kind) && (!shown || shown.has(n.ref))).map((n) => ({ ...n, ...places?.get(n.ref) })).sort((a, b) => b.events - a.events), [net, shown, places, hidden]);
  const on = useMemo(() => new Set(nodes.map((n) => n.ref)), [nodes]);
  const ties = useMemo(() => activity ? activity.ties.filter((l) => on.has(l.a) && on.has(l.b)).slice(0, TIES_AT_MOST).map((l) => ({ a: net.nodes.get(l.a)!, b: net.nodes.get(l.b)!, s: l.s, n: l.n })) : nodes.flatMap((a) => net.links.get(a.ref)!.filter((l) => a.ref < l.to && on.has(l.to)).map((l) => ({ a, b: net.nodes.get(l.to)!, s: l.s, n: l.n }))).sort((x, y) => x.s - y.s), [nodes, on, net, activity]);

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    void document.fonts.ready.then(() => setFonts(true));
    return () => ro.disconnect();
  }, []);

  const fit = useMemo((): View | null => {
    if (!w || !nodes.length) return null;
    const xs_ = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const [x0, x1, y0, y1] = [Math.min(...xs_), Math.max(...xs_), Math.min(...ys), Math.max(...ys)];
    const [a, b] = [(w - 2 * MARGIN) / Math.max(60, x1 - x0), (h - 2 * MARGIN) / Math.max(60, y1 - y0)];
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, sx: Math.min(a, b * STRETCH), sy: Math.min(b, a * STRETCH) };
  }, [nodes, w, h]);
  const zoom = view && fit ? view.sy / fit.sy : 1;
  const zoomed = zoom > 1.02;

  /** To another view, passing through what lies between: the reader sees where the part is. */
  const go = useCallback((to: View) => {
    cancelAnimationFrame(glide.current);
    const from = viewRef.current;
    if (!from || still) return setView(to);
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS);
      const e = t * (2 - t);
      const mix = (a: number, b: number) => a * (b / a) ** e;
      const sy = mix(from.sy, to.sy);
      // Closer and across at one pace, or the target would leave the screen on the way.
      const p = Math.abs(to.sy - from.sy) < 1e-6 ? e : (1 / sy - 1 / from.sy) / (1 / to.sy - 1 / from.sy);
      setView({ sx: mix(from.sx, to.sx), sy, x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p });
      if (t < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  }, [still]);
  useEffect(() => () => cancelAnimationFrame(glide.current), []);
  useEffect(() => { if (fit) go(fit); }, [fit]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = useCallback((n: { ref?: string; x: number; y: number }, v: View) => {
    const by = n.ref ? aside.current.get(n.ref) : undefined;
    return { x: (n.x + (by?.x ?? 0) - v.x) * v.sx + w / 2, y: (n.y + (by?.y ?? 0) - v.y) * v.sy + h / 2 };
  }, [w, h]);
  const zoomBy = useCallback((f: number, px = w / 2, py = h / 2, smooth = false) => {
    const v = viewRef.current;
    if (!v || !fit) return;
    const k = Math.min(CLOSEST, Math.max(1, (v.sy / fit.sy) * f));
    if (k === 1) return smooth ? go(fit) : setView(fit);
    const [sx, sy] = [fit.sx * k, fit.sy * k];
    const [x, y] = [v.x + (px - w / 2) / v.sx, v.y + (py - h / 2) / v.sy];
    const to = { sx, sy, x: x - (px - w / 2) / sx, y: y - (py - h / 2) / sy };
    if (smooth) go(to);
    else setView(to);
  }, [fit, w, h, go]);

  // A name chosen in a list, or found by the search, comes into view; from afar all of it already is.
  useEffect(() => {
    const n = selected ? nodes.find((x) => x.ref === selected) : undefined;
    const v = viewRef.current;
    if (!n || !v || !fit) return;
    const p = at(n, v);
    if (p.x > 60 && p.y > 40 && p.x < w - 60 && p.y < h - 60) return;
    if (v.sy > fit.sy * 1.02) go({ ...v, x: n.x, y: n.y });
  }, [selected, fit]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => {
      const v = viewRef.current;
      if (!v || !fit) return;
      e.preventDefault();
      cancelAnimationFrame(glide.current);
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.005)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fit, zoomBy]);

  // ── What is drawn ──
  // Over a few days a name is as big as its share of the news, and gets there by degrees: that is the film.
  const sizes = useMemo(() => {
    if (!activity) return null;
    const total = nodes.reduce((sum, n) => sum + (activity.count.get(n.ref) ?? 0), 0);
    const k = Math.min(w, 900, h * 1.6) * (selected ? 0.075 : 0.115) * (w < 500 ? 1.2 : 1);
    return new Map(nodes.flatMap((n) => { const c = activity.count.get(n.ref); return c ? [[n.ref, 1.2 + k * Math.sqrt(c / Math.max(total, selected ? 60 : 150))] as const] : []; }));
  }, [activity, nodes, w, h, selected]);
  // Where each one steps aside to, so that none covers another.
  const stepped = useMemo(() => {
    if (!fit) return null;
    const room = fit;
    const size = (n: NetNode): number => (sizes ? sizes.get(n.ref) ?? 0 : (2 + Math.sqrt(n.events) / 6) * (shown ? 1.25 : 1));
    const by = spread(nodes.filter((n) => size(n) > 2.2).map((n) => ({ ref: n.ref, x: (n.x - room.x) * room.sx, y: (n.y - room.y) * room.sy, r: size(n) })));
    return new Map([...by].map(([ref, p]) => [ref, { x: p.x / room.sx, y: p.y / room.sy }]));
  }, [nodes, sizes, fit, shown]);
  const now = useRef(new Map<string, number>());
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!stepped || !fit) return;
    // From another drawing the names walk here from where they stood in it.
    if (!came.current) {
      came.current = true;
      for (const n of nodes) {
        const p = before.get(n.ref);
        if (p && !still) aside.current.set(n.ref, { x: (p.x - w / 2) / fit.sx + fit.x - n.x, y: (p.y - h / 2) / fit.sy + fit.y - n.y });
      }
    }
    let raf = 0;
    const step = () => {
      let going = false;
      for (const ref of new Set([...aside.current.keys(), ...stepped.keys()])) {
        const [from, to] = [aside.current.get(ref) ?? { x: 0, y: 0 }, stepped.get(ref) ?? { x: 0, y: 0 }];
        const there = still || Math.hypot((to.x - from.x) * fit.sx, (to.y - from.y) * fit.sy) < 0.2;
        if (!there) going = true;
        aside.current.set(ref, there ? to : { x: from.x + (to.x - from.x) * 0.18, y: from.y + (to.y - from.y) * 0.18 });
      }
      if (sizes) for (const ref of new Set([...now.current.keys(), ...sizes.keys()])) {
        const [from, to] = [now.current.get(ref) ?? 0, sizes.get(ref) ?? 0];
        const next = still || Math.abs(to - from) < 0.1 ? to : from + (to - from) * 0.18;
        if (next !== to) going = true;
        if (next) now.current.set(ref, next);
        else now.current.delete(ref);
      }
      setFrame((f) => f + 1);
      if (going) raf = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(raf);
  }, [sizes, stepped, still]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the next drawing in this box finds.
  const leaving = useRef<() => void>(() => undefined);
  leaving.current = () => { const v = viewRef.current; if (v) leave(nodes.map((n) => [n.ref, at(n, v)])); };
  useEffect(() => () => leaving.current(), []);
  const grown = Math.min(2, zoom ** 0.45);
  const radius = useCallback((n: NetNode) => (sizes ? (now.current.get(n.ref) ?? QUIET) * grown : (2 + Math.sqrt(n.events) / 6) * grown * (shown ? 1.25 : 1)), [grown, shown, sizes]);
  const showRegions = !activity && !shown && zoom < 2.1;
  const regionBoxes = useMemo(() => {
    if (!showRegions || !view) return [];
    return regions.map((r) => {
      const p = at(r, view);
      const whole = regionName(r);
      const most = w < 500 ? 150 : 260;
      const text = whole.length * 8.2 + 20 > most ? whole.split(' · ')[0] : whole;
      const wide = Math.min(text.length * 8.2 + 20, most);
      return { r, text, box: { ref: r.lead, x: Math.min(Math.max(4, p.x - wide / 2), w - wide - 4), y: Math.min(Math.max(4, p.y - 32), h - 34), w: wide, h: 28 } };
    }).reduce<Array<{ r: Region; text: string; box: NameBox }>>((out, x) => {
      // Biggest first; one that would cover another waits for the reader to come closer.
      const clear = !out.some((o) => x.box.x < o.box.x + o.box.w + 4 && o.box.x < x.box.x + x.box.w + 4 && x.box.y < o.box.y + o.box.h + 2 && o.box.y < x.box.y + x.box.h + 2);
      return clear && x.box.w < w ? [...out, x] : out;
    }, []);
  }, [showRegions, regions, regionName, view, at, w, h]);

  const focus = hover ?? (tie ? undefined : selected);
  const isTie = (l: Tie): boolean => !!tie && ((l.a.ref === tie[0] && l.b.ref === tie[1]) || (l.a.ref === tie[1] && l.b.ref === tie[0]));
  // The open tie is drawn whatever its strength.
  const lines_ = useMemo(() => {
    const [a, b] = [tie && net.nodes.get(tie[0]), tie && net.nodes.get(tie[1])];
    return a && b && !ties.some(isTie) ? [...ties, { a, b, s: 1, n: 1 }] : ties;
  }, [ties, tie, net]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !view || !w) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const c = canvas.current!;
    if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) [c.width, c.height] = [Math.round(w * ratio), Math.round(h * ratio)];
    const style = getComputedStyle(c);
    const token = (name: string) => style.getPropertyValue(name).trim();
    const colour = Object.fromEntries((Object.keys(COLOURS) as Kind[]).map((k) => [k, token(COLOURS[k])])) as Record<Kind, string>;
    const [ink, soft, ground] = [token('--text-primary'), token('--text-secondary'), token('--bg-secondary')];
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const spots = new Map(nodes.map((n) => [n.ref, at(n, view)]));
    const near = tie && !hover ? new Set(tie) : line && !focus ? new Set([line.a.ref, line.b.ref]) : focus && on.has(focus) ? new Set([focus, ...(activity ? ties.flatMap((l) => (l.a.ref === focus ? [l.b.ref] : l.b.ref === focus ? [l.a.ref] : [])) : net.links.get(focus)!.map((l) => l.to))]) : null;
    const seen = (p: { x: number; y: number }, m = 0) => p.x > -m && p.y > -m && p.x < w + m && p.y < h + m;

    // The strongest ties from afar, the weaker ones as there is room to tell them apart.
    const least = activity ? 0 : shown ? 0.02 : 0.17 / zoom ** 1.2;
    ctx.strokeStyle = soft;
    for (const l of lines_) {
      const { a, b, s, n } = l;
      const mine = l === line || isTie(l) || (focus && (a.ref === focus || b.ref === focus));
      if (s < least && !mine) continue;
      const [p, q] = [spots.get(a.ref), spots.get(b.ref)];
      if (!p || !q || (!seen(p) && !seen(q))) continue;
      ctx.globalAlpha = mine ? (l === line || isTie(l) ? 0.95 : 0.3 + Math.min(0.6, s)) : near ? 0.06 : Math.min(0.6, 0.12 + s * 0.5);
      ctx.strokeStyle = mine ? ink : soft;
      ctx.lineWidth = activity ? (l === line || isTie(l) ? 1.5 : 0) + 0.6 + Math.min(3.5, Math.sqrt(n) * 0.55) : mine ? 1 + Math.min(4, s * 8) : 0.6 + Math.min(3, s * 3);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      const c1 = bend(p, q);
      ctx.quadraticCurveTo(c1.x, c1.y, q.x, q.y);
      ctx.stroke();
    }
    const drawn = sizes ? [...nodes].sort((a, b) => radius(b) - radius(a)) : [...nodes].reverse();
    for (const n of drawn) {
      const p = spots.get(n.ref)!;
      if (!seen(p, 20)) continue;
      const quiet = sizes && !now.current.has(n.ref);
      ctx.globalAlpha = quiet ? 0.45 : near && !near.has(n.ref) ? 0.22 : 1;
      ctx.fillStyle = quiet ? soft : colour[n.kind];
      traceKind(ctx, n.kind, p.x, p.y, radius(n));
      ctx.fill();
      if (activity && !quiet && radius(n) > 4 && (n.k === 't' || n.topic)) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.3;
        traceKind(ctx, n.kind, p.x, p.y, radius(n) + 2);
        ctx.stroke();
      }
      if (n.ref === selected || picked.includes(n.ref)) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = n.ref === selected ? 3 : 1.5;
        traceKind(ctx, n.kind, p.x, p.y, radius(n) + 3);
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    const family = style.fontFamily;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const type = (bold: boolean) => `${bold ? 700 : 400} ${rem * 0.875}px ${family}`;
    const first = (n: NetNode) => (n.ref === hover || n.ref === selected || tie?.includes(n.ref) || n.ref === line?.a.ref || n.ref === line?.b.ref ? 2 : near?.has(n.ref) || picked.includes(n.ref) || grew.includes(n.ref) ? 1 : 0);
    const inView = nodes.filter((n) => seen(spots.get(n.ref)!));
    // From afar the regions speak; the names of the biggest go where they leave room.
    const candidates = [...inView].filter((n) => (!near || near.has(n.ref)) && (!sizes || first(n) > 1 || sizes.has(n.ref))).sort((a, b) => first(b) - first(a) || (sizes ? sizes.get(b.ref)! - sizes.get(a.ref)! : 0)).slice(0, sizes ? Math.round((w < 500 ? 18 : 48) * Math.max(1, zoom)) : NAMED_AT_MOST);
    ctx.font = type(false);
    const items = candidates.map((n) => ({ ref: n.ref, wide: ctx.measureText(labelIn(n, locale)).width + 4, ...spots.get(n.ref)!, r: radius(n) + 1 }));
    const dots = inView.filter((n) => (!near || near.has(n.ref)) && (!sizes || radius(n) > 9)).map((n) => ({ ref: n.ref, ...spots.get(n.ref)!, r: radius(n) * 0.8 }));
    const names = placeNames(items, { w, h }, new Set([hover, selected, ...(tie ?? [])].filter((r): r is string => !!r)), [told(w), keyed(w, h), ...(near ? [] : regionBoxes.map((r) => r.box))], dots);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [ref, b] of names) {
      const strong = ref === hover || ref === selected || (!near && grew.includes(ref));
      ctx.font = type(strong);
      // An edge round the letters, not a box behind them: a box cut the dots in half.
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = ground;
      ctx.fillStyle = ink;
      lines(ctx, labelIn(net.nodes.get(ref)!, locale), b.w - 6, b.h > 24 ? 2 : 1).forEach((row, i, all) => {
        const y = b.y + b.h / 2 + (i - (all.length - 1) / 2) * 17;
        ctx.strokeText(row, b.x + b.w / 2, y);
        ctx.fillText(row, b.x + b.w / 2, y);
      });
    }
    // How much news a line is, before it is pressed.
    if (line && !hover) {
      const [p, q] = [spots.get(line.a.ref), spots.get(line.b.ref)];
      if (p && q) {
        const m = midway(p, q);
        const said = news(line.n, locale);
        ctx.font = type(true);
        const wide = ctx.measureText(said).width + 20;
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.roundRect(m.x - wide / 2, m.y - 14, wide, 28, 14);
        ctx.fill();
        ctx.fillStyle = ground;
        ctx.fillText(said, m.x, m.y + 1);
      }
    }
    ctx.globalAlpha = 1;
  }, [nodes, lines_, tie, line, on, net, view, zoom, w, h, at, radius, focus, hover, selected, picked, shown, regionBoxes, locale, fonts, activity, sizes, grew, frame]);

  const nearest = (clientX: number, clientY: number, reach: number): string | undefined => {
    if (!view) return undefined;
    const r = box.current!.getBoundingClientRect();
    let best: string | undefined;
    let least = Infinity;
    for (const n of nodes) {
      if (sizes && !sizes.has(n.ref) && n.ref !== selected && zoom < 2) continue;
      const p = at(n, view);
      const d = Math.hypot(p.x - (clientX - r.left), p.y - (clientY - r.top)) - radius(n);
      if (d < reach && d < least) [best, least] = [n.ref, d];
    }
    return best;
  };

  const lineAt = (clientX: number, clientY: number, reach: number): Tie | null => {
    if (!view) return null;
    const r = box.current!.getBoundingClientRect();
    const [x, y] = [clientX - r.left, clientY - r.top];
    const least = activity ? 0 : shown ? 0.02 : 0.17 / zoom ** 1.2;
    let best: Tie | null = null;
    let close = reach;
    for (const l of ties) {
      if (!l.a || !l.b || (l.s < least && l.a.ref !== selected && l.b.ref !== selected)) continue;
      const [p, q] = [nodes.find((n) => n.ref === l.a.ref), nodes.find((n) => n.ref === l.b.ref)];
      if (!p || !q) continue;
      const d = away({ x, y }, at(p, view), at(q, view));
      if (d < close) [close, best] = [d, l];
    }
    return best;
  };

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (!pointers.current.size) moved.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) {
      if (e.pointerType !== 'mouse') return;
      const name = nearest(e.clientX, e.clientY, 6);
      setHover(name);
      setLine(name ? null : lineAt(e.clientX, e.clientY, 6));
      return;
    }
    const all = [...pointers.current.values()];
    const [dx, dy] = [e.clientX - was.x, e.clientY - was.y];
    if (!moved.current && Math.hypot(dx, dy) < 5) return;
    if (!moved.current) {
      cancelAnimationFrame(glide.current);
      box.current!.setPointerCapture(e.pointerId);
    }
    moved.current = true;
    if (all.length === 2) {
      const other = all.find((p) => p !== was)!;
      const r = box.current!.getBoundingClientRect();
      zoomBy(Math.hypot(e.clientX - other.x, e.clientY - other.y) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y)), (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top);
    }
    if (zoomed) setView((v) => v && { ...v, x: v.x - dx / v.sx / all.length, y: v.y - dy / v.sy / all.length });
    was.x = e.clientX;
    was.y = e.clientY;
  };
  const up = (e: PointerEvent) => {
    const had = pointers.current.delete(e.pointerId);
    if (!had || e.type !== 'pointerup' || moved.current || (e.target as Element).closest('button')) return;
    const mouse = e.pointerType === 'mouse';
    const ref = nearest(e.clientX, e.clientY, mouse ? 6 : 16);
    // Twice on the same spot is twice on the same name: at the first press the drawing starts to
    // glide to it, and by the second another name was there, or none (11 of 30 names, 31 Dec 2026).
    const last = lastPress.current;
    const twice = !!last.ref && e.timeStamp - last.at < DOUBLE_MS && (last.ref === ref || Math.hypot(e.clientX - last.x, e.clientY - last.y) < (mouse ? 6 : 16));
    lastPress.current = { ref: twice ? '' : ref ?? '', at: e.timeStamp, x: e.clientX, y: e.clientY };
    if (twice) return onOwn(last.ref);
    const on_ = ref ? null : lineAt(e.clientX, e.clientY, mouse ? 7 : 14);
    if (on_) onTie(on_.a.ref, on_.b.ref);
    else onSelect(ref);
  };

  return (
    <div className="gx-net">
      <div
        ref={box}
        className="gx-canvas gx-map"
        role="group"
        aria-label={xs('mapLabel', locale)}
        data-testid="graph-map"
        data-zoomed={zoomed}
        data-names={nodes.length}
        data-over={!!hover}
        data-line={!!line}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={(e) => {
          up(e);
          setHover(undefined);
          setLine(null);
        }}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {!focus && regionBoxes.map(({ r, text, box: b }) => (
          <button key={r.lead} type="button" className="gx-region" data-region={r.lead} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} onClick={() => !moved.current && onRegion(r.lead)}>{text}</button>
        ))}
      </div>
      <div className="gx-zoom">
        <button type="button" className="wb-pill wb-pill--icon wb-pill--over" aria-label={xs('zoomIn', locale)} disabled={zoom >= CLOSEST * 0.99} onClick={() => zoomBy(1.8, undefined, undefined, true)}>+</button>
        <button type="button" className="wb-pill wb-pill--icon wb-pill--over" aria-label={xs('zoomOut', locale)} disabled={!zoomed} onClick={() => zoomBy(1 / 1.8, undefined, undefined, true)}>−</button>
        {zoomed && <button type="button" className="wb-pill wb-pill--over" onClick={() => fit && go(fit)}>{xs('zoomAll', locale)}</button>}
      </div>
    </div>
  );
}

interface Spot { x: number; y: number }
/** Lines bend a little: two that share an end do not lie on each other. */
const BEND = 0.08;
const bend = (p: Spot, q: Spot): Spot => ({ x: (p.x + q.x) / 2 - (q.y - p.y) * BEND, y: (p.y + q.y) / 2 + (q.x - p.x) * BEND });
const along = (p: Spot, q: Spot, t: number): Spot => {
  const [c, u] = [bend(p, q), 1 - t];
  return { x: u * u * p.x + 2 * u * t * c.x + t * t * q.x, y: u * u * p.y + 2 * u * t * c.y + t * t * q.y };
};
const midway = (p: Spot, q: Spot): Spot => along(p, q, 0.5);
/** How far a press is from a line, its two ends left to the names. */
function away(at: Spot, p: Spot, q: Spot): number {
  let least = Infinity;
  for (let t = 0.08; t < 0.93; t += 0.03) {
    const s = along(p, q, t);
    least = Math.min(least, Math.hypot(s.x - at.x, s.y - at.y));
  }
  return least;
}

/** A name on one line or two, the second one cut if it must. */
function lines(ctx: CanvasRenderingContext2D, text: string, wide: number, most: 1 | 2): string[] {
  if (most === 1 || ctx.measureText(text).width <= wide) return [text];
  const words = text.split(' ');
  let one = words.shift()!;
  while (words.length && ctx.measureText(`${one} ${words[0]}`).width <= wide) one += ` ${words.shift()}`;
  let two = words.join(' ');
  if (!two) return [one];
  while (two.length > 1 && ctx.measureText(`${two}…`).width > wide && ctx.measureText(two).width > wide) two = two.slice(0, -1);
  return [one, two === words.join(' ') ? two : `${two.trimEnd()}…`];
}
