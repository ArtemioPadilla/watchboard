/**
 * The network round a name, or the ways between two: rings by distance, a
 * colour per kind, a line as thick as the link is strong (network.ts). It can
 * be zoomed and dragged; names keep their 14 px at any zoom, so zooming in is
 * what makes room for more of them.
 *
 * Every node is a button and the drawing is one Tab stop: the arrows move
 * from node to node. A line can be pressed as well: the news of its two ends.
 */
import { useMotionPreference } from '../shared/useMotionPreference';
import { keyed, told } from './GraphMap';
import { leave, spots } from './stage-spots';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { KIND_CLASS, placeNames, spread, type DrawnNode, type Drawing, type Point } from '../../../lib/ontology/network';
import { labelIn, labelIsEnglish, type ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { stepsText, xs } from '../../../lib/ontology/explorer-i18n';
import { rovingTarget } from '../../../lib/map-keyboard';

interface Props {
  drawing: Drawing;
  layout: (tall: boolean) => Map<string, Point>;
  /** Always named: the centre, or both ends. */
  ends: string[];
  selected?: string;
  /** Nodes and links that stay lit while something is selected. */
  way: string[];
  label: string;
  locale: ExplorerLocale;
  onSelect: (ref: string) => void;
  /** A line between two names, neither of them the centre. */
  onTie: (a: string, b: string) => void;
  /** A second press: its own network. */
  onOwn: (ref: string) => void;
}

interface View { k: number; x: number; y: number }
const FIT: View = { k: 1, x: 0, y: 0 };
const MAX_ZOOM = 6;
/** Half a node's button (graph-explorer.css). */
const HALF = 14;
const RADIUS = [15, 10, 7, 6];
let pen: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();
/** How wide a name is on one line, in the page's own type. */
function wideOf(text: string, bold: boolean, el: HTMLElement | null): number {
  const key = `${bold}${text}`;
  let got = widths.get(key);
  if (got === undefined) {
    pen ??= document.createElement('canvas').getContext('2d');
    if (!pen || !el) return text.length * 8;
    const style = getComputedStyle(el);
    pen.font = `${bold ? 700 : 400} ${parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.875}px ${style.fontFamily}`;
    got = pen.measureText(text).width;
    // Before the type arrives it is the fallback's width: not worth keeping.
    if (document.fonts.status === 'loaded') widths.set(key, got);
  }
  return got;
}
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export default function NetworkCanvas({ drawing, layout, ends, selected, way, label, locale, onSelect, onTie, onOwn }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>(FIT);
  const [stop, setStop] = useState(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const { still } = useMotionPreference();
  /** From the drawing before this one each name walks to its place. */
  const [walking, setWalking] = useState(() => spots.size > 0 && !still);

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w, h } = size;
  const at = useMemo(() => layout(h > w), [layout, h > w]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setView(FIT);
    setStop(0);
  }, [at]);

  /** Zoom by `f` keeping the point (px, py) of the drawing where it is. */
  const zoom = useCallback((f: number, px = w / 2, py = h / 2) => setView((v) => {
    const k = Math.min(MAX_ZOOM, Math.max(1, v.k * f));
    if (k === 1) return FIT;
    const r = k / v.k;
    return { k, x: px - w / 2 - (px - w / 2 - v.x) * r, y: py - h / 2 - (py - h / 2 - v.y) * r };
  }), [w, h]);

  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.005)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (!pointers.current.size) moved.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const all = [...pointers.current.values()];
    const [dx, dy] = [e.clientX - was.x, e.clientY - was.y];
    if (!moved.current && Math.hypot(dx, dy) < 4) return;
    if (!moved.current) box.current!.setPointerCapture(e.pointerId);
    moved.current = true;
    if (all.length === 2) {
      const other = all.find((p) => p !== was)!;
      const r = box.current!.getBoundingClientRect();
      const before = Math.hypot(was.x - other.x, was.y - other.y);
      zoom(Math.hypot(e.clientX - other.x, e.clientY - other.y) / Math.max(1, before), (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top);
    }
    setView((v) => (v.k === 1 ? v : { ...v, x: v.x + dx / all.length, y: v.y + dy / all.length }));
    was.x = e.clientX;
    was.y = e.clientY;
  };
  const up = (e: PointerEvent) => void pointers.current.delete(e.pointerId);

  // ── What stands where, in pixels ──
  // The name of the drawing is over its top: what it is of starts under it.
  const middle = h / 2 + 20;
  const [halfW, halfH] = [Math.max(0, w / 2 - 34), Math.max(0, h / 2 - 54)];
  const radiusOf = (n: DrawnNode) => (ends.includes(n.ref) ? RADIUS[0] : RADIUS[Math.min(n.d, 3)]);
  const aside = useMemo(() => spread(drawing.nodes.map((n) => { const p = at.get(n.ref) ?? { x: 0, y: 0 }; return { ref: n.ref, x: p.x * halfW, y: p.y * halfH, r: radiusOf(n) }; }), 5), [drawing, at, halfW, halfH, ends]); // eslint-disable-line react-hooks/exhaustive-deps
  const placed = useMemo(() => {
    const lit = new Set(way);
    // The way to the selection first, then by distance and by how much news each has.
    const order = [...drawing.nodes].sort((a, b) => Number(ends.includes(b.ref)) - Number(ends.includes(a.ref)) || Number(lit.has(b.ref)) - Number(lit.has(a.ref)) || a.d - b.d);
    return order.map((n) => {
      const p = at.get(n.ref) ?? { x: 0, y: 0 };
      const by = aside.get(n.ref)!;
      const text = labelIn(n, locale);
      return { n, ref: n.ref, text, wide: wideOf(text, ends.includes(n.ref), box.current), r: radiusOf(n), x: w / 2 + (p.x * halfW + by.x) * view.k + view.x, y: middle + (p.y * halfH + by.y) * view.k + view.y };
    });
  }, [drawing, at, aside, way, ends, locale, w, h, halfW, halfH, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => (w ? placeNames(placed, { w, h }, new Set([...ends, ...way]), [told(w), keyed(w, h)]) : new Map()), [placed, w, h, ends, way]);
  const spot = new Map(placed.map((p) => [p.ref, p]));
  useEffect(() => {
    if (!walking || !w) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setWalking(false)));
    return () => cancelAnimationFrame(id);
  }, [walking, w]);
  const leaving = useRef<() => void>(() => undefined);
  leaving.current = () => leave(placed.map((p) => [p.ref, p]));
  useEffect(() => () => leaving.current(), []);
  const litNodes = new Set(way);
  const litLinks = new Set(way.slice(1).map((r, i) => pairKey(way[i], r)));
  const dim = way.length > 1;
  // Round the drawing, ring by ring, whatever the order they are painted in.
  const stops = drawing.nodes;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === '+' || e.key === '=') return zoom(1.4);
    if (e.key === '-') return zoom(1 / 1.4);
    const next = rovingTarget(stop, e.key, stops.length);
    if (next === null) return;
    e.preventDefault();
    setStop(next);
    box.current!.querySelector<HTMLElement>(`[data-node="${stops[next].ref}"]`)?.focus();
  };

  return (
    <div className="gx-net">
      <div
        ref={box}
        className="gx-canvas"
        role="group"
        aria-label={label}
        data-testid="graph-canvas"
        data-zoomed={view.k > 1}
        data-walking={walking}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
        onKeyDown={onKeyDown}
      >
        <svg width={w} height={h} aria-hidden="true" focusable="false" className="gx-edges">
          {drawing.links.map((l) => {
            const [a, b] = [spot.get(l.a), spot.get(l.b)];
            if (!a || !b) return null;
            const lit = litLinks.has(pairKey(l.a, l.b));
            return <g key={pairKey(l.a, l.b)}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`gx-edge${l.tree ? ' is-tree' : ''}${lit ? ' is-lit' : dim ? ' is-dim' : ''}`} strokeWidth={1 + Math.min(5, l.s * 9)} /><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="gx-edge-press" data-tie={pairKey(l.a, l.b)} onClick={() => { if (!moved.current) ends[0] === l.a ? onSelect(l.b) : ends[0] === l.b ? onSelect(l.a) : onTie(l.a, l.b); }} /></g>;
          })}
        </svg>
        {placed.map(({ n, ref, r, x, y, text }) => {
          const name = names.get(ref);
          const i = stops.findIndex((s) => s.ref === ref);
          const out = x < -20 || y < -20 || x > w + 20 || y > h + 20;
          return (
            <button
              key={ref}
              type="button"
              className={`gx-node ${KIND_CLASS[n.kind]}${dim && !litNodes.has(ref) ? ' is-dim' : ''}${ends.includes(ref) ? ' is-end' : ''}`}
              data-node={ref}
              data-steps={n.d}
              aria-pressed={selected === ref}
              tabIndex={i === stop ? 0 : -1}
              title={text}
              hidden={out}
              style={walking ? ((p) => ({ transform: `translate(${p?.x ?? w / 2}px, ${p?.y ?? h / 2}px)`, opacity: p ? 1 : 0 }))(spots.get(ref)) : { transform: `translate(${x}px, ${y}px)` }}
              onFocus={() => setStop(i)}
              onClick={() => !moved.current && onSelect(ref)}
              onDoubleClick={() => !ends.includes(ref) && onOwn(ref)}
            >
              <span className="gx-dot" style={{ width: 2 * r, height: 2 * r }} aria-hidden="true" />
              {name
                ? <span className="gx-node-name" lang={labelIsEnglish(n, locale) ? 'en' : undefined} style={{ left: name.x - x + HALF, top: name.y - y + HALF, width: name.w, maxHeight: name.h }}>{text}</span>
                : <span className="sr-only" lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{text}</span>}
              {n.d > 0 && <span className="sr-only">, {stepsText(n.d, locale)}</span>}
            </button>
          );
        })}
      </div>
      <div className="gx-zoom">
        <button type="button" className="wb-pill wb-pill--icon wb-pill--over" aria-label={xs('zoomIn', locale)} disabled={view.k >= MAX_ZOOM} onClick={() => zoom(1.5)}>+</button>
        <button type="button" className="wb-pill wb-pill--icon wb-pill--over" aria-label={xs('zoomOut', locale)} disabled={view.k === 1} onClick={() => zoom(1 / 1.5)}>−</button>
        {view.k > 1 && <button type="button" className="wb-pill wb-pill--over" onClick={() => setView(FIT)}>{xs('zoomAll', locale)}</button>}
      </div>
    </div>
  );
}
