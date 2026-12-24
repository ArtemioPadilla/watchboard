/**
 * entity-index-client.ts — the filter of /entity/: by name (no accents
 * needed, other spellings count) and by kind. Each group shows its first names
 * and folds the rest; a filter looks in both and opens what it finds. The list
 * is complete without it.
 */
import { rowMatches } from './topics-page';

export function installEntityFilter(doc: Document): void {
  const box = doc.querySelector<HTMLElement>('[data-entity-filter]');
  const input = box?.querySelector('input');
  const status = doc.querySelector<HTMLElement>('[data-entity-count]');
  if (!box || !input || !status) return;
  const kinds = [...box.querySelectorAll<HTMLButtonElement>('button[data-kind]')];
  const groups = [...doc.querySelectorAll<HTMLElement>('[data-entity-group]')];
  let kind = '';
  box.hidden = false;

  const apply = () => {
    const query = input.value.trim();
    let shown = 0;
    for (const g of groups) {
      let here = 0;
      for (const li of g.querySelectorAll<HTMLElement>('[data-name]')) {
        li.hidden = !!query && !rowMatches(li.dataset.name ?? '', query);
        if (!li.hidden) here += 1;
      }
      const rest = g.querySelector('details');
      if (rest) {
        const found = !!rest.querySelector('[data-name]:not([hidden])');
        rest.hidden = !found;
        rest.open = (!!query || kind === g.dataset.entityGroup) && found;
      }
      g.hidden = here === 0 || (!!kind && g.dataset.entityGroup !== kind);
      if (!g.hidden) shown += here;
    }
    status.textContent = query || kind ? (status.dataset[shown === 1 ? 'one' : 'many'] ?? '').replace('{n}', String(shown)) : '';
  };
  input.addEventListener('input', apply);
  for (const b of kinds) {
    b.addEventListener('click', () => {
      kind = b.dataset.kind ?? '';
      for (const x of kinds) x.setAttribute('aria-pressed', String(x === b));
      apply();
    });
  }
  apply();
}
