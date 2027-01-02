/** site-videos-client.ts — the players of a page in the browser. Apart from site-videos.ts, which brings the schema's library. */
/** One voice at a time: a video that starts stops the others of the page. */
export function playOneAtATime(doc: Document): void {
  // `play` does not bubble.
  doc.addEventListener('play', (e) => {
    for (const v of doc.querySelectorAll<HTMLVideoElement>('video[data-video]')) if (v !== e.target) v.pause();
  }, true);
}
