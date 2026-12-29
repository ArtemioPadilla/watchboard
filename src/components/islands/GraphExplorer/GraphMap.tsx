/**
 * The whole graph as a map, or a part of it: a thousand names on a canvas,
 * each always in the same place (network-layout.ts), so going from all of it
 * to a region and back never moves what the reader had found. From afar the
 * regions have names; closer, the names themselves appear as they fit.
 *
 * The canvas is for the eye. The regions are buttons over it, and every name
 * is in the lists beside it, which is the way in for a keyboard or a screen
 * reader. The wheel moves closer at once, and gives the page back its scroll
 * once all is in view; a finger scrolls the page until the drawing is zoomed.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { placeNames, type Kind, type NameBox, type Network, type NetNode, type Point, type Region } from '../../../lib/ontology/network';
import type { Activity } from '../../../lib/ontology/activity';
import { labelIn, type ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { xs } from '../../../lib/ontology/explorer-i18n';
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
  /** The day they end on, written over the drawing. */
  when?: string;
  /** What grew the most in them, named first. */
  grew?: readonly string[];
  /** Named over the drawing while nothing is left out. */
  regions: Region[];
  selected?: string;
  /** The reader's own names: ringed. */
  picked: readonly string[];
  locale: ExplorerLocale;
  regionName: (r: Region) => string;
  onSelect: (ref: string | undefined) => void;
  onRegion: (lead: string) => void;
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
/** Lines of a few days: past these they are a grey cloud. */
const TIES_AT_MOST = 130;
/** A name with no news in the days shown: there, and no more. */
const QUIET = 1.3;
const COLOURS: Record<Kind, string> = { person: '--accent-amber', group: '--accent-purple', place: '--accent-green', t: '--accent-blue' };

