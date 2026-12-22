/**
 * follow-client.ts — the follow buttons of static pages and the list "What
 * you follow" (plan 4.1). Following asks for nothing: the browser's permission
 * for alerts is asked only from the alerts panel, on the reader's own press.
 */
import { trackEvent } from './analytics';
import { followedRows, MAX_FOLLOWED_ROWS, type TopicNow } from './followed-topics';
import { loadFollows, onFollowsChange, toggleFollow } from './follows';
import { parseSeen, SEEN_KEY } from './last-visit';
import { openAlerts } from './open-alerts';

export const canAlert = (win: Window): boolean => 'serviceWorker' in win.navigator && 'PushManager' in win && 'Notification' in win && (win as unknown as { Notification: { permission: string } }).Notification.permission !== 'denied';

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
  if (!box || !ul) return;
  let topics: Promise<TopicNow[]> | undefined;
  const locale = doc.documentElement.lang;
  const { base = '/', one = '', many = '' } = box.dataset;
  const span = (className: string, text: string, lang?: string) => {
    const el = Object.assign(doc.createElement('span'), { className, textContent: text });
    if (lang) el.lang = lang;
    return el;
  };
  const draw = async (follows: readonly string[]) => {
    box.hidden = follows.length === 0;
    if (box.hidden) return;
    // The room the rows will take, so nothing below moves when they arrive.
    ul.style.minHeight = `calc(${Math.min(follows.length, MAX_FOLLOWED_ROWS)} * var(--followed-row))`;
    try {
      topics ??= fetch(`${base}api/topics-now.json`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<TopicNow[]>; });
      const rows = followedRows(await topics, follows, parseSeen(win.localStorage.getItem(SEEN_KEY)), { locale, basePath: base });
      const day = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
      ul.replaceChildren(...rows.map((r) => {
        const li = doc.createElement('li');
        const a = Object.assign(doc.createElement('a'), { href: r.href });
        const name = span('followed-name', r.name.text, r.name.lang);
        if (r.icon) { const icon = span('', `${r.icon} `); icon.ariaHidden = 'true'; name.prepend(icon); }
        a.append(name);
        if (r.headline) a.append(' ', span('followed-headline', r.headline.text, r.headline.lang));
        li.append(a, r.fresh
          ? span('followed-when is-new', (r.fresh === 1 ? one : many).replace('{n}', `${r.fresh}${r.more ? '+' : ''}`))
          : span('followed-when', day.format(new Date(`${r.day}T00:00:00Z`))));
        return li;
      }));
      ul.style.minHeight = '';
      box.hidden = rows.length === 0;
    } catch {
      topics = undefined;
      box.hidden = true;
    }
  };
  void draw(loadFollows());
  onFollowsChange((list) => void draw(list));
}

export function installFollows(doc: Document, win: Window): void {
  // The button and the list each ask for it; a page may have both.
  if (doc.documentElement.dataset.follows) return;
  doc.documentElement.dataset.follows = 'on';
  installButtons(doc, win);
  installList(doc, win);
}
