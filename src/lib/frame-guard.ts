/**
 * Clickjacking guard for pages that handle credentials (/social/ keeps a
 * repo-write GitHub token in sessionStorage). GitHub Pages cannot send
 * `frame-ancestors` or `X-Frame-Options`, and `frame-ancestors` is ignored
 * in a <meta> CSP, so the page defends itself: an inline frame-buster in
 * src/pages/social.astro hides and breaks out of any frame, and the island
 * refuses to load or accept a token while framed (this helper).
 */
export function isFramed(win: Pick<Window, 'self' | 'top'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win) return false;
  try {
    return win.self !== win.top;
  } catch {
    // Reading `top` across origins can throw: that is a frame too.
    return true;
  }
}
