/**
 * topics-client.ts — the filter of /topics/. The list is complete without it.
 * While something is typed the groups give way to one list, the best match
 * first, right under the box: hidden rows inside eleven groups left the first
 * result a screen below, and buttons that led nowhere.
 */
import { rank } from './match';
import { loadTopicNames, topicMeant, type TopicNames } from './topic-names';

export function installTopicFilter(doc: Document): void {
  const form = doc.querySelector<HTMLElement>('[data-topic-filter]');
  const input = form?.querySelector('input');
  const found = doc.querySelector<HTMLElement>('[data-topic-found]');
  if (!form || !input || !found) return;
  const at = (name: string): HTMLElement => form.querySelector<HTMLElement>(`[data-topic-${name}]`)!;
  const [status, none, meant, search] = [at('count'), at('none'), at('meant'), at('search') as HTMLAnchorElement];
  const rows = [...doc.querySelectorAll<HTMLElement>('[data-topic]')].map((el) => ({ el, home: el.parentElement! }));
  const groups = doc.querySelectorAll<HTMLElement>('[data-topic-group], .tp-jump');
  const site = search.getAttribute('href')!;
  // Until the names arrive, the one on the page is enough to begin with.
  let names = new Map<string, TopicNames>();
  const own = (el: HTMLElement): TopicNames => ({ slug: el.dataset.topic!, label: {}, names: [el.querySelector('a')?.textContent ?? '', el.dataset.topic!.replace(/-/g, ' ')] });

  const apply = () => {
    const q = input.value.trim();
    // Everything back to its group, in its order, before choosing again.
    for (const { el, home } of rows) home.append(el);
    const hits = q ? rank(rows, q, ({ el }) => names.get(el.dataset.topic!) ?? own(el)) : [];
    found.append(...hits.map((h) => h.item.el));
    found.hidden = !hits.length;
    for (const g of groups) g.hidden = !!q;
    status.textContent = q ? (status.dataset[hits.length === 1 ? 'one' : 'many'] ?? '').replace('{n}', String(hits.length)) : '';
    none.hidden = !q || hits.length > 0;
    const say = none.hidden ? undefined : topicMeant(q, [...names.values()]);
    meant.hidden = !say;
    meant.querySelector('strong')!.textContent = say ?? '';
    search.href = `${site}?q=${encodeURIComponent(q)}`;
  };
  meant.addEventListener('click', () => {
    input.value = meant.querySelector('strong')!.textContent ?? '';
    input.focus();
    apply();
  });
  const ask = () => void loadTopicNames(form.dataset.base ?? '/').then((list) => {
    names = new Map(list.map((t) => [t.slug, t]));
    if (input.value.trim()) apply();
  });
  input.addEventListener('focus', ask, { once: true });
  input.addEventListener('input', apply);
  form.hidden = false;
  if (input.value.trim()) { ask(); apply(); }
}
