import React, {useEffect, useRef, useState} from 'react';
import {AbsoluteFill, continueRender, delayRender, useCurrentFrame} from 'remotion';
import {PROBE, type TextBox} from './qa';

/**
 * Wraps a composition and, once its fonts are in, prints every block of text
 * of the frame with where it is really drawn. Rendered as stills by the
 * check step only; the published video uses the plain compositions.
 */
export const LayoutProbe: React.FC<{children: React.ReactNode}> = ({children}) => {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useCurrentFrame();
  const [handle] = useState(() => delayRender('layout probe'));
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => {
      if (!live || !ref.current) return;
      console.log(PROBE + JSON.stringify({frame, boxes: measure(ref.current)}));
      continueRender(handle);
    });
    return () => {
      live = false;
    };
  }, [frame, handle]);
  return <AbsoluteFill ref={ref}>{children}</AbsoluteFill>;
};

const INLINE = /^inline/;

/** The nearest ancestor that lays its text out as one block: spans of a headline belong together. */
function blockOf(el: Element, root: Element): Element {
  let e = el;
  while (e !== root && e.parentElement && (getComputedStyle(e).display === 'inline' || e.tagName === 'tspan')) e = e.parentElement;
  return e;
}

export function measure(root: HTMLElement): TextBox[] {
  const origin = root.getBoundingClientRect();
  // The page may be drawn scaled: report frame pixels.
  const k = origin.width / 1080 || 1;
  const blocks = new Map<Element, TextBox & {main: number}>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent ?? '';
    const el = n.parentElement;
    if (!el || el.closest('style,script,defs')) continue;
    if (!text.trim()) {
      const had = blocks.get(blockOf(el, root));
      if (had) had.text += ' ';
      continue;
    }
    const range = document.createRange();
    range.selectNodeContents(n);
    const lines = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!lines.length) continue;
    let opacity = 1;
    let clipped = false;
    for (let e: Element | null = el; e && e !== root; e = e.parentElement) {
      const cs = getComputedStyle(e);
      opacity *= Number(cs.opacity);
      if (cs.overflow === 'hidden' && !INLINE.test(cs.display) && e.tagName.toLowerCase() !== 'svg') {
        const box = e.getBoundingClientRect();
        if (lines.some((r) => r.left < box.left - 2 || r.right > box.right + 2 || r.top < box.top - 2 || r.bottom > box.bottom + 2)) clipped = true;
      }
    }
    const cs = getComputedStyle(el);
    const paint = el instanceof SVGElement ? cs.fill : cs.color;
    const rgb = (paint.match(/[\d.]+/g) ?? ['255', '255', '255']).slice(0, 3).map(Number) as [number, number, number];
    // Glyphs fill about the middle 70 % of a line box: measure those, or tight headlines would overlap themselves.
    const rects = lines.map((r) => ({x: (r.left - origin.left) / k, y: (r.top - origin.top + r.height * 0.15) / k, w: r.width / k, h: (r.height * 0.7) / k}));
    const block = blockOf(el, root);
    const had = blocks.get(block);
    const size = rects.reduce((s, r) => s + r.w * r.h, 0);
    if (had) {
      had.text += text;
      had.lines.push(...rects);
      had.opacity = Math.max(had.opacity, opacity);
      had.clipped ||= clipped;
      if (size > had.main) Object.assign(had, {main: size, color: rgb, fontSize: parseFloat(cs.fontSize)});
    } else blocks.set(block, {text, lines: rects, layer: el.closest('[data-layer="map"]') ? 'map' : 'ui', fontSize: parseFloat(cs.fontSize), color: rgb, opacity, clipped, main: size});
  }
  return [...blocks.values()].map(({main: _main, ...b}) => ({...b, text: b.text.replace(/\s+/g, ' ').trim()}));
}
