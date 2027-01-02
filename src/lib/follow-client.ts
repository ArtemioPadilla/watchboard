/**
 * follow-client.ts — the follow buttons of static pages and the list "What
 * you follow" (plan 4.1). Following asks for nothing: the browser's permission
 * for alerts is asked only from the alerts panel, on the reader's own press.
 */
import { trackEvent } from './analytics';
import { adoptInterests, areaFollowed, areasOf, INTERESTS_KEY, toggleArea, type Area, type AreaKind } from './areas';
import { followedRows, type TopicNow } from './followed-topics';
import { followAll, isName, loadFollows, onFollowsChange, toggleFollow } from './follows';
import { parseSeen, SEEN_KEY } from './last-visit';
import { openAlerts } from './open-alerts';

export const canAlert = (win: Window): boolean => 'serviceWorker' in win.navigator && 'PushManager' in win && 'Notification' in win && (win as unknown as { Notification: { permission: string } }).Notification.permission !== 'denied';

let topics: Promise<TopicNow[]> | undefined;
const names = new Map<string, Promise<TopicNow[]>>();
/** The names among `ids` that are no topic, one small file each. One that cannot be had is left out: the rest is still a list. */
export async function namesNow(base: string, ids: readonly string[]): Promise<TopicNow[]> {
  return (await Promise.all(ids.filter(isName).map((id) => {
    if (!names.has(id)) names.set(id, fetch(`${base}api/names/${id}.json`).then(async (r) => (r.ok ? [await r.json() as TopicNow] : [])).catch(() => { names.delete(id); return []; }));
    return names.get(id)!;
  }))).flat();
}

/** Every topic in a line, asked for once and only when the reader follows something. */
export function topicsNow(base: string): Promise<TopicNow[]> {
  topics ??= fetch(`${base}api/topics-now.json`)
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<TopicNow[]>; })
    .catch((e: unknown) => { topics = undefined; throw e; });
  return topics;
}

function installButtons(doc: Document, win: Window): void {
  const buttons = [...doc.querySelectorAll<HTMLButtonElement>('button[data-follow-topic]')];
  if (!buttons.length) return;
  const draw = (list: readonly string[], pressed?: HTMLButtonElement) => {
    for (const b of buttons) {
      const on = list.includes(b.dataset.followTopic!);
      b.toggleAttribute('data-following', on);
      b.title = on ? b.dataset.stop ?? '' : '';
      b.querySelector('[data-follow-label]')!.textContent = (on ? b.dataset.on : b.dataset.off) ?? '';
      const hint = b.parentElement?.querySelector<HTMLElement>('[data-follow-hint]');
      if (hint && (b === pressed || !on)) hint.hidden = !on;
    }
  };
  for (const b of buttons) {
    b.addEventListener('click', () => {
      const slug = b.dataset.followTopic!;
      const list = toggleFollow(slug);
      draw(list, b);
      trackEvent('tracker_followed', { tracker_slug: slug, following: list.includes(slug), from: b.dataset.from ?? 'page' });
    });
    const ask = b.parentElement?.querySelector<HTMLButtonElement>('[data-follow-alerts]');
    if (ask && canAlert(win)) {
      ask.hidden = false;
      ask.addEventListener('click', () => openAlerts(b.dataset.followTopic!));
    }
  }
  draw(loadFollows());
  onFollowsChange((list) => draw(list));
}

