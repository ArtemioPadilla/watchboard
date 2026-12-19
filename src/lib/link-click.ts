/**
 * Homepage tracker links (audit 2026-12-19): rows, cards and story circles
 * are real `<a href>` to the dashboard, so crawlers find the trackers and
 * readers can open one in a new tab, while a plain click keeps selecting the
 * tracker on the globe. This decides which clicks the browser should handle.
 */

/**
 * A click the browser should handle as a link: a button other than the
 * primary one, or with Ctrl/Cmd/Alt (new tab, new window, download). Shift is
 * not one: on the sidebar rows it has always meant "add to comparison".
 */
export function isNewTabClick(e: { button: number; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  return e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey;
}
