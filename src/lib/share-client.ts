/** share-client.ts — the "Share" buttons (static/ShareButton.astro). */
export async function shareOrCopy(url: string, title: string, nav: Navigator = navigator): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (nav.share) {
    try {
      await nav.share({ title, url });
      return 'shared';
    } catch (e) {
      // Closing the phone's menu is an answer: nothing gets copied behind the reader's back.
      if ((e as Error)?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await nav.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export function installShareButtons(doc: Document): void {
  for (const btn of doc.querySelectorAll<HTMLButtonElement>('.share-btn')) {
    btn.addEventListener('click', async () => {
      const said = await shareOrCopy(btn.dataset.shareUrl!, btn.dataset.shareTitle!);
      const text = said === 'copied' ? btn.dataset.shareCopied : said === 'failed' ? btn.dataset.shareFailed : undefined;
      if (!text) return;
      const toast = btn.querySelector('.share-toast')!;
      toast.textContent = text;
      setTimeout(() => { toast.textContent = ''; }, 2500);
    });
  }
}
