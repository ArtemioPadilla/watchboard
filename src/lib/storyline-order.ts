/**
 * storyline-order.ts — read a storyline from its start or from its latest step.
 * The page is written oldest first; this turns the list around and remembers
 * the choice in this browser. Without scripts the buttons stay hidden.
 */
export type StorylineOrder = 'oldest' | 'newest';
export const ORDER_KEY = 'watchboard-storyline-order';

export const orderFrom = (saved: string | null | undefined): StorylineOrder => (saved === 'newest' ? 'newest' : 'oldest');

/** The steps in the order asked, from their numbers. */
export function ordered<T>(items: readonly T[], numberOf: (item: T) => number, order: StorylineOrder): T[] {
  return [...items].sort((a, b) => (order === 'newest' ? numberOf(b) - numberOf(a) : numberOf(a) - numberOf(b)));
}

export function installStorylineOrder(doc: Document, win: Window): void {
  const box = doc.querySelector<HTMLElement>('[data-storyline-order]');
  const list = doc.querySelector<HTMLOListElement>('[data-testid="storyline-steps"]');
  if (!box || !list) return;
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('button[data-order]')];
  const show = (order: StorylineOrder) => {
    list.append(...ordered([...list.children] as HTMLElement[], (li) => Number(li.id.replace('step-', '')), order));
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.order === order));
  };
  for (const b of buttons) {
    b.addEventListener('click', () => {
      const order = orderFrom(b.dataset.order);
      show(order);
      try { win.localStorage.setItem(ORDER_KEY, order); } catch { /* private window */ }
    });
  }
  box.hidden = false;
  let saved: string | null = null;
  try { saved = win.localStorage.getItem(ORDER_KEY); } catch { /* private window */ }
  if (orderFrom(saved) === 'newest') show('newest');
}
