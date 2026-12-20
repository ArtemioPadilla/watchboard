/**
 * An element that shows `text` as text, never as markup.
 *
 * Leaflet's `bindTooltip` and `bindPopup` take a string as HTML. The names
 * they are given here come from open datasets: radio-browser.info stations,
 * which anyone can edit, OpenStreetMap towers, DeepStateMAP labels. A name
 * such as `<img src=x onerror=…>` became an element of the page (the CSP
 * stops the script, not the markup or the request). Passing an element whose
 * `textContent` is the name leaves nothing to interpret (security audit
 * round 3, N11).
 *
 * `doc` is a parameter so the function can be tested without a DOM.
 */
export function textElement(text: string, doc: Pick<Document, 'createElement'> = document): HTMLElement {
  const el = doc.createElement('span');
  el.textContent = text;
  return el;
}
