/**
 * The defaults every `<div>` of our satori cards starts from.
 *
 * Satori up to 0.36 laid everything out with Yoga and its own defaults: every
 * element was a flex container, `position: relative` and `box-sizing:
 * border-box`. From 0.37 to 0.42 it switched to CSS's initial values (Taffy
 * layout, `display: block` for divs, `position: static`, `box-sizing:
 * content-box`, `border-style: none`). The cards were drawn against the old
 * defaults — a root of `width: 100%` plus padding, accent bars absolutely
 * placed inside their parent — and under the new ones they overflow the
 * 1200×630 frame: the date badge is cut off, the footer falls out of the
 * image and the accent bar disappears.
 *
 * Satori 0.49 also started to synthesize bold for text that asks for weight
 * 600+ when the font has no bold face. We register JetBrains Mono Regular
 * only, so every `fontWeight: 700` headline, which 0.26 drew regular, would
 * turn faux-bold; `fontSynthesis: 'none'` keeps the regular strokes. Drop it
 * (or register JetBrainsMono-Bold) to get the weight the styles ask for.
 *
 * Restating the old defaults on each node keeps the cards as they were drawn
 * (style keys a node sets still win, since they are spread after these).
 * Borders are written as shorthands with a style (`1px solid …`), so the
 * new `border-style: none` default does not affect them.
 */
export const SATORI_LEGACY_DEFAULTS = {
  display: 'flex',
  position: 'relative',
  boxSizing: 'border-box',
  fontSynthesis: 'none',
} as const;
