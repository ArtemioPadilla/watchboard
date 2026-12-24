/** A picture its publisher no longer serves leaves no gap (an onerror attribute would be refused by the CSP). */
export function dropBrokenImages(doc: Document, images: string, holder: string, onDrop?: (holder: Element) => void): void {
  for (const img of doc.querySelectorAll<HTMLImageElement>(images)) {
    const drop = () => {
      const el = img.closest(holder);
      if (!el) return;
      onDrop?.(el);
      el.remove();
    };
    if (img.complete && img.naturalWidth === 0) drop();
    else img.addEventListener('error', drop, { once: true });
  }
}
