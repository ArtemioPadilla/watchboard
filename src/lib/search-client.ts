/**
 * search-client.ts — the search page in the browser. First the topic or the
 * person asked for by name, then the pages that say it; everything about how
 * they are found is in topic-names.ts and search.ts.
 */
import type { Locale } from '../i18n/translations';
import { fold, meant, queryWords, rank } from './match';
import { topicsNow } from './follow-client';
import { excerptParts, FACETS, findPages, newestFirst, pageKind, readState, saysIt, shownPage, stateUrl, type Chosen, type Hit, type SearchIndex, type SearchSort } from './search';
import { cards, loadTopicNames, namedIn, topicHref, topicLabel, vocabulary, type Card, type EntityNames, type TopicNames } from './topic-names';

const PAGE = 10;
/** Between the last key and the search. */
const WAIT_MS = 250;

export async function installSearch(doc: Document, win: Window): Promise<void> {
  const form = doc.querySelector<HTMLFormElement>('[data-search]');
  if (!form) return;
  const at = <E extends HTMLElement>(name: string): E => doc.querySelector<E>(`[data-search-${name}]`)!;
  const [count, meantBox, list, more, filters, chosenCount] = ['count', 'meant', 'hits', 'more', 'filters', 'chosen'].map((n) => at(n));
  const input = form.querySelector<HTMLInputElement>('input[name=q]')!;
  const sortSelect = form.querySelector<HTMLSelectElement>('[data-search-sort]')!;
  const selects = [...form.querySelectorAll('select')].filter((s) => s !== sortSelect);
  const base = form.dataset.base ?? '/';
  const say = JSON.parse(form.dataset.say ?? '{}') as Record<string, string>;
  const locale = (doc.documentElement.lang || 'en') as Locale;
  const english = doc.querySelector<HTMLAnchorElement>('[data-search-english]');

  const names = Promise.all([
    loadTopicNames(base),
    fetch(`${base}api/entity-names.json`).then((r): Promise<EntityNames[]> => r.json()).catch((): EntityNames[] => []),
  ]);
  // Asked for its filters once, or no answer says which values its pages have.
  const index = (import(/* @vite-ignore */ `${base}pagefind/pagefind.js`) as Promise<SearchIndex & { options(o: object): Promise<void>; init(): Promise<void>; filters(): Promise<Record<string, Record<string, number>>> }>)
    .then(async (pf) => { await pf.options({ baseUrl: base, excerptLength: 26 }); await pf.init(); await pf.filters(); return pf; })
    .catch(() => null);

  const day = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : locale === 'pt' ? 'pt-BR' : locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  let rowsMade = 0;
  const row = (kind: string, title: string, href: string, text: readonly { text: string; found?: true }[] = []): HTMLLIElement => {
    const li = doc.createElement('li');
    const small = doc.createElement('small');
    small.textContent = kind;
    small.id = `sr-kind-${++rowsMade}`;
    const a = doc.createElement('a');
    // Two topics tell a story with one title: a list of links read aloud said it twice and not whose each was.
    a.setAttribute('aria-describedby', small.id);
    a.href = href;
    a.textContent = title;
    const h = doc.createElement('h2');
    h.append(a);
    li.append(small, h);
    if (text.length) {
      const p = doc.createElement('p');
      p.append(...text.map((x) => {
        if (!x.found) return x.text;
        const m = doc.createElement('mark');
        m.textContent = x.text;
        return m;
      }));
      li.append(p);
    }
    return li;
  };
  const cardRow = (c: Card): HTMLLIElement => row(say[c.kind] ?? say.page, c.icon ? `${c.icon} ${c.name}` : c.name, c.href);
  /** What each topic on top says today, once it is known: who asks for the dead in Gaza sees the last thing told of it. */
  const tellToday = (rows: readonly { card: Card; li: HTMLElement }[]) => {
    if (!rows.some((r) => r.card.kind === 'topic')) return;
    void topicsNow(base).then((all) => {
      for (const { card, li } of rows) {
        const t = card.kind === 'topic' ? all.find((x) => x.slug === card.id) : undefined;
        const own = t && (locale === 'es' ? t.headlineEs : locale === 'fr' ? t.headlineFr : locale === 'pt' ? t.headlinePt : undefined);
        const text = own ?? t?.headline;
        if (!t || !text || !li.isConnected) continue;
        const p = Object.assign(doc.createElement('p'), { textContent: `${day(t.day)}. ${text}` });
        if (!own && locale !== 'en') p.lang = 'en';
        li.append(p);
      }
    }).catch(() => { /* the names are enough */ });
  };
  const topicCard = (t: TopicNames): Card => ({ kind: 'topic', id: t.slug, name: topicLabel(t, locale), href: topicHref(t.slug, locale, base), icon: t.icon });

  const chosen = (): Chosen => Object.fromEntries(selects.filter((s) => s.value).map((s) => [s.name, s.value]));

  /** The values a filter can take now; one that has none is not shown. */
  const fill = (values: Record<string, string[]>) => {
    for (const s of selects) {
      const own = s.value;
      const options = [...new Set([...(values[s.dataset.filter!] ?? []), ...(own ? [own] : [])])].sort((a, b) => a.localeCompare(b, locale, { numeric: true }));
      if (s.name === 'period') options.reverse();
      s.replaceChildren(s.options[0], ...options.map((v) => new Option(v, v, false, v === own)));
      s.parentElement!.hidden = !options.length;
    }
    filters.hidden = selects.every((s) => s.parentElement!.hidden);
    const n = Object.keys(chosen()).length;
    chosenCount.textContent = n ? String(n) : '';
    at('clear').hidden = !n;
  };

  let turn = 0;
  const run = async (): Promise<void> => {
    const mine = ++turn;
    const sort: SearchSort = sortSelect.value === 'newest' ? 'newest' : 'relevance';
    const state = { q: input.value, chosen: chosen(), sort };
    if (state.q.trim() || Object.keys(state.chosen).length) count.textContent = say.loading ?? '';
    win.history.replaceState(win.history.state, '', stateUrl(state, win.location.pathname) + win.location.hash);
    if (english) english.href = `${base}search/${state.q.trim() ? `?q=${encodeURIComponent(state.q)}` : ''}`;
    const [[topics, entities], pages] = await Promise.all([names, index]);
    if (mine !== turn) return;
    const asked = queryWords(state.q).length > 0;
    const filtered = Object.keys(state.chosen).length > 0;
    const whole = asked && !filtered ? cards(state.q, topics, entities, locale, base) : [];
    const parts = asked && !filtered && !whole.length ? namedIn(state.q, topics, entities, locale, base) : [];
    const top: Card[] = whole.length ? whole : parts;
    const told = (made: readonly HTMLElement[]) => { tellToday(made.map((li, i) => ({ card: top[i], li }))); return made; };
    let rows: Hit[] = [];
    let insideHits: ReadonlySet<string> = new Set();
    let insideQuery = '';
    let total = top.length;
    let better: string | undefined;

    if (!pages) {
      // No index (it is made when the site is built): the names still answer.
      at('closed').hidden = false;
      const rest = (asked ? rank(topics, state.q, (t) => t).map((x) => x.item) : topics).filter((t) => !top.some((c) => c.id === t.slug));
      list.replaceChildren(...told(top.map(cardRow)), ...rest.map(topicCard).map(cardRow));
      total = list.childElementCount;
    } else if (!asked && !filtered) {
      list.replaceChildren();
      const all = await pages.filters();
      if (mine !== turn) return;
      fill(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, Object.keys(v)])));
    } else {
      // The one person or country named: its other spellings are searched too.
      const named = top.find((c) => c.kind !== 'topic');
      const spelt = named === top[0] ? entities.find((e) => e.id === named?.id)?.names.slice(0, 4) ?? [] : [];
      const byName = Object.fromEntries(selects.filter((s) => s.value).map((s) => [s.dataset.filter!, s.value]));
      // What the topic itself says of the rest of the words goes first: "Chicago" inside ICE.
      const inside = parts.find((c) => c.kind === 'topic' && c.rest);
      const facet = selects.find((s) => s.name === 'tracker')?.dataset.filter;
      const [found, own] = await Promise.all([
        findPages(pages, state.q, byName, spelt.filter((n) => fold(n) !== fold(state.q))),
        inside && facet ? findPages(pages, inside.rest, { [facet]: inside.name }) : undefined,
      ]);
      if (mine !== turn) return;
      const first = new Set(own?.hits.map((h) => h.id));
      rows = [...(own?.hits ?? []), ...found.hits.filter((h) => !first.has(h.id))];
      insideHits = first;
      insideQuery = inside?.rest ?? '';
      if (sort === 'newest' && rows.length) {
        const dated = await Promise.all(rows.map(async (h) => {
          const d = await h.data();
          return { hit: h, day: pageKind(d.url, base, new Set(topics.map((t) => t.slug))).day };
        }));
        if (mine !== turn) return;
        rows = newestFirst(dated).map((x) => x.hit);
      }
      total = Math.max(total, rows.length);
      if (found.unknown.length && !top.length) better = meant(state.q, found.unknown, [...vocabulary([...topics, ...entities]), ...found.near]);
      list.replaceChildren(...told(top.map(cardRow)));
      fill(found.values);
    }

    const tellCount = () => {
      count.textContent = !asked && !filtered ? ''
        : total ? (total === 1 ? say.one : say.many).replace('{n}', total.toLocaleString(locale))
          : filtered ? say.noneFilters : say.none.replace('{q}', state.q.trim());
    };
    tellCount();
    meantBox.hidden = !better;
    meantBox.querySelector('button')!.textContent = better ?? '';

    const slugs = new Set(topics.map((t) => t.slug));
    const shown = new Set(top.map((c) => c.href));
    let next = 0;
    // The other spellings of a name have none of the words typed.
    const spelled = top.length > 0 && whole.some((c) => c.kind !== 'topic');
    const page = async (focus: boolean, had = 0): Promise<void> => {
      const batch = rows.slice(next, next + PAGE);
      const all = await Promise.all(batch.map((h) => h.data()));
      if (mine !== turn) return;
      next += PAGE;
      const data = all.filter((d, i) => spelled || !asked || saysIt(insideHits.has(batch[i].id) ? insideQuery : state.q, d));
      if (data.length < all.length) { total = Math.max(top.length, total - (all.length - data.length)); tellCount(); }
      const fresh = data.filter((d) => !shown.has(d.url)).map((d) => {
        const k = pageKind(d.url, base, slugs);
        const p = shownPage(d, k);
        const topic = topics.find((t) => t.slug === k.topic);
        const label = k.kind === 'event' ? [topic && topicLabel(topic, locale), day(k.day!)].filter(Boolean).join(' · ')
          : k.kind === 'edition' ? `${say.edition} · ${day(k.day!)}`
            : k.kind === 'topic' ? say.topic
              : k.kind === 'entity' ? say[entities.find((e) => d.url.includes(`/entity/${e.id}/`))?.kind ?? ''] ?? say.page
                : topic ? topicLabel(topic, locale) : say.page;
        return row(label, p.title, p.url, excerptParts(p.excerpt));
      });
      list.append(...fresh);
      more.hidden = next >= rows.length;
      if (focus) fresh[0]?.querySelector('a')?.focus();
      // A whole page left out is no page.
      if (had + fresh.length < PAGE / 2 && next < rows.length) await page(focus && !fresh.length, had + fresh.length);
    };
    more.onclick = () => void page(true);
    more.hidden = true;
    if (rows.length) await page(false);
  };

  let timer = 0;
  const soon = () => { win.clearTimeout(timer); timer = win.setTimeout(() => void run(), WAIT_MS); };
  input.addEventListener('input', () => {
    soon();
    // How long the query is, never what it says.
    win.clearTimeout(told);
    told = win.setTimeout(() => { if (input.value) doc.dispatchEvent(new CustomEvent('wb:search', { detail: input.value.length })); }, 1000);
  });
  let told = 0;
  form.addEventListener('submit', (e) => { e.preventDefault(); win.clearTimeout(timer); void run(); });
  for (const s of selects) s.addEventListener('change', () => void run());
  sortSelect.addEventListener('change', () => void run());
  at('clear').addEventListener('click', () => { for (const s of selects) s.value = ''; void run(); });
  meantBox.querySelector('button')!.addEventListener('click', (e) => { input.value = (e.currentTarget as HTMLElement).textContent ?? ''; input.focus(); void run(); });

  const start = readState(win.location.search);
  input.value = start.q;
  sortSelect.value = start.sort;
  for (const s of selects) {
    const v = start.chosen[s.name as (typeof FACETS)[number]];
    if (v) s.append(new Option(v, v, true, true));
  }
  if (!start.q) input.focus();
  await run();
}
