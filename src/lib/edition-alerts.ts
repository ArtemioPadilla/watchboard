/**
 * edition-alerts.ts — the one push notice a day that says the edition is out
 * (plan 4.3). Shared by the panel, the page that carries its words and the
 * Worker that sends it, so it depends on nothing.
 */
export type EditionAlertLocale = 'en' | 'es';

/** Push categories. They belong to no topic: a reader can have one and follow nothing. */
export const EDITION_CATEGORIES = { en: 'edition-en', es: 'edition-es' } as const;
/** What `openAlerts()` is given to open the panel on the edition. "@" can start no topic's address. */
export const EDITION_ALERT = '@edition';

export const editionCategory = (locale: string): string => EDITION_CATEGORIES[locale === 'es' ? 'es' : 'en'];
export const editionCategoriesOf = (categories: readonly string[]): string[] => categories.filter((c) => (Object.values(EDITION_CATEGORIES) as string[]).includes(c));

export interface EditionNotice { title: string; body: string; url: string; image: string }
/** `/api/edition.json`: the newest edition, ready to be announced. */
export interface EditionNoticeFile { date: string; en: EditionNotice; es: EditionNotice }
export const EDITION_NOTICE_PATH = '/api/edition.json';

/** Phones cut the text at about this length; a title that does not fit whole is left out. */
export const NOTICE_BODY_MAX = 170;

export function editionNotice(titles: readonly string[], locale: EditionAlertLocale, url: string, image: string, total = titles.length): EditionNotice {
  const [lead, ...rest] = titles.map((t) => t.trim().replace(/\.$/, ''));
  const es = locale === 'es';
  let body = es ? `La edición de hoy, en ${total} historias.` : `Today's edition, in ${total} stories.`;
  let first = true;
  for (const t of rest) {
    const next = `${body} ${first ? (es ? 'También: ' : 'Also: ') : ''}${t}.`;
    if (next.length > NOTICE_BODY_MAX) continue;
    body = next;
    first = false;
  }
  return { title: lead, body, url, image };
}
