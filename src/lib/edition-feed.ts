/** edition-feed.ts — the daily edition as an RSS item, one per day. Pure. */
import { disclosureLine } from './ai-disclosure';
import type { EditionLocale, EditionView } from './edition-view';
import { editionPath } from './edition-view';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface EditionFeedItem { title: string; link: string; pubDate: Date; description: string; content: string }

/** The whole edition, so a reader can finish it inside their feed reader. */
export function editionFeedItem(v: EditionView, locale: EditionLocale, generatedAt: string, siteUrl: string, basePath: string): EditionFeedItem {
  const site = siteUrl.replace(/\/+$/, '');
  const es = locale === 'es';
  const stories = v.stories.map((s) => {
    const sources = s.sources.map((x) => `<a href="${esc(x.url)}">${esc(x.name)}</a> (${es ? 'nivel' : 'tier'} ${x.tier})`).join(', ');
    return `<li><p><strong><a href="${esc(site + s.href)}">${esc(s.title.text)}</a></strong></p><p>${esc(s.text.text)}</p>`
      + (s.why ? `<p><em>${es ? 'Por qué importa' : 'Why it matters'}.</em> ${esc(s.why.text)}</p>` : '')
      + `<p>${es ? 'Fuentes' : 'Sources'}: ${sources}</p></li>`;
  }).join('');
  const next = v.next.length
    ? `<h3>${es ? 'Qué viene' : 'What comes next'}</h3><ul>${v.next.map((n) => `<li>${esc(n.label)}: ${esc(n.text.text)}</li>`).join('')}</ul>`
    : '';
  const label = disclosureLine({ locale });
  return {
    title: `${v.heading}: ${v.stories[0].title.text}`,
    link: `${site}${editionPath(locale, basePath, v.date)}`,
    pubDate: new Date(generatedAt),
    description: `${v.stories.map((s) => `${s.n}. ${s.title.text.replace(/\.$/, '')}.`).join(' ')} ${label}`,
    content: `<ol>${stories}</ol>${next}<p>${esc(label)}</p>`,
  };
}
