/** topics-client.ts — the filter of /topics/. The list is complete without it. */
import { rowMatches } from './topics-page';

export function installTopicFilter(doc: Document): void {
  const form = doc.querySelector<HTMLElement>('[data-topic-filter]');
  const input = form?.querySelector('input');
  const status = doc.querySelector<HTMLElement>('[data-topic-count]');
  if (!form || !input || !status) return;
  const rows = [...doc.querySelectorAll<HTMLElement>('[data-topic]')];
  const groups = [...doc.querySelectorAll<HTMLElement>('[data-topic-group]')];
  form.hidden = false;
  const apply = () => {
    let shown = 0;
    for (const r of rows) {
      const on = !input.value.trim() || rowMatches(r.dataset.topic ?? '', input.value);
      r.hidden = !on;
      if (on) shown += 1;
    }
    for (const g of groups) g.hidden = !g.querySelector('[data-topic]:not([hidden])');
    status.textContent = input.value.trim() ? (status.dataset[shown === 1 ? 'one' : 'many'] ?? '').replace('{n}', String(shown)) : '';
  };
  input.addEventListener('input', apply);
  apply();
}