export default function GraphMap({ net, shown, places, hidden, activity, grew = NONE, when, regions, selected, picked, locale, regionName, onSelect, onRegion }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [hover, setHover] = useState<string>();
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

  const at = useCallback((n: Pick<NetNode, 'x' | 'y'>, v: View) => ({ x: (n.x - v.x) * v.sx + w / 2, y: (n.y - v.y) * v.sy + h / 2 }), [w, h]);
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
      const isZoomed = v.sy > fit.sy * 1.02;
      // All in view: scrolling down is the page's, and so is scrolling back up to its top.
      if (!isZoomed && !e.ctrlKey && (e.deltaY > 0 || window.scrollY > 120)) return;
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
    const k = Math.min(w, 900) * (selected ? 0.075 : 0.115) * (w < 500 ? 1.2 : 1);
    return new Map(nodes.flatMap((n) => { const c = activity.count.get(n.ref); return c ? [[n.ref, 1.2 + k * Math.sqrt(c / Math.max(total, selected ? 60 : 150))] as const] : []; }));
  }, [activity, nodes, w, selected]);
  const now = useRef(new Map<string, number>());
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!sizes) return;
    let raf = 0;
    const step = () => {
      let going = false;
      for (const ref of new Set([...now.current.keys(), ...sizes.keys()])) {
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
  }, [sizes, still]);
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

  const focus = hover ?? selected;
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
    const near = focus && on.has(focus) ? new Set([focus, ...(activity ? ties.flatMap((l) => (l.a.ref === focus ? [l.b.ref] : l.b.ref === focus ? [l.a.ref] : [])) : net.links.get(focus)!.map((l) => l.to))]) : null;
    const seen = (p: { x: number; y: number }, m = 0) => p.x > -m && p.y > -m && p.x < w + m && p.y < h + m;

    // The strongest ties from afar, the weaker ones as there is room to tell them apart.
    const least = activity ? 0 : shown ? 0.02 : 0.17 / zoom ** 1.2;
    ctx.strokeStyle = soft;
    for (const { a, b, s, n } of ties) {
      const mine = focus && (a.ref === focus || b.ref === focus);
      if (s < least && !mine) continue;
      const [p, q] = [spots.get(a.ref)!, spots.get(b.ref)!];
      if (!seen(p) && !seen(q)) continue;
      ctx.globalAlpha = mine ? 0.85 : near ? 0.05 : Math.min(0.5, 0.1 + s * 0.5);
      ctx.strokeStyle = mine ? ink : soft;
      ctx.lineWidth = activity ? 0.6 + Math.min(3.5, Math.sqrt(n) * 0.55) : mine ? 1 + Math.min(4, s * 8) : 0.6 + Math.min(3, s * 3);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    const drawn = sizes ? [...nodes].sort((a, b) => radius(b) - radius(a)) : [...nodes].reverse();
    for (const n of drawn) {
      const p = spots.get(n.ref)!;
      if (!seen(p, 20)) continue;
      const quiet = sizes && !now.current.has(n.ref);
      ctx.globalAlpha = quiet ? 0.45 : near && !near.has(n.ref) ? 0.22 : 1;
      ctx.fillStyle = quiet ? soft : colour[n.kind];
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius(n), 0, 7);
      ctx.fill();
      if (activity && !quiet && radius(n) > 4 && (n.k === 't' || n.topic)) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius(n) + 2, 0, 7);
        ctx.stroke();
      }
      if (n.ref === selected || picked.includes(n.ref)) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = n.ref === selected ? 3 : 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius(n) + 3, 0, 7);
        ctx.stroke();
      }
    }

    const family = style.fontFamily;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const type = (bold: boolean) => `${bold ? 700 : 400} ${rem * 0.875}px ${family}`;
    const first = (n: NetNode) => (n.ref === hover || n.ref === selected ? 2 : near?.has(n.ref) || picked.includes(n.ref) || grew.includes(n.ref) ? 1 : 0);
    const inView = nodes.filter((n) => seen(spots.get(n.ref)!));
    // From afar the regions speak; the names of the biggest go where they leave room.
    const candidates = [...inView].filter((n) => (!near || near.has(n.ref)) && (!sizes || first(n) > 1 || sizes.has(n.ref))).sort((a, b) => first(b) - first(a) || (sizes ? sizes.get(b.ref)! - sizes.get(a.ref)! : 0)).slice(0, sizes ? Math.round((w < 500 ? 18 : 48) * Math.max(1, zoom)) : NAMED_AT_MOST);
    ctx.font = type(false);
    const items = candidates.map((n) => ({ ref: n.ref, wide: ctx.measureText(labelIn(n, locale)).width + 4, ...spots.get(n.ref)!, r: radius(n) + 1 }));
    const dots = inView.filter((n) => (!near || near.has(n.ref)) && (!sizes || radius(n) > 9)).map((n) => ({ ref: n.ref, ...spots.get(n.ref)!, r: radius(n) * 0.8 }));
    const names = placeNames(items, { w, h }, new Set([hover, selected].filter((r): r is string => !!r)), when ? [{ ref: '', x: 0, y: 0, w: 210, h: 46 }] : near ? [] : regionBoxes.map((r) => r.box), dots);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [ref, b] of names) {
      const strong = ref === hover || ref === selected || (!near && grew.includes(ref));
      ctx.font = type(strong);
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = ground;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = ink;
      lines(ctx, labelIn(net.nodes.get(ref)!, locale), b.w - 6, b.h > 24 ? 2 : 1).forEach((line, i, all) => ctx.fillText(line, b.x + b.w / 2, b.y + b.h / 2 + (i - (all.length - 1) / 2) * 17));
    }
    ctx.globalAlpha = 1;
  }, [nodes, ties, on, net, view, zoom, w, h, at, radius, focus, hover, selected, picked, shown, when, regionBoxes, locale, fonts, activity, sizes, grew, frame]);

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

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (!pointers.current.size) moved.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) {
      if (e.pointerType === 'mouse') setHover(nearest(e.clientX, e.clientY, 6));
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
    if (had && e.type === 'pointerup' && !moved.current && !(e.target as Element).closest('button')) onSelect(nearest(e.clientX, e.clientY, e.pointerType === 'mouse' ? 6 : 16));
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
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={(e) => {
          up(e);
          setHover(undefined);
        }}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {when && <p className="gx-when">{when}</p>}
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
