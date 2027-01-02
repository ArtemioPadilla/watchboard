/**
 * One screen: the drawing fills it, the days are always under it and what is
 * chosen beside it — on a phone, in a sheet that is pulled up. Nothing of the
 * page scrolls but that panel, so a press never sends the drawing out of sight.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { xs } from '../../../lib/ontology/explorer-i18n';
import type { ExplorerLocale } from '../../../lib/ontology/explorer-view';

interface Props {
  locale: ExplorerLocale;
  /** Where the reader is, and the way back. */
  crumbs: ReactNode;
  search: ReactNode;
  filters: ReactNode;
  /** How many filters are on. */
  filtering: number;
  /** What the drawing says, over it. */
  tell?: ReactNode;
  /** What each silhouette of the drawing is. */
  kinds?: ReactNode;
  children: ReactNode;
  side: ReactNode;
  time?: ReactNode;
  /** Changes with what is chosen: the panel goes back to its top, and the sheet down. */
  view: string;
}

export default function Stage({ locale, crumbs, search, filters, filtering, tell, kinds, children, side, time, view }: Props) {
  const [up, setUp] = useState(false);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  useEffect(() => {
    panel.current?.scrollTo({ top: 0 });
    setUp(false);
  }, [view]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    // The keyboard went on to something else: the panel would cover it.
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div className="gx-stage">
      <div className="gx-top">
        <div className="gx-crumbs">{crumbs}</div>
        {search}
        <div ref={box} className="gx-filter">
          <button type="button" className="wb-pill" aria-expanded={open} aria-controls="gx-filters" data-testid="graph-filter" onClick={() => setOpen(!open)}>{xs('filter', locale)}{filtering > 0 && <> <span className="wb-count">{filtering}</span></>}</button>
          <div id="gx-filters" className="wb-panel gx-filter-panel" hidden={!open}>{filters}</div>
        </div>
      </div>
      <div className="gx-draw">
        {children}
        {tell && <div className="gx-tell">{tell}</div>}
        {kinds}
      </div>
      <aside
        ref={panel}
        className="gx-side"
        data-up={up}
        data-testid="graph-side"
        // To look for a name takes the room of the sheet pulled up.
        onFocus={(e) => { if ((e.target as HTMLElement).matches('input[type="search"]')) setUp(true); }}
      >
        <button
          type="button"
          className="gx-grip"
          aria-expanded={up}
          aria-label={xs(up ? 'sheetLess' : 'sheetMore', locale)}
          onClick={() => setUp(!up)}
          onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerUp={(e) => {
            const pulled = e.clientY - (from.current ?? e.clientY);
            from.current = null;
            // A press is the click's; a pull says which way.
            if (Math.abs(pulled) > 24) { e.preventDefault(); setUp(pulled > 0); }
          }}
        />
        <div className="gx-side-in">{side}</div>
      </aside>
      {time && <div className="gx-foot">{time}</div>}
    </div>
  );
}