function installList(doc: Document, win: Window): void {
  const box = doc.querySelector<HTMLElement>('[data-followed]');
  const ul = box?.querySelector('ul');
  const all = box?.querySelector<HTMLAnchorElement>('[data-followed-all]');
  if (!box || !ul) return;
  const locale = doc.documentElement.lang;
  const { base = '/', one = '', many = '', also = '' } = box.dataset;
  const max = Number(box.dataset.max) || Infinity;
  const span = (className: string, text: string, lang?: string) => {
    const el = Object.assign(doc.createElement('span'), { className, textContent: text });
    if (lang) el.lang = lang;
    return el;
  };
  const day = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const when = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
  const draw = async (follows: readonly string[]) => {
    box.hidden = follows.length === 0;
    if (box.hidden) return;
    try {
      const rows = followedRows((await Promise.all([topicsNow(base), namesNow(base, follows)])).flat(), follows, parseSeen(win.localStorage.getItem(SEEN_KEY)), { locale, basePath: base });
      ul.replaceChildren(...rows.slice(0, max).map((r) => {
        const li = doc.createElement('li');
        const link = (href: string) => Object.assign(doc.createElement('a'), { href });
        const a = link(r.href);
        const name = span('followed-name', r.name.text, r.name.lang);
        if (r.icon) { const icon = span('', `${r.icon} `); icon.ariaHidden = 'true'; name.prepend(icon); }
        a.append(name);
        const words = Object.assign(doc.createElement('div'), { className: 'followed-words' });
        words.append(a);
        // The headline opens its story; one without a page in this language, the topic.
        const told = r.story ? link(r.story) : a;
        if (r.headline) told.append(...(r.story ? [] : [' ']), span('followed-headline', r.headline.text, r.headline.lang));
        if (r.story) words.append(' ', told);
        if (r.also) {
          const other = Object.assign(doc.createElement('a'), { href: r.also.href, className: 'followed-also' });
          other.append(`${also} `, span('', r.also.name.text, r.also.name.lang), ': ', span('', r.also.headline.text, r.also.headline.lang), ` · ${when(r.also.day)}`);
          words.append(other);
        }
        // The day is that of the news beside it; how many are new to this reader, beside the topic's name.
        const side = span('followed-when', when(r.day));
        if (r.fresh) side.prepend(span('is-new', (r.fresh === 1 ? one : many).replace('{n}', `${r.fresh}${r.more ? '+' : ''}`)));
        li.append(words, side);
        return li;
      }));
      ul.style.minHeight = '';
      box.hidden = rows.length === 0;
      if (all) {
        all.hidden = rows.length <= max;
        all.textContent = (all.dataset.text ?? '').replace('{n}', String(rows.length));
      }
    } catch {
      box.hidden = true;
    }
  };
  void draw(loadFollows());
  onFollowsChange((list) => void draw(list));
}

/** The chips of the areas on a page without React (/topics/). */
function installAreas(doc: Document): void {
  const chips = [...doc.querySelectorAll<HTMLButtonElement>('button[data-area][data-slugs]')];
  if (!chips.length) return;
  const areas = chips.map((c): Area => {
    const [kind, value] = c.dataset.area!.split(':');
    return { kind: kind as AreaKind, value, slugs: c.dataset.slugs!.split(' ') };
  });
  adoptInterests(areas);
  const draw = (list: readonly string[]) => chips.forEach((c, i) => c.setAttribute('aria-pressed', String(areaFollowed(areas[i], list))));
  chips.forEach((c, i) => c.addEventListener('click', () => { followAll(toggleArea(areas[i], loadFollows(), areas)); }));
  draw(loadFollows());
  onFollowsChange(draw);
}

/** Who chose interests before they were follows, and lands on a page without the chips. */
async function adoptOldInterests(doc: Document, win: Window): Promise<void> {
  const box = doc.querySelector<HTMLElement>('[data-followed]');
  if (!box || win.localStorage.getItem(INTERESTS_KEY) === null) return;
  adoptInterests(areasOf((await topicsNow(box.dataset.base ?? '/')).map((t) => ({ ...t, open: Boolean(t.open) }))));
}

export function installFollows(doc: Document, win: Window): void {
  // The button and the list each ask for it; a page may have both.
  if (doc.documentElement.dataset.follows) return;
  doc.documentElement.dataset.follows = 'on';
  installAreas(doc);
  installButtons(doc, win);
  installList(doc, win);
  void adoptOldInterests(doc, win).catch(() => { /* on the next page */ });
}
