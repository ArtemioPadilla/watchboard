/**
 * Leaflet tooltips show dataset names as text (security audit round 3, N11).
 *
 * `bindTooltip("<string>")` is rendered as HTML, and the strings come from
 * radio-browser.info (anyone can edit a station), OpenStreetMap and
 * DeepStateMAP. The element built by textElement() carries the name in
 * `textContent`, which the browser never parses.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { textElement } from '../src/lib/text-element';

/** A document that records what was set, with no HTML parser to hide behind. */
function fakeDocument() {
  const created: Array<{ tag: string; textContent: string; innerHTMLSet: boolean }> = [];
  const doc = {
    createElement(tag: string) {
      const el = { tag, textContent: '', innerHTMLSet: false };
      Object.defineProperty(el, 'innerHTML', { set() { el.innerHTMLSet = true; }, get: () => '' });
      created.push(el);
      return el as unknown as HTMLElement;
    },
  };
  return { doc: doc as unknown as Pick<Document, 'createElement'>, created };
}

describe('textElement', () => {
  it('puts the text in textContent and never touches innerHTML', () => {
    const { doc, created } = fakeDocument();
    const hostile = '<img src=x onerror=alert(1)> Radio <b>Uno</b>';
    const el = textElement(hostile, doc);
    expect(created).toHaveLength(1);
    expect(created[0].tag).toBe('span');
    expect(el.textContent).toBe(hostile);
    expect(created[0].innerHTMLSet).toBe(false);
  });
});

describe('Leaflet tooltips and popups in src/', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|astro)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk('src');

  it('never hand Leaflet a string: every bindTooltip/bindPopup/setContent gets textElement(...)', () => {
    const bad: string[] = [];
    let calls = 0;
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\.(bindTooltip|bindPopup|setTooltipContent|setPopupContent)\(\s*([^\n]{0,60})/g)) {
        calls++;
        if (!m[2].startsWith('textElement(')) bad.push(`${f}: .${m[1]}(${m[2]}`);
      }
    }
    expect(bad).toEqual([]);
    // GeoLayersLeaflet's two tooltips: the check is looking at real calls.
    expect(calls).toBeGreaterThanOrEqual(2);
  });
});
