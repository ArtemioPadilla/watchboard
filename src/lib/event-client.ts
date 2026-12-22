/**
 * event-client.ts — the one thing the event page does in the browser: copy
 * its citation. Without JavaScript the text is there to select.
 */
import { trackEvent } from './analytics';

const COPIED_MS = 2_000;

export function installCitationCopy(root: ParentNode = document): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-copy-citation]')) {
    const label = button.textContent ?? '';
    const text = button.parentElement?.querySelector('[data-citation]');
    button.addEventListener('click', async () => {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text.textContent?.trim() ?? '');
      } catch {
        // No clipboard permission: leave the text selected, one key from copied.
        getSelection()?.selectAllChildren(text);
        return;
      }
      trackEvent('citation_copied', { path: location.pathname });
      button.textContent = button.dataset.copied ?? label;
      setTimeout(() => { button.textContent = label; }, COPIED_MS);
    });
  }
}
